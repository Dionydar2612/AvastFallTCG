/* Home (ล็อบบี้) · ร้านค้า · รางวัล  (web/hub.html — ฝังเป็น iframe ในเว็บหลัก แท็บ Home/Shop/Rewards อยู่ที่แถบเมนูหลัก)
   - Home จัดวางแบบล็อบบี้เกม: ซ้ายภาพเด่น · กลางเหรียญตราเด็ค + ปุ่ม PLAY · ล่างซ้ายความคืบหน้าชุดการ์ด · ล่างขวาเด็ค
   - ข้อมูลทั้งหมดมาจาก API ที่ต้องล็อกอิน (Supabase): /api/me · /api/me/daily · /api/me/collection · /api/shop · /api/shop/buy · /api/cards
   - คุยกับเว็บหลักผ่าน postMessage: afGo (สลับแท็บ) · afLaunch (ไปหน้า Play พร้อมโหมด/เด็ค) · afCoins · afOwned · afHubView · afDaily · afHdr */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]; }); };
  var BACK = '/assets/card-back.jpg';
  var MODES = [['bot', 'VS บอท'], ['hot', '2 คน · เครื่องเดียว'], ['match', 'จับคู่ออนไลน์'], ['online', 'ออนไลน์กับเพื่อน']];
  var S = { view: 'home', cards: null, byId: null, own: (window.__AF && window.__AF.owned) || {}, raw: {}, collectionLoaded: false, qty: {}, me: null, coins: 0, items: {}, shopItems: null, mode: 'bot' };
  var cardsRequest = null, ownedRequest = null;
  try { S.mode = localStorage.getItem('af-lobby-mode') || 'bot'; } catch (e) { }
  if (!MODES.some(function (m) { return m[0] === S.mode; })) S.mode = 'bot';
  var isOl = function () { return S.mode === 'online' || S.mode === 'match'; };   // โหมดที่ใช้เด็คเดียว + เกมออนไลน์
  var baseId = function (id) { return String(id).replace(/^([A-Za-z0-9]+-\d+).*$/, '$1'); };
  var fmt = function (n) { return Number(n).toLocaleString('th-TH'); };

  /* ---------- พื้นฐาน ---------- */
  function toLogin() { try { window.top.location.href = '/'; } catch (e) { location.href = '/'; } }
  function api(method, url, body) {
    return fetch(url, { method: method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) {
        if (r.status === 401) { toLogin(); throw new Error('กรุณาเข้าสู่ระบบ'); }
        return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || j.message || ('ผิดพลาด ' + r.status)); return j; });
      });
  }
  var tt = 0;
  function toast(msg, bad) { var t = $('toast'); t.textContent = msg; t.className = 'toast on' + (bad ? ' bad' : ''); clearTimeout(tt); tt = setTimeout(function () { t.className = 'toast' + (bad ? ' bad' : ''); }, 2800); }
  function tell(msg) { try { window.parent.postMessage(msg, location.origin); } catch (e) { } }
  function setCoins(n) {
    S.coins = n; if (S.me) S.me.user.coins = n; tell({ afCoins: n });
    var el = document.querySelector('[data-bal]'); if (el) el.textContent = fmt(n);
    refreshBuyState();
  }
  function go(target, extra) { tell(Object.assign({ afGo: target }, extra || {})); }
  /* เริ่มเกมทันทีตามโหมดที่เลือก (เรียกเข้าเว็บหลักตรง ๆ เพื่อรู้ผลทันที) — ถ้าเด็คใช้ไม่ได้จะแจ้งตรงนี้ ไม่ย้ายหน้า */
  function launch(deckId) {
    try { var r = window.parent.AFSite.launch({ mode: S.mode, deckId: deckId || null }); if (r && !r.ok && r.err) toast(r.err, true); }
    catch (e) { tell({ afLaunch: { mode: S.mode, deckId: deckId || null } }); }
  }
  var game = function () { try { return window.parent.__af || null; } catch (e) { return null; } };
  var imgOf = function (c) { return c.image || ('/images/' + c.id + '.jpg'); };
  var pic = function (c) { return c ? '<img loading="lazy" src="' + esc(imgOf(c)) + '" alt="' + esc(c.name) + '" onerror="this.onerror=null;this.src=\'' + BACK + '\'">' : '<div class="noimg">?</div>'; };

  function loadCards() {
    if (S.cards) return Promise.resolve();
    if (cardsRequest) return cardsRequest;
    var out = [];
    function page(n) {
      return api('GET', '/api/cards?limit=500&page=' + n).then(function (j) {
        out = out.concat(j.data || []);
        return n < (j.pages || 1) ? page(n + 1) : null;
      });
    }
    cardsRequest = page(1).then(function () { S.cards = out; S.byId = {}; out.forEach(function (c) { S.byId[c.id.toLowerCase()] = c; }); })
      .finally(function () { cardsRequest = null; });
    return cardsRequest;
  }
  function loadOwned(force) {
    if (S.collectionLoaded && !force) return Promise.resolve({ owned: S.raw, base: S.own });
    if (ownedRequest) return ownedRequest;
    ownedRequest = api('GET', '/api/me/collection').then(function (j) { S.raw = j.owned || {}; S.own = j.base || j.owned || {}; S.collectionLoaded = true; return j; })
      .finally(function () { ownedRequest = null; });
    return ownedRequest;
  }

  /* ---------- หน้าต่างซ้อน (2 ชั้น: ชั้นบนใช้ดูรายละเอียดการ์ดทับหน้าต่างเปิดซอง) ---------- */
  function openDlg(html, onClose, upper) {
    var ov = $(upper ? 'ov2' : 'ov'); ov.innerHTML = '<div class="dlg" role="dialog" aria-modal="true"><button type="button" class="x" aria-label="ปิด">✕</button>' + html + '</div>'; ov.hidden = false;
    ov._close = onClose || null; document.body.style.overflow = 'hidden';
    var op = document.activeElement, opBox = op && op.closest ? op.closest('[data-id]') : null;
    ov._op = op; ov._opId = opBox ? opBox.dataset.id : null; ov._opAct = op && op.dataset ? (op.dataset.act || null) : null;
    if ((!op || op === document.body) && S.buyFocus) { ov._op = null; ov._opId = S.buyFocus; ov._opAct = 'buy'; }   // ปุ่มซื้อถูก disable ระหว่างรอ โฟกัสจึงหลุดไป body
    S.buyFocus = null;
    var dl = ov.querySelector('.dlg'); nameDlg(dl, upper ? 'dlgT2' : 'dlgT1');
    ov.querySelector('.x').focus();
    return dl;
  }
  function nameDlg(dl, id) { var h = dl && dl.querySelector('h2'); if (h) { h.id = id; dl.setAttribute('aria-labelledby', id); } }
  function restoreFocus(ov) {
    var op = ov._op, id = ov._opId, act = ov._opAct; ov._op = ov._opId = ov._opAct = null;
    if (op && op !== document.body && op.isConnected) { try { op.focus(); } catch (e) { } return; }
    if (!id) return;
    S.refocus = { id: id, act: act, until: Date.now() + 2500 };   // หน้าร้านถูกวาดใหม่หลายรอบหลังปิดหน้าต่าง → คืนโฟกัสหลังวาดเสร็จด้วย
    applyRefocus();
  }
  function applyRefocus() {
    var r = S.refocus; if (!r) return;
    if (Date.now() > r.until) { S.refocus = null; return; }
    var a = document.activeElement; if (a && a !== document.body && a.isConnected) return;   // ผู้ใช้ย้ายโฟกัสเองแล้ว ไม่แย่ง
    var el = document.querySelector('[data-id="' + (window.CSS && CSS.escape ? CSS.escape(r.id) : r.id) + '"]' + (r.act ? ' [data-act="' + r.act + '"]' : ''));
    if (el && !el.disabled) el.focus();
  }
  function closeDlg() {
    var ov = !$('ov2').hidden ? $('ov2') : $('ov'); if (ov.hidden) return;
    ov.hidden = true; ov.innerHTML = ''; if ($('ov').hidden && $('ov2').hidden) document.body.style.overflow = '';
    var f = ov._close; ov._close = null; if (f) f();
    restoreFocus(ov);
  }
  ['ov', 'ov2'].forEach(function (id) { $(id).addEventListener('click', function (e) { if (e.target === $(id) || e.target.closest('.x')) { if (id === 'ov' && !$('ov2').hidden) return; closeDlg(); } }); });
  ['ov', 'ov2'].forEach(function (id) {
    $(id).addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var f = [].slice.call($(id).querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled])')).filter(function (x) { return x.offsetParent !== null; });
      if (!f.length) return; var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { z.focus(); e.preventDefault(); }
      else if (!e.shiftKey && document.activeElement === z) { a.focus(); e.preventDefault(); }
    });
  });
  addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDlg(); });

  function cardDetail(c) {
    var els = (c.elements && c.elements.length ? c.elements : c.element ? [c.element] : []);
    var st = c.type === 'Unit' ? [['Cost', c.cost], ['CRI', c.cri], ['ATK', c.atk], ['DEF', c.def]] : (c.sc != null ? [['ค่า Element', c.sc]] : []);
    var own = S.raw ? (S.raw[c.id] || 0) : null;
    openDlg('<div class="detail"><div>' + pic(c) + '</div><div><h2>' + esc(c.name) + '</h2><div class="mut">' + esc(c.id) + (own != null ? ' · คุณมี <b>' + own + '</b> ใบ' : '') + '</div>' +
      '<div class="tags"><span class="tg">' + esc(c.type) + (c.sub ? ' · ' + esc(c.sub) : '') + '</span>' + els.map(function (e) { return '<span class="tg">ธาตุ' + esc(e) + '</span>'; }).join('') +
      (c.rarity ? '<span class="tg">Rarity ' + esc(c.rarity) + '</span>' : '') + (c.rotation ? '<span class="tg">Rotation ' + esc(c.rotation) + '</span>' : '') + (c.tribe ? '<span class="tg">' + esc(c.tribe) + '</span>' : '') + '</div>' +
      (st.length ? '<div class="tags">' + st.map(function (x) { return '<span class="tg" style="background:var(--gold);color:#111">' + x[0] + ' ' + esc(x[1] == null ? '-' : x[1]) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="eff">' + ((c.effects || []).length ? c.effects.map(function (e) { return '<p>' + (e.keyword ? '<span class="kw ' + esc(String(e.keyword).split(' ')[0]) + '">' + esc(e.keyword) + '</span>' : '') + esc(e.text) + '</p>'; }).join('') : '<span class="mut">ไม่มีเอฟเฟกต์</span>') + '</div>' +
      (c.flavor ? '<p class="mut"><i>' + esc(c.flavor) + '</i></p>' : '') + (c.artist ? '<p class="mut">นักวาด: ' + esc(c.artist) + '</p>' : '') + '</div></div>', null, !$('ov').hidden);
  }

  /* ---------- ข้อมูลเด็ค (เด็คถูกเก็บที่ Supabase ผ่านเว็บหลัก แล้วใส่ไว้ใน localStorage ให้ทุกหน้าอ่านได้) ---------- */
  function readDecks() { try { var a = JSON.parse(localStorage.getItem('cl-decks') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function deckSize(d) { return 1 + Object.keys(d.counts || {}).reduce(function (a, k) { return a + (d.counts[k] || 0); }, 0); }
  /* เด็คพร้อมเล่น = ครบ 60 ใบ + มีการ์ดครบทุกใบตามที่ใส่ไว้ (กติกาเดียวกับ Deckbuilder) */
  function deckInfo(d) {
    var miss = 0, n = deckSize(d);
    Object.keys(d.counts || {}).forEach(function (id) { var have = S.own[id] || 0, need = d.counts[id] || 0; if (have < need) miss += need - have; });
    if (d.avatar && !(S.own[d.avatar] > 0)) miss++;
    if (!d.avatar) miss++;
    return { n: n, miss: miss, ok: n === 60 && !miss };
  }

  /* ---------- HOME (ล็อบบี้) ---------- */
  /* Avatar ของเด็คที่ผู้เล่น "เลือกไว้เล่นจริง" (เด็คตัวอย่าง หรือเด็คที่ build เอง) — ใช้เป็นภาพเหรียญตรงกลางหน้า Home */
  function avatarCard(id) {
    if (!id || !S.byId) return null;
    var k = String(id).toLowerCase();
    return S.byId[k] || S.byId[baseId(k)] || null;
  }
  function selectedAvatarId() {
    var G = game(); if (!G || !G.ui || !G.ui.cfg) return null;
    try { var d = G.deckByKey(G.ui.cfg.sel[0]); return d ? d.avatar : null; } catch (e) { return null; }
  }
  function pickAvatars(decks, first) {
    var av = S.cards.filter(function (c) { return c.type === 'Avatar' && c.image && /^[A-Za-z0-9]+-\d+$/.test(c.id); });
    var out = [], seen = {};
    var add = function (c) { if (c && !seen[c.id]) { seen[c.id] = 1; out.push(c); } };
    add(first);
    decks.forEach(function (d) { if (out.length < 3 && d.avatar && S.own[d.avatar] > 0) add(S.byId[String(d.avatar).toLowerCase()]); });
    av.filter(function (c) { return S.own[c.id] > 0; }).forEach(function (c) { if (out.length < 3) add(c); });
    var dn = new Date(), seed = dn.getFullYear() * 372 + dn.getMonth() * 31 + dn.getDate(), rest = av.filter(function (c) { return !seen[c.id]; }), i = 0;
    while (out.length < 3 && rest.length) { add(rest.splice((seed * (7 + i * 3) + i * 11) % rest.length, 1)[0]); i++; }
    return out;
  }

  /* ความคืบหน้าแต่ละชุดการ์ด (SD01…BT01): นับเฉพาะ "แบบ" การ์ดหลัก (ไม่รวมภาพ alt) · next = ชุดที่ใกล้ครบที่สุดแต่ยังไม่ครบ */
  function setProgress() {
    var m = {}, order = [];
    (S.cards || []).forEach(function (c) {
      if (!/^[A-Za-z0-9]+-\d+$/.test(c.id)) return;
      var k = c.deck || String(c.id).split('-')[0];
      if (!m[k]) { m[k] = { code: k, have: 0, total: 0 }; order.push(k); }
      m[k].total++; if (S.own[c.id] > 0) m[k].have++;
    });
    var list = order.sort().map(function (k) { return m[k]; }), part = list.filter(function (x) { return x.have < x.total; });
    part.sort(function (a, b) { return (b.have / b.total) - (a.have / a.total); });
    return { list: list, done: list.length - part.length, next: part[0] || null };
  }
  function openSets() {
    var sp = setProgress(), st = S.me && S.me.stats;
    var dlg = openDlg('');
    dlg.innerHTML = '<button type="button" class="x" aria-label="ปิด">✕</button><h2>ความคืบหน้าชุดการ์ด</h2><p class="mut" style="margin:0 40px 10px 0">' + (st ? 'สะสมแล้ว <b>' + st.ownedUnique + ' / ' + st.totalCards + '</b> แบบ · ' : '') + 'ครบแล้ว ' + sp.done + ' จาก ' + sp.list.length + ' ชุด</p>' +
      '<div class="sets">' + sp.list.map(function (x) {
        var pct = x.total ? Math.round(x.have / x.total * 100) : 0, full = x.have >= x.total;
        return '<div class="srow"><b>' + esc(x.code) + '</b><span class="bar"><i class="' + (full ? 'full' : '') + '" style="width:' + pct + '%"></i></span><span class="sn">' + x.have + ' / ' + x.total + '</span><em class="' + (full ? 'ok' : 'mut') + '">' + (full ? '✓ ครบ' : 'ขาด ' + (x.total - x.have)) + '</em></div>';
      }).join('') + '</div><div class="acts3"><button type="button" class="btn" data-go="cards">🃏 ดูการ์ดของฉัน</button><button type="button" class="btn pri" data-go="shop">ไปร้านค้า</button></div>';
  }

  function renderHome() {
    try { var m0 = localStorage.getItem('af-lobby-mode'); if (MODES.some(function (m) { return m[0] === m0; })) S.mode = m0; } catch (e) { }
    return Promise.all([api('GET', '/api/me'), api('GET', '/api/updates').catch(function () { return { data: [] }; }), loadCards(), api('GET', '/api/shop').catch(function () { return { data: [] }; }), loadOwned().catch(function () { })]).then(function (r) {
      if (S.view !== 'home') return; // Home อาจโหลดเสร็จหลังผู้เล่นสลับแท็บไปแล้ว
      var me = r[0], notes = (r[1].data || []).slice(0, 3), shopData = r[3].data || [];
      // Home ต้องโชว์สินค้าที่แอดมินเพิ่งเพิ่มด้วย ไม่ใช่ตัดเอาเฉพาะ 3 รายการแรกตาม sort
      // จัดลำดับสินค้าพิเศษ/สินค้าที่สร้างเองและซอง AT01 ไว้ก่อน แล้วเติมสินค้าปกติให้ครบ 6 รายการ
      var homePriority = shopData.filter(function (i) { return ['special_pack','mystery_box','bundle','promotion'].indexOf(i.kind) >= 0 || (i.kind === 'pack' && String(i.set || '').toUpperCase() === 'AT01'); });
      var homeRest = shopData.filter(function (i) { return homePriority.indexOf(i) < 0; });
      var shop = homePriority.concat(homeRest.slice(0, 3)); S.me = me; S.shopItems = shopData; setCoins(me.user.coins); tell({ afDaily: !!me.dailyReady }); S.items = {}; shopData.forEach(function (i) { S.items[i.id] = i; });
      var st = me.stats, pct = st.totalCards ? Math.round(st.ownedUnique / st.totalCards * 100) : 0;
      var decks = readDecks().sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
      var infos = decks.map(deckInfo), okDeck = decks.filter(function (d, i) { return infos[i].ok; })[0] || null;
      var G = game(), cur = null, curInfo = null;                                                   // เด็คที่จะใช้เล่นจริง (ตามที่เลือกไว้ในเกม)
      try { if (G && G.ui && G.ui.cfg) { var d0 = G.deckByKey(G.ui.cfg.sel[0]); if (d0) { cur = { name: d0.name, preset: !!d0.preset, avatar: d0.avatar, ok: !G.deckErrors(d0.key).length }; } } } catch (e) { }
      var inGame = !!(G && G.ui && G.ui.screen === 'game');
      var main = decks[0] || null, mainInfo = main ? infos[0] : null;
      var selAv = avatarCard(cur ? cur.avatar : (main && main.avatar)) || avatarCard(main && main.avatar);
      var fan = pickAvatars(decks, selAv), emblem = selAv || fan[0] || null;     // เหรียญ = Avatar ของเด็คที่เลือก ไม่ใช่เด็คแรกในรายการ
      S.emblemId = emblem ? emblem.id : null; S.selAvId = cur ? cur.avatar : null;
      var haveDecks = decks.length > 0;
      var ru = me.user || {}, rkL = LG_ORDER.indexOf(ru.league) < 0 ? 'BRONZE' : ru.league, rkI = LG_ORDER.indexOf(rkL), rkA = LG_AT[rkI], rkB = LG_AT[rkI + 1];
      var rk = { league: rkL, points: ru.points || 0, w: ru.wins || 0, l: ru.losses || 0, n: ru.rankClaimable || 0, next: rkB != null, pct: rkB != null ? Math.max(0, Math.min(100, Math.round(((ru.points || 0) - rkA) / (rkB - rkA) * 100))) : 100 };
      var seen = ''; try { seen = localStorage.getItem('af-notes-seen') || ''; } catch (e) { }
      var n0 = (r[1].data || [])[0], newNote = !!(n0 && n0.title && ((n0.id || n0.date) + '|' + n0.title) !== seen);

      var fanHtml = fan.map(function (c, i) { return '<div class="fc f' + i + '">' + pic(c) + '</div>'; }).join('');
      var deckLine = cur ? '<button type="button" class="dpill" data-act="setup" title="เปลี่ยนเด็ค"><b>' + esc(cur.name || 'เด็ค') + '</b><span class="' + (cur.ok ? 'ok' : 'warn') + '">' + (cur.ok ? (cur.preset ? '✓ เด็คตัวอย่าง' : '✓ พร้อมเล่น') : '⚠ ใช้เล่นไม่ได้') + '</span></button>' : main ? '<button type="button" class="dpill" data-go="decks" title="ไปจัดเด็ค"><b>' + esc(main.name || 'เด็คใหม่') + '</b><span class="' + (mainInfo.ok ? 'ok' : 'warn') + '">' + (mainInfo.ok ? '✓ พร้อมเล่น' : mainInfo.miss ? '⚠ การ์ดไม่พอ' : mainInfo.n + '/60 ใบ') + '</span></button>'
        : '<button type="button" class="dpill" data-go="shop"><b>ยังไม่มีเด็คของคุณ</b><span class="warn">เริ่มที่ Shop ›</span></button>';
      var modeName = (MODES.filter(function (m) { return m[0] === S.mode; })[0] || MODES[0])[1];
      var hint = (S.mode === 'online' ? 'โหมดออนไลน์: กด PLAY เพื่อสร้างหรือเข้าห้องกับเพื่อน' : S.mode === 'match' ? matchHint() : 'กด PLAY เพื่อเริ่ม ' + modeName + ' ทันที') + (cur && cur.preset && !st.ownedTotal ? ' · ใช้เด็คตัวอย่างฟรี หรือซื้อ Starter Deck ที่ Shop' : '');

      var h = '<div class="lobby">' +
        '<div class="subbar" role="tablist" aria-label="โหมดการเล่น">' + MODES.map(function (m) { return '<button type="button" role="tab" class="mode' + (S.mode === m[0] ? ' on' : '') + '" aria-selected="' + (S.mode === m[0]) + '" data-mode="' + m[0] + '">' + m[1] + '</button>'; }).join('') +
        '<span class="grow"></span><button type="button" class="sublink" data-hdr="guide">📖 วิธีเล่น</button><button type="button" class="sublink" data-hdr="notes">🔔 ข่าวอัปเดต<i class="ndot" id="ndot"' + (newNote ? '' : ' hidden') + '></i></button><button type="button" class="sublink" data-hdr="feedback">💬 ข้อเสนอแนะ</button></div>' +
        '<section class="stage">' +
          '<div class="art"><div class="artcut"><div class="artin"><div class="glow"></div><div class="fan n' + fan.length + '">' + fanHtml + '</div><div class="logo">AVASTFALL<small>TRADING CARD GAME</small></div></div></div></div>' +
          '<div class="side">' +
            '<div class="center">' +
              '<div id="emblemwrap" class="emblemwrap">' + emblemHtml(emblem) + '</div>' + deckLine +
              '<div id="ctl" class="ctl">' + ctlHtml(inGame, hint) + '</div>' +
            '</div>' +
            '<div class="bottom">' +
              '<button type="button" class="profile" data-act="ladder" title="ดูแรงค์และรางวัลเลื่อนแรงค์"><span class="hexb"><b>' + esc(rk.league.charAt(0)) + '</b></span><span class="pinfo"><small>RANK</small><b>' + rk.league + ' · ' + fmt(rk.points) + ' แต้ม</b><span class="bar"><i class="' + (rk.next ? '' : 'full') + '" style="width:' + rk.pct + '%"></i></span><em>' + (rk.n ? '🎁 มีรางวัลรอรับ ' + rk.n + ' รายการ' : 'ชนะ ' + rk.w + ' · แพ้ ' + rk.l + (rk.w + rk.l ? ' · ชนะ ' + Math.round(rk.w / (rk.w + rk.l) * 100) + '%' : '')) + '</em></span></button>' +
              '<button type="button" class="decksbox" data-go="decks" title="ไปจัดเด็ค"><span class="dinfo"><small>DECKS</small><b>' + (main ? esc(main.name || 'เด็คใหม่') : 'ยังไม่มีเด็ค') + '</b><em>' + decks.length + ' เด็ค</em></span><span class="dbox"><i></i></span></button>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<div class="below">' +
          '<h2>เริ่มต้นใน 3 ขั้นตอน</h2><div class="steps">' + [
            [st.ownedTotal > 0, '1', 'ซื้อการ์ด', 'เปิดซองหรือซื้อ Starter Deck ที่ Shop — มีเหรียญเริ่มต้นให้แล้ว', 'shop', 'ไปร้านค้า'],
            [decks.some(function (d, i) { return infos[i].ok; }), '2', 'จัดเด็ค 60 ใบ', 'ใช้เฉพาะการ์ดที่คุณมี · Avatar 1 ใบ + Main Deck 59 ใบ', 'decks', haveDecks ? 'ไปที่ Decks' : 'สร้างเด็ค'],
            [false, '3', 'ลงสนาม', 'เลือกโหมดด้านบนแล้วกด PLAY เริ่มเล่นได้ทันที — เด็คตัวอย่างใช้ทดลองได้ฟรี', 'play!', 'PLAY']
          ].map(function (s) { return '<div class="box step' + (s[0] ? ' done' : '') + '"><span class="n">' + (s[0] ? '✓' : s[1]) + '</span><div><b>' + s[2] + '</b><p>' + s[3] + '</p></div><button type="button" class="btn sm' + (s[0] ? '' : ' pri') + '" ' + (s[4] === 'play!' ? 'data-act="play"' : 'data-go="' + s[4] + '"') + '>' + s[5] + '</button></div>'; }).join('') + '</div>' +
          (haveDecks ? '<h2>เด็คของฉัน <small>ล่าสุด ' + Math.min(decks.length, 6) + ' จาก ' + decks.length + '</small><span class="grow"></span><button type="button" class="btn sm" data-go="decks">จัดการเด็ค ›</button></h2><div class="decks">' + decks.slice(0, 6).map(function (d, i) {
            var av = S.byId[String(d.avatar || '').toLowerCase()], inf = infos[i];
            return '<div class="box dk">' + (av ? pic(av) : '<div class="noimg">–</div>') + '<div class="info"><b>' + esc(d.name || 'เด็คใหม่') + '</b><span class="' + (inf.ok ? 'ok' : 'warn') + '">' + (inf.ok ? '✓ พร้อมเล่น' : inf.miss ? '⚠ การ์ดที่มีไม่พอ' : inf.n + '/60 ใบ') + '</span>' +
              '<div class="acts2">' + (inf.ok ? '<button type="button" class="btn sm pri" data-act="playdeck" data-deck="' + esc(d.id) + '">▶ เล่น</button>' : '') + '<button type="button" class="btn sm" data-go="decks" data-deck="' + esc(d.id) + '">แก้ไข</button></div></div></div>';
          }).join('') + '</div>' : '') +
          (shop.length ? '<h2>สินค้าแนะนำ / สินค้าใหม่<span class="grow"></span><button type="button" class="btn sm" data-go="shop">ดูทั้งหมด ›</button></h2><div class="shop">' + shop.map(itemHtml).join('') + '</div>' : '') +
          (notes.length ? '<h2>ข่าวอัปเดตล่าสุด</h2><div class="notes">' + notes.map(function (n) {
            return '<div class="box note"><h3>' + esc(n.title) + '</h3><div class="d">' + esc(n.date || String(n.at || '').slice(0, 10)) + '</div><ul>' + (n.items || []).slice(0, 3).map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul></div>';
          }).join('') + '</div>' : '') +
        '</div></div>';
      S.okDeckId = okDeck ? okDeck.id : null; S.inGame = inGame; S.hint = hint;
      $('view').innerHTML = '<h1 class="sr">Home · AvastFall TCG</h1>' + h; startCycle();
    });
  }

  /* ---------- แรงค์: กรอบตามลีก (โหมดจับคู่ออนไลน์) + หน้า Ladder รางวัลเลื่อนแรงค์ ---------- */
  var LG_ORDER = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND', 'MASTER'], LG_AT = [0, 100, 250, 500, 800, 1200];   // ต้องตรงกับ lib/rank.js
  var LG_TH = { BRONZE: 'BRONZE', SILVER: 'SILVER', GOLD: 'GOLD', PLATINUM: 'PLATINUM', DIAMOND: 'DIAMOND', MASTER: 'MASTER' };
  function rkFrame(lg, inner, id, gem, off) {
    return '<div class="rk rk-' + lg + '"><i class="rk-fr"></i><i class="rk-bv"></i><span class="rk-tab">' + lg.charAt(0) + '</span>' +
      '<div class="rk-ph' + (gem ? ' gem' + (off ? ' off' : '') : '') + '"' + (id ? ' id="' + id + '"' : '') + '>' + inner + '</div></div>';
  }
  /* วงกลางหน้า Home: โหมดจับคู่ออนไลน์ = กรอบแรงค์ + Avatar ที่เลือก + แต้ม (กดเปิด Ladder) · โหมดอื่น = เหรียญ Avatar เดิม */
  function emblemHtml(emblem) {
    var img = emblem ? pic(emblem) : '<img src="' + BACK + '" alt="">';
    if (S.mode !== 'match') return '<div class="hexo"><div class="hexi" id="emblem">' + img + '</div></div>';
    var u = (S.me && S.me.user) || {}, lg = LG_TH[u.league] ? u.league : 'BRONZE', pts = u.points || 0, n = u.rankClaimable || 0;
    return '<button type="button" class="rkw rk-' + lg + '" data-act="ladder" title="ดูแรงค์และรางวัลเลื่อนแรงค์" aria-label="' + lg + ' LEAGUE ' + pts + ' แต้ม — ดูรางวัลเลื่อนแรงค์">' +
      rkFrame(lg, img, 'emblem') + (n ? '<span class="rk-dot" aria-label="มีรางวัลรอรับ ' + n + ' รายการ">' + (n > 9 ? '9+' : n) + '</span>' : '') +
      '<span class="rk-pill">' + fmt(pts) + '</span></button>';
  }
  function redrawEmblem() { var w = $('emblemwrap'); if (w && S.view === 'home') w.innerHTML = emblemHtml(S.emblemId && S.byId ? S.byId[String(S.emblemId).toLowerCase()] : null); }
  /* ตำแหน่งบนแถบแต้ม: 0..n (คอลัมน์ละลีก · ลีกสุดท้ายถึงแล้วหยุดกลางคอลัมน์) */
  function ladPos(R) {
    var t = R.tiers, idx = 0; t.forEach(function (x, i) { if (x.reached) idx = i; });
    var c = t[idx], frac = c.upTo ? Math.min(1, (R.points - c.at) / (c.upTo - c.at)) : .5;
    return idx + frac;
  }
  function ladderHtml(R) {
    var t = R.tiers, n = t.length, cur = R.league.name, avatar = S.emblemId && S.byId ? S.byId[String(S.emblemId).toLowerCase()] : null;
    var pos = ladPos(R), pct = Math.max(0, Math.min(100, pos / n * 100)), mePct = Math.max(5, Math.min(95, pct));
    var cols = t.map(function (x) {
      var isCur = x.name === cur, face = isCur ? (avatar ? pic(avatar) : '<img src="' + BACK + '" alt="">') : x.name.charAt(0);
      var act = x.claimed ? '<div class="lad-st got">✓ รับแล้ว</div>'
        : x.claimable ? '<button type="button" class="lad-go" data-act="rkclaim" data-tier="' + x.name + '">รับรางวัล</button>'
        : !x.coins ? '<div class="lad-st free">ลีกเริ่มต้น</div>'
        : '<div class="lad-st lock">🔒 อีก ' + fmt(Math.max(0, x.at - R.points)) + ' แต้ม</div>';
      return '<div class="lad-col' + (isCur ? ' cur' : '') + (x.reached ? '' : ' lock') + '">' +
        rkFrame(x.name, face, null, !isCur, !x.reached) +
        '<span class="lad-lg">' + x.name + ' LEAGUE</span><span class="lad-need">' + (x.at ? 'ตั้งแต่ ' + fmt(x.at) + ' แต้ม' : 'เริ่มต้น') + '</span>' +
        (x.coins ? '<div class="lad-rw"><span class="bigcoin"></span>+' + fmt(x.coins) + '</div>' : '<div class="lad-rw none">ไม่มีรางวัล</div>') + act + '</div>';
    }).join('');
    var ticks = t.slice(1).map(function (x, i) { return '<span class="tick' + (x.reached ? ' hit' : '') + '" style="left:' + ((i + 1) / n * 100) + '%"><span>' + fmt(x.at) + '</span></span>'; }).join('');
    return '<button type="button" class="x" aria-label="ปิด">✕</button>' +
      '<div class="lad-head"><h2>Ladder · รางวัลเลื่อนแรงค์</h2><span class="grow"></span>' +
        '<div class="st"><span>แต้มของคุณ <b>' + fmt(R.points) + '</b></span><span>ชนะ <b>' + R.wins + '</b></span><span>แพ้ <b>' + R.losses + '</b></span></div>' +
        (R.claimable ? '<span class="gift">🎁 รอรับ ' + R.claimable + ' รายการ</span>' : '') + '</div>' +
      '<div class="lad-mid">' + cur + ' LEAGUE</div>' +
      '<div class="lad-scroll"><div class="lad-track" style="--n:' + n + '">' + cols +
        '<div class="lad-bar"><i class="fill" style="width:' + pct + '%"></i>' + ticks + '<span class="me" style="left:' + mePct + '%"><span class="bigcoin" style="width:16px;height:16px;box-shadow:0 0 0 2px #7a5600 inset"></span>' + fmt(R.points) + '</span></div>' +
      '</div></div>' +
      '<p class="lad-foot">ชนะ +' + (R.winPts || 0) + ' แต้ม · แพ้ −' + (R.lossPts || 0) + ' แต้ม — สะสมแต้มถึงลีกไหนก็กดรับรางวัลของลีกนั้นได้ครั้งเดียว</p>';
  }
  function openLadder() {
    var dlg = openDlg('<p class="mut center">กำลังโหลด…</p>', function () { if (S.view === 'home') redrawEmblem(); });
    dlg.classList.add('lad');
    return api('GET', '/api/me/rank').then(function (R) {
      S.rank = R; if (!$('ov').hidden && dlg.isConnected) { dlg.innerHTML = ladderHtml(R); var cur = dlg.querySelector('.lad-col.cur'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'center' }); }
    }).catch(function (e) { dlg.innerHTML = '<button type="button" class="x" aria-label="ปิด">✕</button><p class="mut center" style="padding:20px">โหลดแรงค์ไม่สำเร็จ: ' + esc(e.message) + '</p>'; });
  }
  function claimRank(tier, btn) {
    btn.disabled = true;
    api('POST', '/api/me/rank/claim', { tier: tier }).then(function (r) {
      setCoins(r.coins); S.rank = r;
      if (S.me && S.me.user) { S.me.user.rankClaimable = r.claimable; S.me.user.points = r.points; }
      var dlg = document.querySelector('#ov .dlg.lad'); if (dlg) { var sc = dlg.querySelector('.lad-scroll'), l = sc ? sc.scrollLeft : 0; dlg.innerHTML = ladderHtml(r); sc = dlg.querySelector('.lad-scroll'); if (sc) sc.scrollLeft = l; }
      toast('🎁 ได้รับ ' + fmt(r.amount) + ' เหรียญจากลีก ' + r.tier + '!');
    }).catch(function (er) { toast(er.message, true); btn.disabled = false; });
  }

  /* ---------- ปุ่มเล่น / ห้องออนไลน์ (อยู่ที่ Home ทั้งหมด ไม่ต้องย้ายหน้า) ---------- */
  /* โหมดจับคู่ออนไลน์: ข้อความใต้ปุ่ม PLAY = ลีก/แต้มของฉัน + รางวัลที่ได้ */
  function matchHint() {
    var u = S.me && S.me.user, base = 'กด PLAY เพื่อค้นหาคู่แข่ง — จับคู่กับผู้เล่นที่กำลังค้นหาอยู่พร้อมกัน · ชนะรับแต้มและเหรียญ';
    return u && u.points != null ? (u.league || 'BRONZE') + ' LEAGUE · ' + u.points + ' แต้ม · ชนะ ' + (u.wins || 0) + ' แพ้ ' + (u.losses || 0) + ' — ' + base : base;
  }
  function ctlHtml(inGame, hint) {
    var resume = inGame ? '<button type="button" class="resume" data-act="resume">▶ มีเกมที่กำลังเล่นอยู่ — กลับเข้าเกม</button>' : '';
    if (S.mode === 'online') return resume + onlineHtml();
    return resume + '<button type="button" class="play" data-act="play"><span>PLAY</span></button><p class="hint">' + (hint || '') + '</p>';
  }
  /* ช่องผู้เล่นในห้อง: ว่าง (เส้นประ) → เข้าห้องแล้ว (ขอบทอง) → พร้อมแล้ว (เขียว) */
  function slotsHtml(o, myName) {
    var me = { st: o.ready ? 'ready' : 'joined', name: String(myName || 'คุณ'), tag: 'คุณ', txt: o.ready ? '✓ พร้อมแล้ว' : 'ยังไม่พร้อม' };
    var fr = !o.peer ? { st: 'empty', name: o.hadPeer ? 'เพื่อนหลุดจากห้อง' : 'รอเพื่อนเข้าห้อง…', tag: 'เพื่อน', txt: o.hadPeer ? 'รอกลับเข้ามา' : 'ว่าง' }
      : { st: o.peerReady ? 'ready' : 'joined', name: 'เพื่อน', tag: 'เพื่อน', txt: o.peerReady ? '✓ พร้อมแล้ว' : 'เข้าห้องแล้ว · ยังไม่พร้อม' };
    var one = function (x) { return '<div class="olslot ' + x.st + '"><small>' + x.tag + '</small><span class="av">' + (x.st === 'empty' ? '?' : x.tag === 'เพื่อน' ? '👤' : esc(x.name.charAt(0).toUpperCase())) + '</span><b>' + esc(x.name) + '</b><em>' + x.txt + '</em></div>'; };
    return '<div class="olslots" aria-live="polite">' + one(me) + one(fr) + '</div>';
  }
  function olStatus(o) {
    if (o.pid === 0 && !o.hadPeer) return 'รอเพื่อนเข้าห้อง… ส่งรหัสหรือลิงก์ให้เพื่อน';
    if (!o.peer) return 'เพื่อนหลุดจากห้อง (รอกลับเข้ามา)';
    if (o.ready) return o.peerReady ? 'กำลังเริ่มเกม…' : 'คุณพร้อมแล้ว รอเพื่อนกดพร้อม…';
    return o.peerReady ? 'เพื่อนพร้อมแล้ว — กด “พร้อม” ได้เลย' : 'เพื่อนเข้าห้องแล้ว — กด “พร้อม” เมื่อพร้อมเล่น';
  }
  function onlineHtml() {
    var G = game(); if (!G) return '<p class="hint">กำลังเตรียมระบบเกม… ลองสลับโหมดอีกครั้ง</p>';
    var u = G.ui, o = u.ol, err = u.err ? '<div class="olerr">' + esc(u.err) + '</div>' : '';
    var derr = G.deckErrors(u.cfg.sel[0]), dwarn = derr.length ? '<div class="olerr">เด็คที่เลือกยังใช้เล่นไม่ได้: ' + esc(derr[0]) + ' · กดที่ป้ายเด็คด้านบนเพื่อเปลี่ยน</div>' : '';
    var acc = S.me && S.me.user && S.me.user.username;
    if (acc) u.pname = String(acc).slice(0, 16);   // ชื่อที่แสดงตอนเล่น = ชื่อบัญชีเสมอ
    var name = acc ? '<div class="olrow who"><span>เล่นในชื่อ</span><b>' + esc(acc) + '</b></div>' : '<label class="olrow"><span>ชื่อที่แสดง</span><input id="olname" maxlength="16" autocomplete="off" value="' + esc(u.pname || '') + '" placeholder="ชื่อของคุณ (ไม่ใส่ก็ได้)"></label>';
    if (!o) {
      return '<div class="olbox">' + name +
        '<button type="button" class="play ol" data-act="olcreate"' + (u.olbusy ? ' disabled' : '') + '><span>สร้างห้อง</span></button>' +
        '<div class="olrow join"><input id="olcode" maxlength="5" autocomplete="off" value="' + esc(u.olcode || '') + '" placeholder="รหัสห้อง 5 ตัว"><button type="button" class="btn pri" data-act="oljoin"' + (u.olbusy ? ' disabled' : '') + '>เข้าห้อง</button></div>' +
        err + dwarn + '<p class="hint">สร้างห้องแล้วส่งรหัสให้เพื่อน หรือกรอกรหัสที่เพื่อนให้มา · เด็คที่ใช้คือเด็คในป้ายด้านบน</p></div>';
    }
    var link = location.origin + '/?room=' + o.code;
    return '<div class="olbox"><div class="olcode">ห้อง <b>' + esc(o.code) + '</b></div>' + slotsHtml(o, acc || u.pname) + '<p class="olst">' + esc(olStatus(o)) + '</p>' + (o.conn === false ? '<p class="hint">⚠ กำลังเชื่อมต่อเซิร์ฟเวอร์ใหม่…</p>' : '') + (o.ready ? '' : name) +
      '<div class="olrow"><input id="ollink" readonly value="' + esc(link) + '"><button type="button" class="btn sm" data-act="olcopy">คัดลอกลิงก์</button></div>' +
      '<div class="olrow"><button type="button" class="btn pri" data-act="olready"' + ((!o.peer || o.ready || derr.length) ? ' disabled' : '') + '>พร้อม</button><button type="button" class="btn" data-act="olleave">ออกจากห้อง</button></div>' + err + dwarn + '</div>';
  }
  function refreshCtl() { var c = $('ctl'); if (c) c.innerHTML = ctlHtml(S.inGame, S.hint); }
  /* ติดตามสถานะห้อง (อยู่ในเว็บหลัก) ทุก 0.5 วินาที: เปลี่ยนเมื่อไรค่อยวาดใหม่ · เกมเริ่มแล้วสลับไปกระดานเอง */
  var lastSig = '';
  /* เปลี่ยนเด็คที่เลือก (จากหน้าต่างเลือกเด็ค หรือที่อื่น) → เปลี่ยนภาพ Avatar ตรงกลางทันที ไม่ต้องรอโหลดหน้าใหม่ */
  function syncEmblem() {
    if (S.view !== 'home') return;
    var id = selectedAvatarId(); if (!id || id === S.selAvId) return;
    var c = avatarCard(id), box = $('emblem'); if (!c || !box) return;
    S.selAvId = id; S.emblemId = c.id; box.innerHTML = pic(c);
    var f0 = document.querySelector('.fan .fc.f0'); if (f0) f0.innerHTML = pic(c);
  }
  setInterval(function () {
    if (S.view !== 'home') return;
    var G = game(); if (!G) return; var u = G.ui, o = u.ol;
    syncEmblem();
    if (o && !isOl()) { S.mode = o.mm ? 'match' : 'online'; try { localStorage.setItem('af-lobby-mode', 'online'); } catch (e) { } show('home'); return; }   // เปิดลิงก์ห้อง ?room=
    if (u.screen === 'game' && isOl() && !S.inGame) { S.inGame = true; go('play'); return; }
    if (S.mode !== 'online') { lastSig = ''; return; }
    var sig = JSON.stringify([o && [o.code, o.peer, o.ready, o.peerReady, o.conn, o.hadPeer], u.err, u.olbusy, u.screen]);
    if (sig === lastSig) return;
    var ae = document.activeElement; if (ae && ae.closest && ae.closest('#ctl') && ae.tagName === 'INPUT') return;   // กำลังพิมพ์อยู่ ไม่วาดทับ
    lastSig = sig; S.inGame = u.screen === 'game'; refreshCtl();
  }, 500);
  document.addEventListener('input', function (e) {
    var G = game(); if (!G) return;
    if (e.target.id === 'olname') { G.ui.pname = e.target.value; try { localStorage.setItem('af-pname', G.ui.pname); } catch (er) { } }
    if (e.target.id === 'olcode') { e.target.value = e.target.value.toUpperCase(); G.ui.olcode = e.target.value; }
  });
  function olAct(act) {
    var G = game(), W = window.parent; if (!G) return; var u = G.ui;
    if (act === 'olcreate') { u.cfg.mode = 'online'; G.saveCfg(); W.olCreate(); }
    else if (act === 'oljoin') { u.cfg.mode = 'online'; G.saveCfg(); W.olJoin(u.olcode); }
    else if (act === 'olready') W.olReady();
    else if (act === 'olleave') { W.olLeave(true); u.err = ''; lastSig = ''; refreshCtl(); }
    else if (act === 'olcopy') {
      var inp = $('ollink'), btn = document.querySelector('[data-act="olcopy"]'), ok = false;
      try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(inp.value).catch(function () { }); ok = true; } } catch (er) { }
      if (!ok) { inp.select(); try { ok = document.execCommand('copy'); } catch (er) { } }
      if (btn) btn.textContent = ok ? 'คัดลอกแล้ว' : 'กดคัดลอกเอง';
    }
    lastSig = '';
  }

  /* ---------- ตั้งค่าแมตช์ (เด็คของทั้งสองฝั่ง · ใครเล่นก่อน) เป็นหน้าต่างบน Home ---------- */
  function openMatch() {
    var G = game(); if (!G) { toast('ระบบเกมยังโหลดไม่เสร็จ ลองอีกครั้ง', true); return; }
    try { G.ui.my = window.parent.loadMy(); G.ui.cfg.mode = isOl() ? 'online' : (G.ui.cfg.mode === 'online' ? 'bot' : G.ui.cfg.mode); } catch (e) { }
    var dlg = openDlg('', function () { show('home'); });
    var draw = function () {
      var u = G.ui, c = u.cfg, all = G.allDecks(), top = dlg.scrollTop;
      var row = function (d, p) {
        var av = S.byId && S.byId[String(d.avatar || '').toLowerCase()], errs = G.deckErrors(d.key), on = c.sel[p] === d.key;
        return '<button type="button" class="drow' + (on ? ' on' : '') + '" data-pick="' + p + '" data-k="' + esc(d.key) + '"><span class="th">' + (av ? pic(av) : '') + '</span><span class="tx"><b>' + esc(d.name) + '</b><small>' + (d.preset ? esc(d.series || 'เด็คตัวอย่าง') + ' · ตัวอย่างฟรี' : 'เด็คของฉัน') + '</small></span><span class="' + (errs.length ? 'warn' : 'ok') + '">' + (errs.length ? '⚠ ' + esc(errs[0].length > 46 ? errs[0].slice(0, 46) + '…' : errs[0]) : '✓ พร้อมเล่น') + '</span></button>';
      };
      var mine = all.filter(function (d) { return !d.preset; }), pre = all.filter(function (d) { return d.preset; });
      var list = function (p) { return (mine.length ? '<div class="dgrp">เด็คของฉัน</div>' + mine.map(function (d) { return row(d, p); }).join('') : '') + '<div class="dgrp">เด็คตัวอย่าง (ใช้ฟรี)</div>' + pre.map(function (d) { return row(d, p); }).join(''); };
      var two = !isOl();
      dlg.innerHTML = '<button type="button" class="x" aria-label="ปิด">✕</button><h2>เลือกเด็ค</h2><p class="mut" style="margin:0 40px 6px 0">' + (isOl() ? 'เลือกเด็คของคุณสำหรับเล่นออนไลน์' : 'เลือกเด็คของทั้งสองฝั่งและใครเล่นก่อน · กด PLAY ที่ Home เพื่อเริ่มได้ทันที') + '</p>' +
        '<div class="mgrid"><section><h3>' + (S.mode === 'bot' ? 'เด็คของคุณ' : S.mode === 'hot' ? 'เด็คผู้เล่น 1' : 'เด็คของคุณ') + '</h3><div class="dlist">' + list(0) + '</div></section>' +
        (two ? '<section><h3>' + (S.mode === 'bot' ? 'เด็คบอท' : 'เด็คผู้เล่น 2') + '</h3><button type="button" class="btn sm' + (c.picked1 ? '' : ' pri') + '" data-rand="1">🎲 สุ่มเด็คตัวอย่างทุกครั้ง</button><div class="dlist">' + list(1) + '</div></section>' : '') + '</div>' +
        (two ? '<div class="srow2"><b>ใครเล่นก่อน</b>' + [['random', 'สุ่ม'], ['0', 'ผู้เล่น 1'], ['1', 'ผู้เล่น 2']].map(function (f) { return '<button type="button" class="btn sm' + (String(c.first) === f[0] ? ' pri' : '') + '" data-first="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div>' : '') +
        '<div class="acts3"><button type="button" class="btn pri" data-mclose="1">เสร็จสิ้น</button></div>';
      dlg.scrollTop = top;
    };
    dlg.onclick = function (e) {
      var G2 = game(), c = G2.ui.cfg, t = e.target;
      if (t.closest('.x') || t.closest('[data-mclose]')) { closeDlg(); return; }
      var pk = t.closest('[data-pick]'); if (pk) { c.sel[+pk.dataset.pick] = pk.dataset.k; c['picked' + pk.dataset.pick] = true; G2.saveCfg(); draw(); return; }
      if (t.closest('[data-rand]')) { c.picked1 = false; G2.saveCfg(); draw(); return; }
      var f = t.closest('[data-first]'); if (f) { c.first = f.dataset.first; G2.saveCfg(); draw(); }
    };
    draw();
  }

  /* ---------- ร้านค้า ---------- */
  function itemHtml(it) {
    var cards = (S.cards || []).filter(function (c) { return c.deck.toLowerCase() === it.set.toLowerCase() && c.image; });
    var art;
    if (['pack','special_pack','mystery_box'].indexOf(it.kind) >= 0) {
      var a = cards[0], b = cards[Math.floor(cards.length / 2)], c = cards[cards.length - 1];
      /* ภาพซอง: ใช้ Avatar ของชุดนี้ วนสลับไปเรื่อย ๆ (ใบหน้า + ใบหลังเอียง) · ถ้าชุดไม่มี Avatar ใช้การ์ด 3 ใบแบบเดิม */
      var avs = cards.filter(function (c0) { return c0.type === 'Avatar' && /^[A-Za-z0-9]+-\d+$/.test(c0.id); });
      if (!avs.length) avs = cards.filter(function (c0) { return c0.type === 'Avatar'; });
      if (avs.length) {
        var avImg = function (c0, cls) { return '<img class="' + cls + '" src="' + esc(imgOf(c0)) + '" alt="' + esc(c0.name) + '" onerror="this.onerror=null;this.src=\'' + BACK + '\'">'; };
        art = '<div class="art pack av" data-i="0" data-av="' + esc(avs.map(function (c0) { return c0.id; }).join(',')) + '">' + avImg(avs[1 % avs.length], 'pb') + avImg(avs[0], 'pf') + '</div>';
      } else art = '<div class="art pack">' + (a ? pic(a) : '') + (c ? pic(c) : '') + (b ? pic(b) : '<img src="' + BACK + '" alt="">') + '</div>';
    } else art = '<div class="art">' + (it.cover ? '<img src="' + esc(it.cover) + '" alt="' + esc(it.name) + '">' : '<img src="' + BACK + '" alt="">') + '</div>';
    var randomItem = ['pack','special_pack','mystery_box'].indexOf(it.kind) >= 0;
    var max = randomItem ? 10 : 3, q = Math.min(S.qty[it.id] || 1, max);
    var tag = '<span class="tag">' + (randomItem ? ((it.kind === 'mystery_box' ? 'กล่องสุ่ม ' : it.kind === 'special_pack' ? 'ซองพิเศษ ' : 'ซอง ') + (it.size || 8) + ' ใบ') : it.kind === 'starter' ? 'Starter · ' + it.cardCount + ' แบบ ×' + (it.copies || 3) : it.kind === 'bundle' ? 'Bundle · ' + (it.grants || []).length + ' รายการ' : 'โปรโมชั่น · ' + (it.grants || []).length + ' รายการ') + '</span>';
    art = art.replace('>', ' data-info="1" title="กดดูของในสินค้านี้">' + tag);                                   // แทรกป้ายหลังแท็กเปิดของ .art
    var have = (S.cards || []).filter(function (c) { return c.deck.toLowerCase() === it.set.toLowerCase() && /^[A-Za-z0-9]+-\d+$/.test(c.id) && S.own[c.id] > 0; }).length;
    return '<article class="box item" data-id="' + esc(it.id) + '">' + art +
      '<div class="body"><h3 class="lnk" data-info="1">' + esc(it.name) + '</h3><div class="desc">' + esc(it.description) + '</div><div class="mut own">สะสมจากชุดนี้แล้ว ' + have + ' / ' + (it.cardCount || 0) + ' แบบ</div><button type="button" class="btn sm info" data-info="1">🔍 ดูของในสินค้า</button><div class="buy"><span class="price"><i class="cn"></i> <span data-total>' + fmt(it.price * q) + '</span></span>' +
      '<span class="qty"><button type="button" data-act="dec" aria-label="ลด">−</button><span data-q aria-live="polite">' + q + '</span><button type="button" data-act="inc" aria-label="เพิ่ม">+</button></span>' +
      '<button type="button" class="btn pri" data-act="buy">ซื้อ</button></div></div></article>';
  }

  /* วนสลับ Avatar บนภาพซอง (ทุก ~3 วินาที · ปิดเมื่อผู้ใช้ตั้งลดการเคลื่อนไหว) */
  var cycTimer = 0;
  function startCycle() {
    clearInterval(cycTimer);
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    cycTimer = setInterval(function () {
      var els = document.querySelectorAll('.art.pack.av');
      if (!els.length) { clearInterval(cycTimer); return; }
      Array.prototype.forEach.call(els, function (el) {
        var ids = (el.dataset.av || '').split(','); if (ids.length < 2) return;
        var i = (+el.dataset.i + 1) % ids.length, get = function (k) { var c = S.byId && S.byId[ids[k % ids.length].toLowerCase()]; return c ? imgOf(c) : null; };
        var nf = get(i), nb = get(i + 1); if (!nf || !nb) return;
        var pre = new Image(); pre.src = nf; var pre2 = new Image(); pre2.src = nb;
        el.classList.add('sw');
        setTimeout(function () {
          var f = el.querySelector('.pf'), b = el.querySelector('.pb'); if (!f || !b) return;
          f.src = nf; b.src = nb; el.dataset.i = i; el.classList.remove('sw');
        }, 320);
      });
    }, 3200);
  }
  /* ปุ่มซื้อ: เหรียญไม่พอ = กดไม่ได้ (ฝั่งเซิร์ฟเวอร์ตรวจซ้ำอีกชั้น) */
  function refreshBuyState() {
    Array.prototype.forEach.call(document.querySelectorAll('.item'), function (el) {
      var it = S.items[el.dataset.id]; if (!it) return;
      var q = S.qty[it.id] || 1, can = S.coins >= it.price * q, b = el.querySelector('[data-act="buy"]');
      b.disabled = !can; b.textContent = can ? 'ซื้อ' : 'เหรียญไม่พอ'; el.querySelector('[data-total]').parentNode.classList.toggle('short', !can);
    });
  }
  function drawShop(items) {
    var packs = items.filter(function (i) { return ['pack','special_pack'].indexOf(i.kind) >= 0; }), starters = items.filter(function (i) { return i.kind === 'starter'; }), boxes = items.filter(function (i) { return i.kind === 'mystery_box'; }), extras = items.filter(function (i) { return ['bundle','promotion'].indexOf(i.kind) >= 0; });
    $('view').innerHTML = '<div class="page"><div class="pagehead"><div><h1>ร้านค้า</h1><p class="mut">ใช้เหรียญซื้อซองการ์ดและ Starter Deck · รับเหรียญฟรีทุกวันที่แท็บ Rewards</p></div><span class="grow"></span><div class="bal"><i class="cn"></i><span>เหรียญของคุณ</span><b data-bal>' + fmt(S.coins) + '</b></div><button type="button" class="btn" data-go="cards">🃏 ดูการ์ดของฉัน</button></div>' +
      (starters.length ? '<h2>Starter Deck <small>ได้การ์ดครบชุด ใบละ 3 ใบ พร้อมจัดเด็คได้ทันที — เหมาะสำหรับมือใหม่</small></h2><div class="shop">' + starters.map(itemHtml).join('') + '</div>' : '') +
      (packs.length ? '<h2>ซองการ์ด / ซองพิเศษ <small>สุ่มได้ใบหายากเพิ่ม</small></h2><div class="shop">' + packs.map(itemHtml).join('') + '</div>' : '') +
      (boxes.length ? '<h2>กล่องสุ่ม <small>ลุ้นรับการ์ดจากชุดที่กำหนด</small></h2><div class="shop">' + boxes.map(itemHtml).join('') + '</div>' : '') +
      (extras.length ? '<h2>Bundle &amp; โปรโมชั่น <small>รับการ์ดตามรายการที่กำหนด</small></h2><div class="shop">' + extras.map(itemHtml).join('') + '</div>' : '') +
      (!items.length ? '<div class="box empty">ยังไม่มีสินค้าวางขาย</div>' : '') + '</div>';
    refreshBuyState(); startCycle(); applyRefocus();
  }
  function renderShop() {
    if (S.shopItems) drawShop(S.shopItems);
    return api('GET', '/api/shop').then(function (j) {
      var items = j.data || []; S.shopItems = items; S.items = {}; items.forEach(function (i) { S.items[i.id] = i; }); setCoins(j.coins);
      if (S.view === 'shop') drawShop(items);  // แสดงสินค้าได้ทันทีโดยไม่รอโหลดการ์ดทั้งชุด
      Promise.all([loadCards(), loadOwned().catch(function () { })]).then(function () {
        if (S.view === 'shop') drawShop(items); // เติมภาพและจำนวนสะสมเมื่อข้อมูลเสริมพร้อม
      }).catch(function () { });
    });
  }
  function buy(id, btn) {
    var it = S.items && S.items[id]; var q = S.qty[id] || 1; if (!it) return;
    btn.disabled = true; btn.textContent = 'กำลังซื้อ…'; S.buyFocus = id;
    api('POST', '/api/shop/buy', { itemId: id, qty: q }).then(function (res) {
      setCoins(res.coins); tell({ afOwned: 1 });
      return loadOwned(true).catch(function () { }).then(function () { reveal(res); });
    }).catch(function (e) { toast(e.message, true); }).then(function () { refreshBuyState(); });
  }


  /* ---------- ดูของในสินค้า (กดรูป/ชื่อสินค้า): ซอง = การ์ดที่สุ่มได้ + โอกาสแต่ละความหายาก · Starter = การ์ดทั้งชุด ×จำนวน ---------- */
  var RK = ['C', 'R', 'SR', 'SSR', 'UR'];
  var rarOf = function (c) { return String(c.rarity || 'C').trim().toUpperCase(); };
  var rkIdx = function (r) { var i = RK.indexOf(r); return i < 0 ? 99 : i; };
  var TYPE_ORDER = ['Avatar', 'Unit', 'Spell', 'Ultimate'];
  function tile(c, badge) {
    var own = S.raw ? (S.raw[c.id] || 0) : 0;
    return '<button type="button" class="rc flip' + (own ? '' : ' unowned') + '" data-card="' + esc(c.id) + '" title="' + esc(c.id + ' · ' + c.name) + '"><span class="b"><img src="' + BACK + '" alt=""></span><span class="f">' + pic(c) +
      (badge ? '<span class="qq">' + badge + '</span>' : own ? '<span class="qq own">มี ×' + own + '</span>' : '') + '</span></button>';
  }
  function openItem(id) {
    var it = S.items && S.items[id]; if (!it || !S.cards) return;
    var set = it.set.toLowerCase(), all = S.cards.filter(function (c) { return c.deck.toLowerCase() === set; });
    all.sort(function (a, b) { return a.id.localeCompare(b.id); });
    var base = all.filter(function (c) { return /^[A-Za-z0-9]+-\d+$/.test(c.id); }); if (!base.length) base = all;
    var haveN = base.filter(function (c) { return S.own[c.id] > 0; }).length;
    var head = '<h2>' + esc(it.name) + '</h2><p class="mut" style="margin:0 40px 6px 0">' + esc(it.description) + '</p>' +
      '<div class="tags"><span class="tg">' + (['pack','special_pack','mystery_box'].indexOf(it.kind) >= 0 ? (it.kind === 'mystery_box' ? 'กล่องสุ่ม ' : it.kind === 'special_pack' ? 'ซองพิเศษ ' : 'ซองการ์ด ') + (it.size || 8) + ' ใบ' : it.kind === 'starter' ? 'Starter Deck ×' + (it.copies || 3) : it.kind === 'bundle' ? 'Bundle' : 'โปรโมชั่น') + '</span><span class="tg">ชุด ' + esc(it.set) + '</span><span class="tg">สะสมแล้ว ' + haveN + ' / ' + base.length + ' แบบ</span></div>';
    var body = '';
    if (['pack','special_pack','mystery_box'].indexOf(it.kind) >= 0) {
      var by = {}; all.forEach(function (c) { (by[rarOf(c)] = by[rarOf(c)] || []).push(c); });
      var rars = Object.keys(by).sort(function (a, b) { return rkIdx(a) - rkIdx(b); });
      var size = it.size || 8, cs = it.commonSlots != null ? it.commonSlots : 7, rareSlots = Math.max(0, size - Math.min(cs, size));
      var hasC = !!(by.C && by.C.length), w = {}, tot = 0, rs = it.rareSlot || {}, uw = it.unknownWeight != null ? it.unknownWeight : 1;
      rars.forEach(function (r) { if (r !== 'C') { w[r] = rs[r] !== undefined ? rs[r] : uw; tot += w[r]; } });
      var pctOf = function (r) { return r === 'C' ? null : tot ? (w[r] / tot * 100) : 0; };
      var fmtP = function (p) { return (p >= 10 ? p.toFixed(0) : p.toFixed(1)).replace(/\.0$/, '') + '%'; };
      body += '<div class="odds"><b>วิธีสุ่ม:</b> ช่องธรรมดา ' + Math.min(cs, size) + ' ใบ' + (hasC ? ' (ความหายาก C)' : '') + (rareSlots ? ' + ช่องหายาก ' + rareSlots + ' ใบ' : '') +
        (rareSlots && tot ? '<div class="orow">' + rars.filter(function (r) { return r !== 'C'; }).map(function (r) { return '<span class="chip r-' + esc(r) + '">' + esc(r) + ' ' + fmtP(pctOf(r)) + '</span>'; }).join('') + '</div><small class="mut">เปอร์เซ็นต์ต่อช่องหายาก 1 ใบ · ในซองเดียวกันจะไม่ซ้ำใบเดิมถ้าเลี่ยงได้</small>' : '') + '</div>';
      body += rars.map(function (r) {
        var list = by[r];
        return '<h3 class="gh">' + esc(r) + ' <small>' + list.length + ' ใบ' + (r === 'C' || !tot ? '' : ' · ' + fmtP(pctOf(r)) + ' ต่อช่องหายาก') + '</small></h3><div class="reveal pv">' + list.map(function (c) { return tile(c); }).join('') + '</div>';
      }).join('');
    } else if (it.kind === 'starter') {
      var cp = it.copies || 3, groups = {};
      base.forEach(function (c) { (groups[c.type] = groups[c.type] || []).push(c); });
      var types = Object.keys(groups).sort(function (a, b) { var x = TYPE_ORDER.indexOf(a), y = TYPE_ORDER.indexOf(b); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y); });
      body += '<div class="odds"><b>ได้รับ:</b> การ์ดทุกแบบในชุด ' + esc(it.set) + ' ' + base.length + ' แบบ × ' + cp + ' ใบ = <b>' + (base.length * cp) + ' ใบ</b> (ไม่สุ่ม)</div>';
      body += types.map(function (t) { return '<h3 class="gh">' + esc(t) + ' <small>' + groups[t].length + ' แบบ</small></h3><div class="reveal pv">' + groups[t].map(function (c) { return tile(c, '×' + cp); }).join('') + '</div>'; }).join('');
    } else {
      var grants = it.grants || [], cardsToShow = grants.map(function(g){ var c=S.byId && S.byId[String(g.id).toLowerCase()]; return c ? {card:c,qty:g.qty} : null; }).filter(Boolean);
      body += '<div class="odds"><b>ได้รับการ์ดตามรายการที่กำหนด</b> · รวม ' + cardsToShow.reduce(function(n,x){return n+(+x.qty||0)},0) + ' ใบ (ไม่สุ่ม)</div>';
      body += '<div class="reveal pv">' + cardsToShow.map(function(x){return tile(x.card,'×'+x.qty)}).join('') + '</div>';
    }
    if (!all.length) body = '<p class="mut">ยังไม่มีข้อมูลการ์ดในชุดนี้</p>';
    openDlg(head + '<div class="pvwrap">' + body + '</div><p class="mut center" style="margin:10px 0 0">แตะการ์ดเพื่อดูรายละเอียด</p>');
  }

  /* ---------- เปิดซอง / รับ Starter ---------- */
  function revClass(c) { var r = String(c.rarity || 'C').toUpperCase(); return r === 'C' ? '' : r === 'R' ? 'rare' : 'srare'; }
  function reveal(res) {
    var packs = res.packs, i = 0, isPack = ['pack','special_pack','mystery_box'].indexOf(res.kind) >= 0;
    var rlabel = function (c) { return c.name + ' · ' + String(c.rarity || 'C').toUpperCase() + (c.isNew ? ' · ใหม่' : '') + (c.qty > 1 ? ' · ×' + c.qty : ''); };
    function draw() {
      var list = packs[i], flipped = 0, last = i >= packs.length - 1;
      var dlg = $('ov').querySelector('.dlg') || openDlg('');
      dlg.innerHTML = '<button type="button" class="x" aria-label="ปิด">✕</button><div class="reveal-top"><h2 style="margin:0">' + (isPack ? '🎉 เปิดซอง' + (packs.length > 1 ? ' ' + (i + 1) + '/' + packs.length : '') : '🎁 ได้รับ ' + esc(res.item.name)) + '</h2><span class="grow"></span>' +
        (isPack ? '<button type="button" class="btn sm" data-r="all">พลิกทั้งหมด</button>' : '') + (isPack && !last ? '<button type="button" class="btn pri sm" data-r="next">ซองถัดไป ›</button>' : '<button type="button" class="btn sm" data-r="done">เสร็จสิ้น</button><button type="button" class="btn pri sm" data-r="deck">🃏 ไปจัดเด็ค ›</button>') + '</div>' +
        '<div class="reveal">' + list.map(function (c, n) {
          return '<button type="button" class="rc ' + revClass(c) + (isPack ? '' : ' flip') + '" data-n="' + n + '" aria-label="' + (isPack ? 'พลิกการ์ดใบที่ ' + (n + 1) : esc(c.name)) + '"><span class="b"><img src="' + BACK + '" alt=""></span><span class="f">' + pic(c) + (c.isNew ? '<span class="new">NEW</span>' : '') + (c.qty > 1 ? '<span class="qq">×' + c.qty + '</span>' : '') + '</span></button>';
        }).join('') + '</div><p class="mut center" id="rvInfo" aria-live="polite" style="margin:12px 0 0">' + (isPack ? 'แตะการ์ดเพื่อพลิก' : 'ใบที่มี “NEW” คือการ์ดใหม่ของคุณ · การ์ดเหล่านี้ใช้จัดเด็คที่ Decks ได้ทันที') + '</p>';
      var info = function () {
        if (!isPack) return;
        var nw = list.filter(function (c) { return c.isNew; }).length;
        $('rvInfo').textContent = flipped >= list.length ? (nw ? '✨ ได้การ์ดใหม่ ' + nw + ' ใบ!' : 'ไม่มีการ์ดใหม่ในซองนี้') : 'แตะการ์ดเพื่อพลิก (' + flipped + '/' + list.length + ')';
      };
      dlg.onclick = function (e) {
        if (e.target.closest('.x')) { closeDlg(); return; }
        var rc = e.target.closest('.rc'), act = e.target.closest('[data-r]');
        if (rc && isPack) { if (!rc.classList.contains('flip')) { rc.classList.add('flip'); rc.setAttribute('aria-label', rlabel(list[+rc.dataset.n])); flipped++; info(); } else cardDetail(list[+rc.dataset.n]); }
        else if (rc) cardDetail(list[+rc.dataset.n]);
        if (!act) return;
        if (act.dataset.r === 'all') { dlg.querySelectorAll('.rc').forEach(function (x) { x.classList.add('flip'); x.setAttribute('aria-label', rlabel(list[+x.dataset.n])); }); flipped = list.length; info(); }
        if (act.dataset.r === 'next') { i++; draw(); }
        if (act.dataset.r === 'done') closeDlg();
        if (act.dataset.r === 'deck') { closeDlg(); go('decks'); }
      };
      dlg.setAttribute('aria-label', isPack ? 'เปิดซอง' : 'ได้รับสินค้า'); dlg.removeAttribute('aria-labelledby');
      var f0 = dlg.querySelector('.rc'); if (f0) f0.focus();      // dlg.innerHTML ถูกแทนที่ → โฟกัสเดิมหาย: ย้ายไปการ์ดใบแรก
    }
    openDlg('', function () { if (S.view === 'shop') show('shop'); });
    draw();
  }

  /* ---------- รางวัล (แท็บ Rewards) — รางวัลรายวันแบบตารางเลื่อนแนวนอน · รีเซ็ตเที่ยงคืนเวลาไทย (ตรงกับเซิร์ฟเวอร์) ---------- */
  var rwTimer = 0, RW_DAYS = 7, DAY_MS = 86400000;
  function bkk(ms, opt) { return new Intl.DateTimeFormat('th-TH', Object.assign({ timeZone: 'Asia/Bangkok' }, opt)).format(new Date(ms)); }
  function untilReset() { return DAY_MS - ((Date.now() + 7 * 3600000) % DAY_MS); }   // เวลาไทย = UTC+7 ไม่มี DST
  function clock(ms) { var s = Math.max(0, Math.ceil(ms / 1000)), p = function (x) { return (x < 10 ? '0' : '') + x; }; return p(Math.floor(s / 3600)) + ':' + p(Math.floor(s % 3600 / 60)) + ':' + p(s % 60); }
  function renderRewards() {
    if (S.me) drawRewards(S.me);
    return api('GET', '/api/me').then(function (me) {
      S.me = me;
      if (S.view === 'rewards') drawRewards(me);
    });
  }
  function drawRewards(me) {
      setCoins(me.user.coins); tell({ afDaily: !!me.dailyReady });
      var ready = !!me.dailyReady, amt = me.dailyAmount, t0 = Date.now();
      var tiers = '';
      for (var i = 0; i < RW_DAYS; i++) {
        var ms = t0 + i * DAY_MS, st = i === 0 ? (ready ? 'ready' : 'claimed') : 'locked';
        var foot = st === 'ready' ? '<button type="button" class="collect" data-act="daily">รับเลย</button>'
          : st === 'claimed' ? '<span class="got">✓ รับแล้ว</span>'
          : '<span class="lock">🔒 ' + (i === 1 ? 'พรุ่งนี้' : 'อีก ' + i + ' วัน') + '</span>';
        tiers += '<div class="tier ' + st + '"><div class="tn"><small>DAY</small><b>' + (i + 1) + '</b></div><div class="td">' + (i === 0 ? 'วันนี้' : bkk(ms, { weekday: 'short', day: 'numeric', month: 'short' })) + '</div>' +
          '<div class="tcell"><span class="bigcoin"></span><b>+' + fmt(amt) + '</b><small>เหรียญ</small></div><div class="tfoot">' + foot + '</div></div>';
      }
      $('view').innerHTML = '<div class="page rw">' +
        '<div class="rw-banner"><div class="bt"><small>AVASTFALL TCG</small><h1>DAILY REWARDS</h1><p>ล็อกอินมารับเหรียญฟรีทุกวัน · นำไปซื้อซองการ์ดและ Starter Deck ที่ร้านค้า</p></div><div class="bal"><i class="cn"></i><span>เหรียญของคุณ</span><b data-bal>' + fmt(S.coins) + '</b></div></div>' +
        '<div class="rw-top">' +
          '<div class="rw-card rw-lv"><span class="hexb"><b>' + (ready ? '!' : '✓') + '</b></span><div class="lt"><small>TODAY</small><b>' + (ready ? 'มีรางวัลรอรับ' : 'รับรางวัลวันนี้แล้ว') + '</b><span class="bar"><i class="' + (ready ? '' : 'full') + '" style="width:' + (ready ? 0 : 100) + '%"></i></span></div></div>' +
          '<div class="rw-card rw-next"><small>' + (ready ? 'รอบนี้เหลือเวลา' : 'รับรางวัลถัดไปใน') + '</small><b class="clk" data-clock>' + clock(untilReset()) + '</b><em>รีเซ็ตทุกเที่ยงคืน (เวลาไทย)</em></div>' +
          '<div class="rw-card rw-quest"><small>DAILY REWARD</small><div class="qrow"><span class="bigcoin sm"></span><b>+' + fmt(amt) + ' เหรียญ</b></div>' +
            (ready ? '<button type="button" class="collect big" data-act="daily">COLLECT</button>' : '<button type="button" class="collect big" disabled>รับแล้ว ✓</button>') + '</div>' +
        '</div>' +
        '<h2>ตารางรางวัล <small>' + RW_DAYS + ' วันนับจากวันนี้ · เข้ามารับได้วันละครั้ง</small><span class="grow"></span><button type="button" class="btn sm" data-go="shop">ไปร้านค้า ›</button></h2>' +
        '<div class="rw-track" tabindex="0" aria-label="ตารางรางวัลรายวัน">' + tiers + '</div>' +
      '</div>';
      var tick = function () {
        var ms = untilReset(), el = document.querySelector('[data-clock]');
        if (el) el.textContent = clock(ms);
        if (ms <= 1000 && S.view === 'rewards') { clearInterval(rwTimer); setTimeout(function () { if (S.view === 'rewards') show('rewards'); }, 1500); }   // ข้ามเที่ยงคืน → โหลดสถานะใหม่
      };
      clearInterval(rwTimer); rwTimer = setInterval(tick, 1000);
  }

  /* ---------- สลับหน้า ---------- */
  var RENDER = { home: renderHome, shop: renderShop, rewards: renderRewards };
  var seq = 0;
  function show(v) {
    if (!RENDER[v]) v = 'home'; S.view = v; var my = ++seq; clearInterval(rwTimer);
    document.title = { home: 'Home', shop: 'ร้านค้า', rewards: 'Rewards' }[v] + ' · AvastFall TCG';
    try { history.replaceState(null, '', '#' + v); } catch (e) { }
    tell({ afHubView: v });
    if (v === 'shop' && !S.shopItems) $('view').innerHTML = '<div class="page"><h1>ร้านค้า</h1><div class="box empty">กำลังโหลดสินค้า…</div></div>';
    if (v === 'rewards' && !S.me) $('view').innerHTML = '<div class="page"><h1>รางวัลประจำวัน</h1><div class="box empty">กำลังโหลดรางวัล…</div></div>';
    var vw = $('view'); vw.classList.remove('in'); requestAnimationFrame(function () { if (my === seq) vw.classList.add('in'); }); window.scrollTo(0, 0);
    return RENDER[v]().then(function () {
      if (my !== seq) return;
    }).catch(function (e) { if (my === seq) $('view').innerHTML = '<div class="page"><div class="box empty">โหลดข้อมูลไม่สำเร็จ: ' + esc(e.message) + '<br><br><button type="button" class="btn" data-view="' + v + '">ลองใหม่</button></div></div>'; });
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    var vb = t.closest('[data-view]'); if (vb) { show(vb.dataset.view); return; }
    var md = t.closest('[data-mode]'); if (md) {
      S.mode = md.dataset.mode; try { localStorage.setItem('af-lobby-mode', S.mode); } catch (er) { }
      var G = game(); if (G) { if (!isOl() && G.ui.ol) window.parent.olLeave(true); G.ui.cfg.mode = isOl() ? 'online' : (G.ui.cfg.mode === 'online' ? 'bot' : G.ui.cfg.mode); G.saveCfg(); G.ui.err = ''; }
      var mn = (MODES.filter(function (m) { return m[0] === S.mode; })[0] || MODES[0])[1]; if (S.mode === 'match') S.hint = matchHint(); else if (S.mode !== 'online') S.hint = 'กด PLAY เพื่อเริ่ม ' + mn + ' ทันที';
      lastSig = ''; refreshCtl(); redrawEmblem();
      if (S.mode === 'match') api('GET', '/api/me').then(function (me) { S.me = me; if (S.mode === 'match') { S.hint = matchHint(); redrawEmblem(); refreshCtl(); } }).catch(function () { });   // แต้มล่าสุด (เพิ่งเล่นจบ)
      Array.prototype.forEach.call(document.querySelectorAll('.mode'), function (b) { var on = b === md; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
      return;
    }
    var hd = t.closest('[data-hdr]'); if (hd) {
      var k = hd.dataset.hdr;
      if (k === 'notes') { var nd = $('ndot'); if (nd) nd.hidden = true; }
      try { if (k !== 'guide' && window.parent.AFSite && window.parent.AFSite.panel) { window.parent.AFSite.panel(k); return; } } catch (er) { }
      tell({ afHdr: k }); return;
    }
    var g = t.closest('[data-go]'); if (g) { if (g.closest('.ov')) closeDlg(); go(g.dataset.go, g.dataset.deck ? { deckId: g.dataset.deck } : null); return; }
    var inf = t.closest('[data-info]'); if (inf && inf.closest('.item')) { openItem(inf.closest('.item').dataset.id); return; }
    var cc = t.closest('[data-card]'); if (cc && S.byId) { cardDetail(S.byId[cc.dataset.card.toLowerCase()]); return; }
    var a = t.closest('[data-act]'); if (!a) return;
    var item = a.closest('.item'), id = item && item.dataset.id;
    if (a.dataset.act === 'inc' || a.dataset.act === 'dec') {
      var it = S.items && S.items[id] || { price: 0, kind: 'pack' }, max = ['pack','special_pack','mystery_box'].indexOf(it.kind) >= 0 ? 10 : 3, q = Math.max(1, Math.min(max, (S.qty[id] || 1) + (a.dataset.act === 'inc' ? 1 : -1)));
      S.qty[id] = q; item.querySelector('[data-q]').textContent = q; item.querySelector('[data-total]').textContent = fmt(it.price * q); refreshBuyState();
    } else if (a.dataset.act === 'buy') buy(id, a);
    else if (a.dataset.act === 'play') launch(null);
    else if (a.dataset.act === 'setup') openMatch();
    else if (a.dataset.act === 'sets') openSets();
    else if (a.dataset.act === 'ladder') openLadder();
    else if (a.dataset.act === 'rkclaim') claimRank(a.dataset.tier, a);
    else if (/^ol/.test(a.dataset.act)) olAct(a.dataset.act);
    else if (a.dataset.act === 'resume') go('play');
    else if (a.dataset.act === 'playdeck') launch(a.dataset.deck);
    else if (a.dataset.act === 'daily') { a.disabled = true; api('POST', '/api/me/daily').then(function (r) { setCoins(r.coins); tell({ afDaily: false }); toast('🎁 ได้รับ ' + r.amount + ' เหรียญ!'); show(S.view); }).catch(function (er) { toast(er.message, true); a.disabled = false; }); }
  });
  /* เว็บหลักสั่งสลับหน้า (แท็บ Home / Shop บนแถบเมนู) */
  addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data) return;
    if (e.data.afNotesSeen) { var nd = $('ndot'); if (nd) nd.hidden = true; }
    if (e.data.afView && RENDER[e.data.afView]) show(e.data.afView);
  });

  var h = location.hash.replace('#', '');
  show(RENDER[h] ? h : 'home');
})();
