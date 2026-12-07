import { el } from "./util.js";

const fmtTime = (ts) => new Date(ts).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });

export function renderMsg(m, myCid) {
  const li = el("li", m.kind === "roll" ? "roll" : "");
  const head = el("div");
  const who = el("span", "who", m.name); who.style.color = shade(m.color);
  head.append(el("span", "tm", fmtTime(m.ts)), who);
  if (m.toGm) head.append(el("span", "secret", "таємно для ГМ"));
  li.append(head);
  if (m.kind === "text") { li.append(el("div", "", m.text)); return li; }

  const r = m.roll;
  if (m.label) head.append(el("span", "lbl", m.label));
  const tot = el("div", "tot", String(r.total));
  // натуральні 20 / 1 на d20
  const d20 = r.parts.find((p) => p.sides === 20);
  if (d20) {
    const kept = d20.rolls.filter((_, i) => d20.keep[i]);
    if (kept.length === 1 && kept[0] === 20) { tot.classList.add("crit"); tot.title = "Натуральна 20!"; }
    if (kept.length === 1 && kept[0] === 1) { tot.classList.add("fumble"); tot.title = "Натуральна 1"; }
  }
  li.append(tot, el("div", "expr", r.expr));
  const br = el("div", "br");
  r.parts.forEach((p, i) => {
    if (i > 0 || p.sign < 0) br.append(p.sign < 0 ? " − " : " + ");
    if (p.flat !== undefined) { br.append(String(p.flat)); return; }
    br.append("[");
    p.rolls.forEach((v, j) => {
      if (j) br.append(", ");
      br.append(p.keep[j] ? String(v) : el("s", "", String(v)));
    });
    br.append("]");
  });
  li.append(br);
  return li;
}

// темніший варіант кольору гравця, щоб читався на пергаменті
function shade(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || "")) return "#2a2118";
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(v * 0.72);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
