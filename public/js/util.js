export const $ = (id) => document.getElementById(id);
export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
export function uid(n = 16) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return Array.from(a, (x) => (x % 36).toString(36)).join("");
}
export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
let toastT;
export function toast(text, ms = 2600) {
  const t = $("toast"); t.textContent = text; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms);
}
export function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}
// Зменшити картинку до maxSide і перекодувати (WebP, якщо браузер уміє, інакше JPEG/PNG)
export async function shrinkImage(file, maxSide, square = false) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("Не вдалося прочитати зображення");
  let sw = bmp.width, sh = bmp.height, sx = 0, sy = 0;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; }
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.round(sw * k), h = Math.round(sh * k);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
  const blob = (t, q) => new Promise((r) => c.toBlob(r, t, q));
  let b = await blob("image/webp", 0.85);
  if (!b || b.type !== "image/webp") b = square ? await blob("image/png") : await blob("image/jpeg", 0.86);
  return { blob: b, w, h };
}
