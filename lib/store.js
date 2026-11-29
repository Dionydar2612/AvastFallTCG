// เก็บ/โหลดข้อมูลการ์ด  ·  ฐานข้อมูลหลัก = Supabase (ตาราง cards, card_sets, elements, card_backups)
//   - state ในหน่วยความจำเป็นแคชของฐานข้อมูล: โหลดตอนเริ่มเซิร์ฟเวอร์ และอัปเดตทุกครั้งที่ save()
//   - ถ้าฐานข้อมูลยังว่าง (ครั้งแรก) จะ seed จาก data/*.json ที่มากับโค้ดให้อัตโนมัติ
//   - รูปการ์ด "ฝังในโค้ด": อยู่ที่ public/images/<รหัส>.jpg (ตั้ง DATA_DIR/IMG_DIR เฉพาะกรณีต้องการที่เก็บรูปแยก)
const fs = require("fs"), path = require("path");
const { strip } = require("./importer");
const supa = require("./supa");
const root = path.join(__dirname, "..");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : null;
const imgDir = process.env.IMG_DIR ? path.resolve(process.env.IMG_DIR) : DATA_DIR ? path.join(DATA_DIR, "images") : path.join(root, "public", "images");
const seedDir = path.join(root, "data");
const dataDir = DATA_DIR ? path.join(DATA_DIR, "data") : seedDir;
// Local source หมายถึงไฟล์ JSON ที่อยู่ใน GitHub Repository (data/*.json)
const localMetadataDir = seedDir;
const sourceImageMap = new Map();
try { fs.mkdirSync(dataDir, { recursive: true }); } catch (e) { }
const IMG_EXT = ["jpg", "png", "webp"];
const MAX_BACKUPS = 30;
const READ_ONLY_RUNTIME = process.env.VERCEL === "1" || process.env.READ_ONLY_FS === "1";
const IMAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "avastfall-card-images";
const MODES_KEY = "storage_modes_v1";
const storageModes = { metadata: "supabase", images: "local" };
let imageCache = null;
const state = { cards: [], decks: [], elements: {}, byId: new Map(), raw: [], imgs: new Map() };
const listeners = [];
const onChange = (fn) => listeners.push(fn);          // เรียกหลัง save() สำเร็จ (ใช้สร้างสินค้าในร้านให้ชุดใหม่)

