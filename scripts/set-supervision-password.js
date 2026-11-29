// Set/rotate the Supervision password. Usage: SUPERVISOR_PASSWORD='...' npm run supervision:set-password
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);
const supa = require('../lib/supa');
(async () => {
  const password = process.env.SUPERVISOR_PASSWORD || '';
  if (!supa.enabled) throw new Error('ต้องตั้ง SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY และ SUPABASE_SECRET_KEY ก่อน');
  if (password.length < 12 || password.length > 128) throw new Error('SUPERVISOR_PASSWORD ต้องมีความยาว 12–128 ตัวอักษร');
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const value = { hash: `scrypt$${salt}$${digest.toString('hex')}`, updated_at: new Date().toISOString() };
  const { error } = await supa.db.from('app_meta').upsert({ key: 'supervision_password_v1', value });
  if (error) throw error;
  const revoked = await supa.db.from('supervisor_sessions').delete().neq('token_hash', '');
  if (revoked.error && !/does not exist|schema cache/i.test(revoked.error.message)) throw revoked.error;
  console.log('ตั้งรหัสผ่าน Supervision ใน Supabase สำเร็จ (บันทึกเฉพาะ hash และยกเลิก session เดิม)');
  process.exit(0);
})().catch(e => { console.error('ตั้งรหัสผ่านไม่สำเร็จ:', e.message); process.exit(1); });
