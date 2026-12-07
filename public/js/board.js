// Ігрове поле: карта, сітка, токени, панорамування/масштаб (миша, тач, пінч)
import { initials } from "./util.js";

const MIN_S = 0.1, MAX_S = 6;

export class Board {
  constructor(canvas, app) {
    this.c = canvas; this.ctx = canvas.getContext("2d"); this.app = app;
    this.view = { x: 0, y: 0, s: 1 };
    this.imgs = new Map(); this.pings = []; this.sel = null;
    this.ptrs = new Map(); this.mode = null; this.dirty = true; this.fitted = false;
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas.parentElement);
    this.bind();
    const loop = (t) => { if (this.dirty || this.pings.length) this.draw(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  get scene() { return this.app.state.scene; }
  get grid() { return this.scene.grid; }
  bounds() {
    const s = this.scene, g = this.grid.size;
    return s.map && s.w ? { w: s.w, h: s.h } : { w: 20 * g, h: 14 * g };
  }
  resize() {
    const r = this.c.parentElement.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.W = r.width; this.H = r.height; this.dpr = dpr;
    this.c.width = Math.round(r.width * dpr); this.c.height = Math.round(r.height * dpr);
    if (!this.fitted && this.app.state) this.fit();
    this.dirty = true;
  }
  fit() {
    if (!this.W) return;
    const b = this.bounds(), pad = 24;
    const s = Math.min((this.W - pad * 2) / b.w, (this.H - pad * 2) / b.h);
    this.view.s = Math.max(MIN_S, Math.min(MAX_S, s));
    this.view.x = (this.W - b.w * this.view.s) / 2; this.view.y = (this.H - b.h * this.view.s) / 2;
    this.fitted = true; this.dirty = true;
  }
  zoomAt(k, sx = this.W / 2, sy = this.H / 2) {
    const v = this.view, ns = Math.max(MIN_S, Math.min(MAX_S, v.s * k));
    v.x = sx - ((sx - v.x) * ns) / v.s; v.y = sy - ((sy - v.y) * ns) / v.s; v.s = ns; this.dirty = true;
  }
  toWorld(sx, sy) { return { x: (sx - this.view.x) / this.view.s, y: (sy - this.view.y) / this.view.s }; }
  centerWorld() { return this.toWorld(this.W / 2, this.H / 2); }
  img(id) {
    if (!id) return null;
    let im = this.imgs.get(id);
    if (!im) {
      im = new Image(); im.decoding = "async";
      im.onload = () => { this.dirty = true; this.app.onImageLoaded?.(id, im); };
      im.src = `/api/rooms/${this.app.roomId}/assets/${id}`;
      this.imgs.set(id, im);
    }
    return im.complete && im.naturalWidth ? im : null;
  }
  tokSize(t) { return t.size * this.grid.size; }
  hit(wx, wy) {
    const list = Object.values(this.app.state.tokens);
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i], p = this.pos(t), d = this.tokSize(t);
      const cx = p.x + d / 2, cy = p.y + d / 2;
      if ((wx - cx) ** 2 + (wy - cy) ** 2 <= (d / 2 + 4 / this.view.s) ** 2) return t;
    }
    return null;
  }
  pos(t) { return this.drag && this.drag.id === t.id ? this.drag.p : t; }
  snap(t, x, y) {
    const g = this.grid; if (!g.snap) return { x, y };
    const step = t.size < 1 ? g.size / 2 : g.size;
    return { x: g.ox + Math.round((x - g.ox) / step) * step, y: g.oy + Math.round((y - g.oy) / step) * step };
  }
  select(id) { this.sel = id; this.dirty = true; this.app.onSelect(id); }
  ping(x, y, color) { this.pings.push({ x, y, color, t0: performance.now() }); }

