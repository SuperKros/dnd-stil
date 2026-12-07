// Парсер і кидок кубиків: 2d6+3, d20, 4d6kh3, 2d20kl1, d%, 1d8+1d6-2
const MAX_DICE = 100;
const MAX_SIDES = 1000;

function rnd(sides) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / sides) * sides;
  let v;
  do { crypto.getRandomValues(buf); v = buf[0]; } while (v >= limit);
  return (v % sides) + 1;
}

export function roll(exprRaw, rng = rnd) {
  const expr = String(exprRaw || "").toLowerCase().replace(/\s+/g, "").replace(/к/g, "d").replace(/д/g, "d");
  if (!expr || expr.length > 80) throw new Error("Порожній або задовгий вираз");
  const termRe = /([+-]?)(?:(\d*)d(\d+|%)(?:(kh|kl|k)(\d+))?|(\d+))/y;
  const parts = [];
  let total = 0, pos = 0, dice = 0;
  while (pos < expr.length) {
    termRe.lastIndex = pos;
    const m = termRe.exec(expr);
    if (!m || m[0] === "" || (pos > 0 && !m[1])) throw new Error("Не розумію вираз «" + exprRaw + "»");
    pos = termRe.lastIndex;
    const sign = m[1] === "-" ? -1 : 1;
    if (m[6] !== undefined) {
      const n = parseInt(m[6], 10);
      total += sign * n;
      parts.push({ sign, flat: n });
      continue;
    }
    const count = m[2] ? parseInt(m[2], 10) : 1;
    const sides = m[3] === "%" ? 100 : parseInt(m[3], 10);
    if (count < 1 || count > MAX_DICE || sides < 2 || sides > MAX_SIDES) throw new Error("Забагато кубиків або граней");
    dice += count;
    if (dice > MAX_DICE) throw new Error("Забагато кубиків");
    const rolls = Array.from({ length: count }, () => rng(sides));
    let keep = rolls.map(() => true);
    if (m[4]) {
      const k = Math.max(0, Math.min(count, parseInt(m[5], 10)));
      const order = rolls.map((v, i) => [v, i]).sort((a, b) => (m[4] === "kl" ? a[0] - b[0] : b[0] - a[0]));
      keep = rolls.map(() => false);
      order.slice(0, k).forEach(([, i]) => (keep[i] = true));
    }
    const sum = rolls.reduce((s, v, i) => s + (keep[i] ? v : 0), 0);
    total += sign * sum;
    parts.push({ sign, count, sides, rolls, keep, mod: m[4] ? m[4] + m[5] : "" });
  }
  if (!parts.length) throw new Error("Порожній вираз");
  return { expr: exprRaw.trim(), total, parts };
}
