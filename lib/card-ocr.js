"use strict";

const MAX_BYTES = 8 * 1024 * 1024;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.8-flash";
const SCHEMA = {
  deck: "string|null", no: "string|null", variant: "string|null", name: "string|null",
  type: "Avatar|Unit|Spell|Ultimate|null", sub: "string|null", element: "string|null",
  elements: "string[]", rarity: "string|null", rotation: "string|null", artist: "string|null",
  cost: "number|null", cri: "number|null", atk: "number|null", def: "number|null", sc: "number|null",
  tribe: "string|null", effects: [{ keyword: "string", text: "string" }], flavor: "string|null"
};
const FIELDS = ["deck", "no", "variant", "name", "type", "sub", "element", "rarity", "rotation", "artist", "tribe", "flavor"];
const NUMBERS = ["cost", "cri", "atk", "def", "sc"];

function imageMime(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}
function validateImage(file) {
  if (!file?.buffer?.length) throw Object.assign(new Error("กรุณาเลือกไฟล์รูปการ์ด"), { status: 400 });
  if (file.size > MAX_BYTES) throw Object.assign(new Error("รูปต้องมีขนาดไม่เกิน 8MB"), { status: 413 });
  const actual = imageMime(file.buffer);
  if (!actual || actual !== file.mimetype) throw Object.assign(new Error("ไฟล์ไม่ใช่รูป JPG, PNG หรือ WEBP ที่ถูกต้อง"), { status: 400 });
  return actual;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function isTransientStatus(status) { return [408, 429, 500, 502, 503, 504].includes(status); }
async function fetchRetry(url, options, label, { attempts = 2, timeoutMs = 35000 } = {}) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        const error = new Error(`${label} ตอบกลับ HTTP ${response.status}${body ? `: ${body.slice(0, 260)}` : ""}`);
        error.status = response.status;
        if (isTransientStatus(response.status) && attempt + 1 < attempts) {
          const retryAfter = Number(response.headers.get("retry-after"));
          await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(1500, retryAfter * 1000) : 500);
          last = error;
          continue;
        }
        throw error;
      }
      return await response.json();
    } catch (error) {
      last = error;
      const retryable = error.name === "AbortError" || error.name === "TypeError" || isTransientStatus(error.status);
      if (retryable && attempt + 1 < attempts) {
        await sleep(500);
        continue;
      }
      if (error.name === "AbortError") throw Object.assign(new Error(`${label} ใช้เวลานานเกิน ${Math.round(timeoutMs / 1000)} วินาที`), { status: 504 });
      throw error;
    } finally { clearTimeout(timer); }
  }
  throw last || new Error(`${label} ล้มเหลว`);
}
async function runTyphoon(buffer, mime) {
  if (!process.env.TYPHOON_API_KEY) throw Object.assign(new Error("ยังไม่ได้ตั้งค่า TYPHOON_API_KEY ใน Environment"), { status: 503 });
  const form = new FormData();
  const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
  form.append("file", new Blob([buffer], { type: mime }), `card.${ext}`);
  const result = await fetchRetry("https://api.opentyphoon.ai/v1/ocr", {
    method: "POST", headers: { Authorization: `Bearer ${process.env.TYPHOON_API_KEY}` }, body: form
  }, "Typhoon OCR", { attempts: 2, timeoutMs: 45000 });
  const content = result?.results?.[0]?.message?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("Typhoon OCR ไม่พบข้อความที่อ่านได้");
  let parsed;
  try { parsed = JSON.parse(content); } catch { parsed = { natural_text: content }; }
  const text = parsed?.natural_text || parsed?.text || "";
  if (typeof text !== "string" || !text.trim()) throw new Error("Typhoon OCR ส่งข้อความว่างกลับมา");
  return text.trim();
}
function parseJson(text) {
  const cleaned = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}