  // ---------- Введення ----------
  bind() {
    const c = this.c;
    const local = (e) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      const p = local(e); this.ptrs.set(e.pointerId, p);
      if (this.ptrs.size === 1) {
        this.start = { ...p, moved: false };
        const w = this.toWorld(p.x, p.y), t = this.hit(w.x, w.y);
        if (t && this.app.canEdit(t)) {
          this.mode = "drag";
          this.drag = { id: t.id, dx: w.x - t.x, dy: w.y - t.y, p: { x: t.x, y: t.y }, lastSend: 0 };
        } else { this.mode = "pan"; this.tapTok = t; }
        clearTimeout(this.lp);
        this.lp = setTimeout(() => {
          if (this.ptrs.size === 1 && !this.start.moved) { const w2 = this.toWorld(p.x, p.y); this.app.onPing(w2.x, w2.y); this.endDrag(false); this.mode = null; }
        }, 600);
      } else if (this.ptrs.size === 2) {
        clearTimeout(this.lp); this.endDrag(true); this.mode = "pinch";
        const [a, b] = [...this.ptrs.values()];
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, v: { ...this.view } };
      }
    });
    c.addEventListener("pointermove", (e) => {
      if (!this.ptrs.has(e.pointerId)) return;
      const prev = this.ptrs.get(e.pointerId), p = local(e); this.ptrs.set(e.pointerId, p);
      if (this.start && !this.start.moved && Math.hypot(p.x - this.start.x, p.y - this.start.y) > 6) { this.start.moved = true; clearTimeout(this.lp); }
      if (this.mode === "pinch" && this.ptrs.size >= 2) {
        const [a, b] = [...this.ptrs.values()], P = this.pinch;
        const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        const ns = Math.max(MIN_S, Math.min(MAX_S, P.v.s * (d / P.d)));
        const wx = (P.cx - P.v.x) / P.v.s, wy = (P.cy - P.v.y) / P.v.s;
        this.view = { s: ns, x: cx - wx * ns, y: cy - wy * ns }; this.dirty = true;
      } else if (this.mode === "drag" && this.start.moved) {
        const w = this.toWorld(p.x, p.y); this.drag.p = { x: w.x - this.drag.dx, y: w.y - this.drag.dy };
        c.classList.add("dragging"); this.dirty = true;
        const now = performance.now();
        if (now - this.drag.lastSend > 60) { this.drag.lastSend = now; this.app.onMove(this.drag.id, this.drag.p.x, this.drag.p.y, false); }
      } else if (this.mode === "pan") {
        this.view.x += p.x - prev.x; this.view.y += p.y - prev.y; this.dirty = true;
        if (this.start.moved) c.classList.add("dragging");
      }
    });
    const up = (e) => {
      if (!this.ptrs.has(e.pointerId)) return;
      this.ptrs.delete(e.pointerId); clearTimeout(this.lp); c.classList.remove("dragging");
      if (this.mode === "pinch") {
        if (this.ptrs.size === 1) { const [p] = this.ptrs.values(); this.mode = "pan"; this.start = { ...p, moved: true }; }
        else if (!this.ptrs.size) this.mode = null;
        return;
      }
      if (this.ptrs.size) return;
      if (this.mode === "drag") {
        if (this.start.moved) this.endDrag(true);
        else { const id = this.drag.id; this.drag = null; this.select(id); }
      } else if (this.mode === "pan" && !this.start.moved) {
        this.select(this.tapTok ? this.tapTok.id : null);
      }
      this.mode = null;
    };
    c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up);
    c.addEventListener("dblclick", (e) => {
      const p = local(e), w = this.toWorld(p.x, p.y), t = this.hit(w.x, w.y);
      if (t && this.app.canEdit(t)) this.app.onOpen(t.id);
    });
    c.addEventListener("wheel", (e) => {
      e.preventDefault(); const p = local(e);
      this.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
    }, { passive: false });
  }
  endDrag(commit) {
    const d = this.drag; if (!d) return; this.drag = null;
    if (!commit) { this.dirty = true; return; }
    const t = this.app.state.tokens[d.id]; if (!t) return;
    const s = this.snap(t, d.p.x, d.p.y);
    t.x = s.x; t.y = s.y; this.dirty = true;
    this.app.onMove(d.id, s.x, s.y, true);
  }

  // ---------- Малювання ----------
  draw(now = performance.now()) {
    this.dirty = false;
    const { ctx, view: v, dpr } = this, st = this.app.state;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, this.c.width, this.c.height);
    if (!st) return;
    ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * v.x, dpr * v.y);
    const b = this.bounds(), g = this.grid;
    // фон / карта
    ctx.shadowColor = "#000"; ctx.shadowBlur = 30; ctx.fillStyle = "#3b342b"; ctx.fillRect(0, 0, b.w, b.h); ctx.shadowBlur = 0;
    const map = this.img(this.scene.map);
    if (map) ctx.drawImage(map, 0, 0, b.w, b.h);
    else { ctx.fillStyle = "#d9c9a6"; ctx.fillRect(0, 0, b.w, b.h); }
    // сітка
    if (g.show && g.alpha > 0) {
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, b.w, b.h); ctx.clip();
      ctx.globalAlpha = g.alpha; ctx.strokeStyle = g.color; ctx.lineWidth = Math.max(1 / v.s, 1);
      ctx.beginPath();
      const x0 = g.ox - Math.ceil(g.ox / g.size) * g.size, y0 = g.oy - Math.ceil(g.oy / g.size) * g.size;
      for (let x = x0; x <= b.w; x += g.size) { ctx.moveTo(x, 0); ctx.lineTo(x, b.h); }
      for (let y = y0; y <= b.h; y += g.size) { ctx.moveTo(0, y); ctx.lineTo(b.w, y); }
      ctx.stroke(); ctx.restore();
    }
    // токени
    for (const t of Object.values(st.tokens)) this.drawToken(t);
    // пінги
    this.pings = this.pings.filter((p) => now - p.t0 < 1800);
    for (const p of this.pings) {
      const k = (now - p.t0) / 1800;
      ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = p.color; ctx.lineWidth = 4 / v.s;
      for (const off of [0, 0.3]) {
        const kk = Math.max(0, k - off); ctx.beginPath(); ctx.arc(p.x, p.y, (10 + kk * 80) / v.s, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  }
  drawToken(t) {
    const { ctx, view: v } = this, p = this.pos(t), d = this.tokSize(t), r = d / 2, cx = p.x + r, cy = p.y + r;
    const mine = this.app.isMine(t);
    ctx.save();
    if (t.hidden) ctx.globalAlpha = 0.5;
    ctx.shadowColor = "#000a"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.94, 0, Math.PI * 2); ctx.fillStyle = t.color; ctx.fill();
    ctx.shadowColor = "transparent";
    const im = this.img(t.img);
    if (im) {
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r * 0.86, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(im, cx - r * 0.86, cy - r * 0.86, r * 1.72, r * 1.72); ctx.restore();
    } else {
      ctx.fillStyle = "#fff"; ctx.font = `700 ${r * 0.8}px "Alegreya Sans", sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(initials(t.name), cx, cy + r * 0.04);
    }
    ctx.lineWidth = Math.max(2 / v.s, d * 0.05);
    ctx.strokeStyle = this.sel === t.id ? "#ffd166" : "#f6eedb";
    if (t.hidden) ctx.setLineDash([6 / v.s, 4 / v.s]);
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.92, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    if (this.sel === t.id) { ctx.lineWidth = 3 / v.s; ctx.strokeStyle = "#ffd16699"; ctx.beginPath(); ctx.arc(cx, cy, r + 6 / v.s, 0, Math.PI * 2); ctx.stroke(); }
    // підпис
    const fs = Math.max(11 / v.s, Math.min(18 / v.s, d * 0.22));
    ctx.font = `700 ${fs}px "Alegreya Sans", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "top";
    const label = t.name + (t.hp ? `  ❤ ${t.hp}` : "");
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = "#1b1916d9"; ctx.fillRect(cx - tw / 2 - 4 / v.s, p.y + d + 2 / v.s, tw + 8 / v.s, fs * 1.25);
    ctx.fillStyle = mine ? "#ffe9a8" : "#f6eedb"; ctx.fillText(label, cx, p.y + d + 3 / v.s);
    ctx.restore();
  }
}
