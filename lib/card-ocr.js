"use strict";

const MAX_BYTES = 8 * 1024 * 1024;
const MODEL = (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();
const FALLBACK_MODEL = (process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite").trim();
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
async function fetchRetry(url, options, label) {
  let last;
  const maxAttempts = 5;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (response.status === 408 || response.status === 429 || response.status >= 500) {
        const body = await response.text().catch(() => "");
        const error = new Error(`${label} ตอบกลับ HTTP ${response.status}${body ? `: ${body.slice(0, 500)}` : ""}`);
        error.statusCode = response.status;
        if (attempt < maxAttempts - 1) {
          const retryAfter = Number(response.headers.get("retry-after"));
          const delay = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(30000, retryAfter * 1000)
            : Math.min(20000, 2000 * (2 ** attempt));
          await sleep(delay);
          continue;
        }
        throw error;
      }
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        const error = new Error(`${label} ตอบกลับ HTTP ${response.status}${body ? `: ${body.slice(0, 500)}` : ""}`);
        error.statusCode = response.status;
        throw error;
      }
      return await response.json();
    } catch (error) {
      last = error;
      if (error.name === "AbortError") last = new Error(`${label} ใช้เวลานานเกินกำหนด (90 วินาที)`);
      if (attempt < maxAttempts - 1 && (error.name === "AbortError" || error.name === "TypeError")) {
        await sleep(Math.min(20000, 2000 * (2 ** attempt)));
        continue;
      }
      throw last;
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
  }, "Typhoon OCR");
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
async function requestGeminiModel(model, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const result = await fetchRetry(url, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: "application/json" } })
  }, `Gemini (${model})`);
  const output = result?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("");
  if (!output) throw new Error(`Gemini (${model}) ไม่ส่งผลลัพธ์ JSON กลับมา`);
  try { return normalize(parseJson(output)); }
  catch (error) { throw new Error(`Gemini (${model}) ส่ง JSON ไม่ถูกต้อง: ${error.message}`); }
}
async function runGemini(ocrText) {
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error("ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Environment"), { status: 503 });
  const prompt = `คุณเป็นระบบถอดข้อมูลการ์ดเกมจากข้อความ OCR ภาษาไทย\nดึงเฉพาะข้อมูลที่ปรากฏชัดในข้อความ OCR เท่านั้น ห้ามคาดเดาหรือเติมข้อมูลเอง หากไม่ชัดเจนให้ใช้ null (สำหรับ elements ใช้ [] และ effects ใช้ [])\n- รักษาข้อความไทย ชื่อ และคำอธิบายเอฟเฟกต์ตามต้นฉบับ ห้ามสรุป/เรียบเรียง/เปลี่ยนความหมายกติกา\n- แยกเอฟเฟกต์เมื่อข้อความ/รูปแบบบ่งชี้ว่าเป็นคนละเอฟเฟกต์อย่างชัดเจน ไม่เกิน 5 รายการ; keyword ต้องแยกจาก text เฉพาะเมื่อเห็นชัด\n- type อนุญาตเฉพาะ Avatar, Unit, Spell, Ultimate และต้องระบุได้ชัดเจน\n- deck, no, variant ระบุได้เฉพาะเมื่อเห็นรหัสการ์ดชัดเจน; หากแยกไม่ได้ให้ null\n- numeric fields ต้องเป็น JSON number หรือ null ไม่ใช่ string\n- elements ใส่ธาตุทุกธาตุที่เห็นชัด; element เป็นธาตุแรก\n- flavor แยกจาก effects เฉพาะเมื่อเห็นว่าเป็นข้อความ flavor\n- ส่ง JSON object ตาม schema นี้เท่านั้น ไม่มี markdown หรือข้อความประกอบ\nSchema: ${JSON.stringify(SCHEMA)}\nOCR TEXT:\n${ocrText}`;
  try {
    return await requestGeminiModel(MODEL, prompt);
  } catch (error) {
    const isTemporary = error.statusCode === 408 || error.statusCode === 429 || error.statusCode >= 500;
    if (!isTemporary || !FALLBACK_MODEL || FALLBACK_MODEL === MODEL) throw error;
    try {
      return await requestGeminiModel(FALLBACK_MODEL, prompt);
    } catch (fallbackError) {
      fallbackError.message = `Gemini รุ่นหลัก ${MODEL} ใช้งานไม่ได้ชั่วคราว และรุ่นสำรอง ${FALLBACK_MODEL} ก็ไม่สำเร็จ: ${fallbackError.message}`;
      throw fallbackError;
    }
  }
}
async function scan(file) {
  const mime = validateImage(file);
  const ocrText = await runTyphoon(file.buffer, mime);
  const card = await runGemini(ocrText);
  return { card, ocrText };
}
module.exports = { scan, MAX_BYTES };