function normalize(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Gemini ส่งข้อมูลไม่ใช่ JSON object");
  const out = {};
  for (const key of FIELDS) out[key] = typeof data[key] === "string" && data[key].trim() ? data[key].trim() : null;
  for (const key of NUMBERS) out[key] = typeof data[key] === "number" && Number.isFinite(data[key]) ? data[key] : null;
  out.elements = Array.isArray(data.elements) ? [...new Set(data.elements.filter(x => typeof x === "string" && x.trim()).map(x => x.trim()))].slice(0, 5) : [];
  if (out.elements.length && !out.element) out.element = out.elements[0];
  if (out.element && !out.elements.includes(out.element)) out.elements.unshift(out.element);
  out.effects = Array.isArray(data.effects) ? data.effects.slice(0, 5).filter(x => x && typeof x === "object" && typeof x.text === "string" && x.text.trim()).map(x => ({ keyword: typeof x.keyword === "string" ? x.keyword.trim() : "", text: x.text.trim() })) : [];
  if (!new Set(["Avatar", "Unit", "Spell", "Ultimate"]).has(out.type)) out.type = null;
  return out;
}
async function runGeminiWithModel(ocrText, model) {
  const prompt = `อ่าน OCR การ์ดเกมภาษาไทย แล้วคืน JSON ตาม schema เท่านั้น ห้ามเดาหรือเติมข้อมูลที่ไม่มีใน OCR; ถ้าไม่ชัดให้ null, elements=[], effects=[].
คัดลอกชื่อและข้อความไทยตามต้นฉบับ ห้ามสรุปหรือแก้ถ้อยคำกติกา
แยก effects เป็นรายการตาม keyword เช่น AUTO, ACTIVATE; เก็บข้อความกติกาให้ครบ
สำคัญเรื่อง Flavor: คำพูด/วลีสั้นที่พิมพ์แยกบรรทัดอยู่ก่อนชื่อการ์ด ให้ใส่ใน flavor ไม่ใช่ name หรือ effects. ตัวอย่าง OCR: “จงลุกโขกช่วง” ตามด้วย “เคาน์เตสสีเลือด อลิซาเบธ บาโฮรี่” => flavor คือ “จงลุกโขกช่วง” และ name คือ “เคาน์เตสสีเลือด อลิซาเบธ บาโฮรี่”. หากไม่พบข้อความลักษณะนี้ให้ flavor=null.
type ใช้เฉพาะ Avatar, Unit, Spell, Ultimate เมื่อเห็นชัด; ตัวเลขต้องเป็น number; deck/no/variant ต้องอ่านรหัสได้ชัด; elements ใส่ธาตุทั้งหมดและ element คือธาตุแรก; artist อ่านจากบรรทัดเครดิต @ชื่อ.
Schema: ${JSON.stringify(SCHEMA)}
OCR:
${ocrText}`;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const result = await fetchRetry(url, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens: 2048, responseMimeType: "application/json" } })
  }, `Gemini (${model})`, { attempts: 2, timeoutMs: 30000 });
  const output = result?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("");
  if (!output) throw new Error(`Gemini (${model}) ไม่ส่งผลลัพธ์ JSON กลับมา`);
  try { return normalize(parseJson(output)); }
  catch (error) { throw new Error(`Gemini ส่ง JSON ไม่ถูกต้อง: ${error.message}`); }
}
async function runGemini(ocrText) {
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error("ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Environment"), { status: 503 });
  try {
    return await runGeminiWithModel(ocrText, MODEL);
  } catch (error) {
    const transient = isTransientStatus(error.status) || /HTTP (429|500|502|503|504)/.test(error.message || "");
    if (!transient || !FALLBACK_MODEL || FALLBACK_MODEL === MODEL) throw error;
    return await runGeminiWithModel(ocrText, FALLBACK_MODEL);
  }
}
async function scan(file) {
  const mime = validateImage(file);
  const started = Date.now();
  const ocrStarted = Date.now();
  const ocrText = await runTyphoon(file.buffer, mime);
  const ocrMs = Date.now() - ocrStarted;
  const extractStarted = Date.now();
  const card = await runGemini(ocrText);
  const extractMs = Date.now() - extractStarted;
  return { card, ocrText, timings: { ocrMs, extractMs, totalMs: Date.now() - started, model: MODEL } };
}
module.exports = { scan, MAX_BYTES };