const readSeed = (f) => JSON.parse(fs.readFileSync(path.join(seedDir, f), "utf8"));
function loadSourceImageManifest(cards) {
  sourceImageMap.clear();
  for (const c of cards || []) {
    const image = String(c.image || c.imageUrl || "");
    const match = image.match(/(?:^|\/)([^/?#]+)\.(jpg|jpeg|png|webp)(?:[?#].*)?$/i);
    if (match && c.id) sourceImageMap.set(String(c.id).toLowerCase(), `/images/${match[1]}.${match[2]}`);
  }
}
const cardRow = (c) => ({ id: c.id, deck: c.deck, no: String(c.no), name: c.name, type: c.type, rarity: c.rarity || null, data: c, updated_at: new Date().toISOString() });
const deckRow = (d) => ({ id: d.id, name: d.name || d.id, data: d, updated_at: new Date().toISOString() });

async function init() {
  try { loadSourceImageManifest(readSeed("cards.json")); } catch {}
  if (!READ_ONLY_RUNTIME) fs.mkdirSync(imgDir, { recursive: true });
  if (supa.enabled) {
    try {
      const row = supa.must(await supa.db.from("app_meta").select("value").eq("key", MODES_KEY).maybeSingle(), "storage modes");
      if (row?.value) {
        if (["local", "supabase"].includes(row.value.metadata)) storageModes.metadata = row.value.metadata;
        if (["local", "supabase"].includes(row.value.images)) storageModes.images = row.value.images;
      }
    } catch (e) { console.warn("อ่าน storage modes ไม่สำเร็จ ใช้ค่าเริ่มต้น:", e.message); }
  } else {
    storageModes.metadata = "local";
    storageModes.images = "local";
  }
  // Vercel อ่าน Local Source จากไฟล์ที่ Deploy มาพร้อมโค้ดได้ แต่เขียนทับไฟล์ไม่ได้

  if (!READ_ONLY_RUNTIME && DATA_DIR && !fs.readdirSync(imgDir).length) {            // ดิสก์แยกที่ยังว่าง → คัดลอกรูปเริ่มต้นไปให้
    const seed = path.join(root, "public", "images");
    if (fs.existsSync(seed) && path.resolve(seed) !== imgDir) for (const f of fs.readdirSync(seed)) fs.copyFileSync(path.join(seed, f), path.join(imgDir, f));
  }
  if (storageModes.metadata === "local" || !supa.enabled) {
    await loadLocalMetadata();
  } else {
    await load();
    if (!state.raw.length) { await seedDb(); await load(); }
  }
  if (storageModes.images === "supabase" && supa.enabled) {
    try { await loadStorageImages(); } catch (e) { console.warn("⚠ Supabase Storage ยังโหลดรูปไม่ได้:", e.message); imageCache = new Map(); state.imgs = new Map(); rebuild(); }
  } else { imageCache = null; rebuild(); }
}

async function seedDb() {
  console.log("seeding Supabase จาก data/*.json …");
  const cards = readSeed("cards.json").map(strip), decks = readSeed("decks.json"), els = readSeed("elements.json");
  for (const part of supa.chunk(cards)) supa.must(await supa.db.from("cards").upsert(part.map(cardRow)), "seed cards");
  for (const part of supa.chunk(decks)) supa.must(await supa.db.from("card_sets").upsert(part.map(deckRow)), "seed card_sets");
  supa.must(await supa.db.from("elements").upsert(Object.entries(els).map(([name, data]) => ({ name, data }))), "seed elements");
}

async function load() {
  state.raw = (await supa.fetchAll("cards", "id,data", "id")).map((r) => strip(r.data));
  state.decks = (await supa.fetchAll("card_sets", "id,data", "id")).map((r) => r.data);
  state.elements = Object.fromEntries((await supa.fetchAll("elements", "name,data", "name")).map((r) => [r.name, r.data]));
  rebuild();
}
function writeJsonAtomic(file, value) {
  const target = path.join(localMetadataDir, file), temp = `${target}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify(value, null, 2)); fs.renameSync(temp, target);
}
async function loadLocalMetadata() {
  const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(path.join(localMetadataDir, file), "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; return fallback; } };
  const sourceCards = read("cards.json", readSeed("cards.json"));
  loadSourceImageManifest(sourceCards);
  state.raw = sourceCards.map(strip);
  state.decks = read("decks.json", readSeed("decks.json"));
  state.elements = read("elements.json", readSeed("elements.json"));
  rebuild();
}
function saveLocalMetadata() {
  if (READ_ONLY_RUNTIME) throw new Error("Local Metadata มาจาก GitHub Source Code และเป็นแบบอ่านอย่างเดียวบน Vercel กรุณาแก้ data/*.json แล้ว Commit/Push เพื่อ Deploy");
  const cardsWithSourceImages = state.raw.map(c => {
    const image = sourceImageMap.get(String(c.id).toLowerCase());
    return image ? { ...c, image } : c;
  });
  writeJsonAtomic("cards.json", cardsWithSourceImages);
  writeJsonAtomic("decks.json", state.decks);
  writeJsonAtomic("elements.json", state.elements);
}

function imageMap() {
  if (imageCache) return new Map(imageCache);
  const m = new Map();
  try { for (const f of fs.readdirSync(imgDir)) {
    const mt = f.match(/^(.+)\.(jpg|jpeg|png|webp)$/i); if (!mt) continue;
    m.set(mt[1].toLowerCase(), `/images/${f}?v=${Math.floor(fs.statSync(path.join(imgDir, f)).mtimeMs / 1000)}`);
  }} catch {}
  if (storageModes.images === "local") for (const [id, url] of sourceImageMap) if (!m.has(id)) m.set(id, url);
  return m;
}

async function loadStorageImages() {
  if (!supa.enabled) return;
  const bucket = supa.db.storage.from(IMAGE_BUCKET), m = new Map();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await bucket.list("", { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`Supabase Storage (${IMAGE_BUCKET}): ${error.message}`);
    for (const file of data || []) {
      const mt = String(file.name || "").match(/^(.+)\.(jpg|jpeg|png|webp)$/i); if (!mt) continue;
      const { data: url } = bucket.getPublicUrl(file.name);
      m.set(mt[1].toLowerCase(), url.publicUrl);
    }
    if (!data || data.length < 1000) break;
  }
  imageCache = m; state.imgs = new Map(m); rebuild();
}
function rebuild() {
  const im = imageMap();
  state.cards = state.raw.filter((c) => !c.archived_at).map((c) => { const o = strip(c), img = im.get(c.id.toLowerCase()); if (img) o.image = img; return o; });
  state.byId = new Map(state.cards.map((c) => [c.id.toLowerCase(), c]));
  state.imgs = im;
}
const hasImage = (id) => state.imgs.has(id.toLowerCase());

async function backup(note) {
  if (!supa.enabled) return;
  supa.must(await supa.db.from("card_backups").insert({ note: note || "", n_cards: state.raw.length, n_decks: state.decks.length, payload: { cards: state.raw, decks: state.decks } }), "backup");
  const old = supa.must(await supa.db.from("card_backups").select("id").order("id", { ascending: false }).range(MAX_BACKUPS, MAX_BACKUPS + 200), "backup list");
  if (old && old.length) await supa.db.from("card_backups").delete().in("id", old.map((r) => r.id));
}

// บันทึกการ์ด/เด็คลง Supabase (เฉพาะแถวที่เปลี่ยน/ถูกลบ) แล้วค่อยอัปเดตแคชในหน่วยความจำ — ถ้าฐานข้อมูลล้มเหลวจะโยน error และแคชไม่เปลี่ยน
async function save({ cards, decks }, note) {
  if (storageModes.metadata === "local") {
    if (READ_ONLY_RUNTIME) throw new Error("Local metadata ใช้ไม่ได้บน Vercel");
    if (cards) state.raw = cards.map(strip);
    if (decks) state.decks = decks;
    saveLocalMetadata(); rebuild();
    for (const fn of listeners) { try { await fn(); } catch (e) { console.error("store listener:", e.message); } }
    return;
  }
  if (!supa.enabled) throw new Error("ยังไม่ได้ตั้งค่า Supabase จึงบันทึกไม่ได้");
  await backup(note);
  if (cards) {
    const incoming = cards.map(strip), before = new Map(state.raw.map((c) => [c.id, c]));
    const activeBefore = state.raw.filter((c) => !c.archived_at);
    const keep = new Set(incoming.map((c) => c.id));
    const archived = activeBefore.filter((c) => !keep.has(c.id)).map((c) => ({ ...c, archived_at: new Date().toISOString() }));
    const stillArchived = state.raw.filter((c) => c.archived_at && !keep.has(c.id));
    const nextAll = [...incoming, ...stillArchived, ...archived];
    const changed = nextAll.filter((c) => JSON.stringify(before.get(c.id)) !== JSON.stringify(c));
    for (const part of supa.chunk(changed)) supa.must(await supa.db.from("cards").upsert(part.map(cardRow)), "save/archive cards");
    state.raw = nextAll;
  }
  if (decks) {
    const before = new Map(state.decks.map((d) => [d.id, JSON.stringify(d)]));
    const changed = decks.filter((d) => before.get(d.id) !== JSON.stringify(d));
    const keep = new Set(decks.map((d) => d.id)), gone = [...before.keys()].filter((id) => !keep.has(id));
    for (const part of supa.chunk(changed)) supa.must(await supa.db.from("card_sets").upsert(part.map(deckRow)), "save card_sets");
    for (const part of supa.chunk(gone)) supa.must(await supa.db.from("card_sets").delete().in("id", part), "delete card_sets");
    state.decks = decks;
  }
  rebuild();
  for (const fn of listeners) { try { await fn(); } catch (e) { console.error("store listener:", e.message); } }
}

async function setArchived(id, archived) {
  if (storageModes.metadata === "local") {
    const key = String(id).toLowerCase(), card = state.raw.find(c => String(c.id).toLowerCase() === key);
    if (!card) return false;
    const next = { ...card }; if (archived) next.archived_at = new Date().toISOString(); else delete next.archived_at;
    state.raw = state.raw.map(c => c.id === card.id ? next : c); saveLocalMetadata(); rebuild();
    for (const fn of listeners) { try { await fn(); } catch (e) { console.error("store listener:", e.message); } }
    return true;
  }
  if (!supa.enabled) throw new Error("ยังไม่ได้ตั้งค่า Supabase จึงบันทึกไม่ได้");
  const key = String(id).toLowerCase();
  const card = state.raw.find((c) => String(c.id).toLowerCase() === key);
  if (!card) return false;
  if (!!card.archived_at === !!archived) return true;
  await backup(`${archived ? "archive" : "restore"} ${card.id}`);
  const next = { ...card };
  if (archived) next.archived_at = new Date().toISOString(); else delete next.archived_at;
  supa.must(await supa.db.from("cards").upsert(cardRow(next)), "archive card");
  state.raw = state.raw.map((c) => c.id === card.id ? next : c);
  rebuild();
  for (const fn of listeners) { try { await fn(); } catch (e) { console.error("store listener:", e.message); } }
  return true;
}

async function listBackups() {
  if (!supa.enabled) return [];
  const rows = supa.must(await supa.db.from("card_backups").select("id,at,note,n_cards,n_decks").order("id", { ascending: false }).limit(MAX_BACKUPS), "backups");
  return rows.map((r) => ({ name: String(r.id), at: r.at, note: r.note, cards: r.n_cards, decks: r.n_decks }));
}
async function restore(name) {
  if (!/^\d{1,15}$/.test(String(name))) throw new Error("bad_name");
  const r = supa.must(await supa.db.from("card_backups").select("payload").eq("id", Number(name)).maybeSingle(), "restore");
  if (!r) throw new Error("not_found");
  await save({ cards: r.payload.cards, decks: r.payload.decks }, `restore #${name}`);
}

async function saveImage(id, ext, buf) {
  if (storageModes.images === "supabase") {
    if (!supa.enabled) throw new Error("ยังไม่ได้ตั้งค่า Supabase Storage");
    if (!supa.enabled) throw new Error("Vercel ต้องเชื่อมต่อ Supabase เพื่อเก็บรูปการ์ดใน Storage");
    const bucket = supa.db.storage.from(IMAGE_BUCKET);
    const base = String(id);
    const old = ["jpg", "jpeg", "png", "webp"].filter(e => e !== ext).map(e => `${base}.${e}`);
    if (old.length) { const removed = await bucket.remove(old); if (removed.error) throw new Error(`ลบรูปเวอร์ชันเก่าไม่สำเร็จ: ${removed.error.message}`); }
    const contentType = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : "image/webp";
    const { error } = await bucket.upload(`${base}.${ext}`, buf, { contentType, upsert: true, cacheControl: "3600" });
    if (error) throw new Error(`อัปโหลดรูปไป Supabase Storage ไม่สำเร็จ: ${error.message}`);
    const { data } = bucket.getPublicUrl(`${base}.${ext}`);
    if (!imageCache) imageCache = imageMap();
    imageCache.set(base.toLowerCase(), data.publicUrl); state.imgs = new Map(imageCache); rebuild();
    return data.publicUrl;
  }
  if (READ_ONLY_RUNTIME) throw new Error("Local Images มาจาก GitHub Source Code และเป็นแบบอ่านอย่างเดียวบน Vercel กรุณาเพิ่ม/แทนที่ไฟล์ใน public/images แล้ว Commit/Push เพื่อ Deploy");
  for (const e of [...IMG_EXT, "jpeg"]) { const p = path.join(imgDir, `${id}.${e}`); if (e !== ext && fs.existsSync(p)) fs.unlinkSync(p); }
  fs.writeFileSync(path.join(imgDir, `${id}.${ext}`), buf);
  sourceImageMap.set(String(id).toLowerCase(), `/images/${id}.${ext}`);
  imageCache = null; rebuild();
  return `/images/${id}.${ext}`;
}
async function getStorageModes() {
  let sourceImageFiles = 0;
  try { sourceImageFiles = fs.readdirSync(imgDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).length; } catch {}
  return {
    ...storageModes,
    runtime: READ_ONLY_RUNTIME ? "vercel-github-source" : "repository-working-tree",
    local_available: true,
    local_read_available: true,
    local_write_available: !READ_ONLY_RUNTIME,
    supabase_available: !!supa.enabled,
    metadata_source: "GitHub Repository: data/*.json",
    images_source: "GitHub Repository: public/images/",
    metadata_count: state.raw.length,
    active_cards: state.cards.length,
    image_count: state.imgs.size,
    source_image_files: sourceImageFiles
  };
}

async function migrateImages(from, to, origin) {
  if (from === to) return { copied: 0, source: to === "local" ? "GitHub public/images" : "Supabase Storage" };
  if (to === "local") {
    const refs = sourceImageMap.size;
    let files = 0;
    try { files = fs.readdirSync(imgDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).length; } catch {}
    if (!refs && !files) throw new Error("ไม่พบรายการรูปภาพ Local ใน data/cards.json หรือ public/images ของ Source Code");
    return { copied: 0, source: "GitHub public/images", note: "สลับไปใช้ไฟล์ที่ Commit อยู่ใน Repository โดยไม่เขียนไฟล์ลง Vercel" };
  }
  if (!supa.enabled) throw new Error("ยังไม่ได้ตั้งค่า Supabase");
  let files = [];
  try { files = fs.readdirSync(imgDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f)); } catch {}
  const bucket = supa.db.storage.from(IMAGE_BUCKET);
  let copied = 0;
  if (files.length) {
    for (const f of files) {
      const ext = f.split(".").pop().toLowerCase(), id = f.replace(/\.[^.]+$/, "");
      const type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : "image/webp";
      const r = await bucket.upload(`${id}.${ext}`, fs.readFileSync(path.join(imgDir, f)), { contentType: type, upsert: true });
      if (r.error) throw new Error(`อัปโหลด ${f} ไม่สำเร็จ: ${r.error.message}`);
      copied++;
    }
  } else {
    const entries = [...sourceImageMap.entries()];
    if (!origin || !entries.length) throw new Error("ไม่พบไฟล์รูปใน public/images หรือ URL ของเว็บไซต์สำหรับอ่านไฟล์ Source Code");
    for (const [id, url] of entries) {
      const response = await fetch(new URL(url, origin));
      if (!response.ok) throw new Error(`อ่านรูป ${id} จาก GitHub Source ไม่สำเร็จ (HTTP ${response.status})`);
      const body = Buffer.from(await response.arrayBuffer());
      const ext = (url.match(/\.(jpg|jpeg|png|webp)(?:[?#]|$)/i) || [,"jpg"])[1].toLowerCase();
      const type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : "image/webp";
      const r = await bucket.upload(`${id}.${ext}`, body, { contentType: type, upsert: true });
      if (r.error) throw new Error(`อัปโหลด ${id}.${ext} ไม่สำเร็จ: ${r.error.message}`);
      copied++;
    }
  }
  return { copied, source: "GitHub public/images" };
}

async function setStorageModes(next, origin) {
  const metadata = next?.metadata, images = next?.images;
  if (!["local","supabase"].includes(metadata) || !["local","supabase"].includes(images)) throw new Error("เลือกแหล่งข้อมูลไม่ถูกต้อง");
  if ((metadata === "supabase" || images === "supabase") && !supa.enabled) throw new Error("ยังไม่ได้ตั้งค่า Supabase");
  const previous = { ...storageModes };

  if (metadata !== previous.metadata) {
    if (metadata === "local") {
      await loadLocalMetadata(); // switch to repository source; never write Supabase data into deployed files
    } else {
      for (const part of supa.chunk(state.raw)) supa.must(await supa.db.from("cards").upsert(part.map(cardRow)), "migrate cards to Supabase");
      for (const part of supa.chunk(state.decks)) supa.must(await supa.db.from("card_sets").upsert(part.map(deckRow)), "migrate decks to Supabase");
      supa.must(await supa.db.from("elements").upsert(Object.entries(state.elements).map(([name,data])=>({name,data}))), "migrate elements to Supabase");
    }
  }

  const imageResult = await migrateImages(previous.images, images, origin);
  const config = { metadata, images, updated_at: new Date().toISOString() };
  supa.must(await supa.db.from("app_meta").upsert({ key: MODES_KEY, value: config }), "save storage modes");
  storageModes.metadata = metadata; storageModes.images = images;
  if (metadata === "supabase" && metadata !== previous.metadata) await load();
  imageCache = null;
  if (images === "supabase") await loadStorageImages(); else rebuild();
  return {
    modes: await getStorageModes(),
    image_migration: imageResult,
    metadata_source: metadata === "local" ? "GitHub Repository data/*.json" : "Supabase Database",
    images_source: images === "local" ? "GitHub Repository public/images/" : `Supabase Storage (${IMAGE_BUCKET})`
  };
}

module.exports = { state, init, load, save, setArchived, hasImage, listBackups, restore, saveImage, loadStorageImages, onChange, imgDir, dataDir, DATA_DIR, getStorageModes, setStorageModes };
