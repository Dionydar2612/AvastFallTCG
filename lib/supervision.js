// Step-up authentication for high-impact Admin operations.
// Password hash and short-lived sessions are stored in Supabase; plaintext is never persisted.
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);
const supa = require('./supa');
const COOKIE = 'af_sv';
const SESSION_MINUTES = 30;
const hashToken = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const parseCookies = (header = '') => Object.fromEntries(header.split(';').map(x => x.trim()).filter(Boolean).map(x => { const i=x.indexOf('='); const raw=x.slice(i+1); try { return [x.slice(0,i), decodeURIComponent(raw)]; } catch { return [x.slice(0,i), raw]; } }));
const cookieOptions = (req) => `Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MINUTES*60}${req.secure ? '; Secure' : ''}`;

async function verifyPassword(password) {
  const row = supa.must(await supa.db.from('app_meta').select('value').eq('key','supervision_password_v1').maybeSingle(), 'supervision password');
  const encoded = row?.value?.hash;
  if (!encoded || typeof encoded !== 'string') return false;
  const [scheme, salt, digest] = encoded.split('$');
  if (scheme !== 'scrypt' || !salt || !digest) return false;
  const expected = Buffer.from(digest, 'hex');
  const actual = await scrypt(String(password), salt, expected.length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
async function isUnlocked(req, userId) {
  if (!supa.enabled) return false;
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  const row = supa.must(await supa.db.from('supervisor_sessions').select('user_id,expires_at').eq('token_hash', hashToken(token)).eq('user_id', userId).gt('expires_at', new Date().toISOString()).maybeSingle(), 'supervisor session');
  return !!row;
}
async function unlock(req, res, userId, password) {
  if (!supa.enabled) throw new Error('Supabase ไม่พร้อมใช้งาน');
  if (!await verifyPassword(password)) return false;
  await supa.db.from('supervisor_sessions').delete().lt('expires_at', new Date().toISOString());
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_MINUTES * 60_000).toISOString();
  supa.must(await supa.db.from('supervisor_sessions').insert({ token_hash: hashToken(token), user_id: userId, expires_at: expires }), 'create supervisor session');
  res.append('Set-Cookie', `${COOKIE}=${token}; ${cookieOptions(req)}`);
  return true;
}
async function lock(req, res, userId) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token && /^[a-f0-9]{64}$/.test(token) && supa.enabled) {
    await supa.db.from('supervisor_sessions').delete().eq('token_hash', hashToken(token)).eq('user_id', userId);
  }
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${req.secure ? '; Secure' : ''}`);
}
function requireSupervisor(req, res, next) {
  isUnlocked(req, req.session?.user?.id).then(ok => ok ? next() : res.status(423).json({ error: 'supervision_locked', message: 'กรุณาปลดล็อก Supervision ก่อนดำเนินการ' })).catch(() => res.status(503).json({ error: 'supervision_unavailable', message: 'ตรวจสอบ Supervision ไม่สำเร็จ' }));
}
async function passwordConfigured() {
  if (!supa.enabled) return false;
  const row = supa.must(await supa.db.from('app_meta').select('value').eq('key','supervision_password_v1').maybeSingle(), 'supervision config');
  return !!row?.value?.hash;
}
module.exports = { unlock, lock, isUnlocked, requireSupervisor, passwordConfigured, SESSION_MINUTES };
