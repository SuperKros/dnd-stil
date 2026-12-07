import { DurableObject } from "cloudflare:workers";
import { roll } from "./dice.js";

const ID_RE = /^[a-z0-9]{6,16}$/;
const ASSET_MAX = 12 * 1024 * 1024;
const CHUNK = 1024 * 1024;
const CHAT_KEEP = 300;

function randId(n = 10) {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => abc[x % abc.length]).join("");
}
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8" } });
const clampNum = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
const str = (v, max) => String(v ?? "").slice(0, max);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname.split("/").filter(Boolean); // api, rooms, id, ...
    if (p[0] !== "api") return env.ASSETS.fetch(req);
    if (p[1] === "rooms" && p.length === 2 && req.method === "POST") {
      const id = randId(10);
      const body = await req.json().catch(() => ({}));
      const stub = env.ROOM.get(env.ROOM.idFromName(id));
      return stub.fetch(new Request("https://room/init", { method: "POST", body: JSON.stringify({ id, title: str(body.title, 80) }) }));
    }
    if (p[1] === "rooms" && ID_RE.test(p[2] || "")) {
      const stub = env.ROOM.get(env.ROOM.idFromName(p[2]));
      const rest = "/" + p.slice(3).join("/");
      return stub.fetch(new Request("https://room" + rest + url.search, req));
    }
    return json({ error: "not found" }, 404);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);
      CREATE TABLE IF NOT EXISTS asset (id TEXT, idx INTEGER, type TEXT, data BLOB, PRIMARY KEY(id, idx));`);
    const row = this.sql.exec("SELECT v FROM kv WHERE k='state'").toArray()[0];
    this.state = row ? JSON.parse(row.v) : null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  save() { this.sql.exec("INSERT OR REPLACE INTO kv (k, v) VALUES ('state', ?)", JSON.stringify(this.state)); }

  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === "/init" && req.method === "POST") {
      const { id, title } = await req.json();
      if (this.state) return json({ error: "exists" }, 409);
      const gmKey = randId(24);
      this.state = {
        id, title: title || "Нова гра", gmKey, created: Date.now(),
        scene: { map: null, w: 0, h: 0, grid: { size: 70, ox: 0, oy: 0, show: true, color: "#000000", alpha: 0.35, snap: true } },
        tokens: {},
        players: {},
      };
      this.save();
      return json({ id, gmKey });
    }
    if (!this.state) return json({ error: "Гру не знайдено" }, 404);

    if (path === "/info") return json({ id: this.state.id, title: this.state.title });

    if (path === "/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return json({ error: "expected websocket" }, 426);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ cid: null });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (path === "/assets" && req.method === "POST") {
      const isGm = req.headers.get("x-gm-key") === this.state.gmKey;
      const cid = str(req.headers.get("x-client-id"), 40);
      if (!isGm && !this.state.players[cid]) return json({ error: "Немає доступу" }, 403);
      const type = req.headers.get("content-type") || "";
      if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return json({ error: "Лише зображення PNG, JPEG, WebP або GIF" }, 415);
      const buf = new Uint8Array(await req.arrayBuffer());
      if (buf.length > ASSET_MAX) return json({ error: "Файл завеликий (макс. 12 МБ)" }, 413);
      const aid = randId(12);
      for (let i = 0, k = 0; i < buf.length; i += CHUNK, k++) {
        this.sql.exec("INSERT INTO asset (id, idx, type, data) VALUES (?, ?, ?, ?)", aid, k, type, buf.slice(i, i + CHUNK));
      }
      return json({ id: aid });
    }
    const am = path.match(/^\/assets\/([a-z0-9]{12})$/);
    if (am && req.method === "GET") {
      const rows = this.sql.exec("SELECT type, data FROM asset WHERE id=? ORDER BY idx", am[1]).toArray();
      if (!rows.length) return new Response("not found", { status: 404 });
      const parts = rows.map((r) => new Uint8Array(r.data));
      const out = new Uint8Array(parts.reduce((s, a) => s + a.length, 0));
      let o = 0; for (const a of parts) { out.set(a, o); o += a.length; }
      return new Response(out, { headers: { "content-type": rows[0].type, "cache-control": "public, max-age=31536000, immutable" } });
    }
    return json({ error: "not found" }, 404);
  }

  // ---------- WebSocket ----------
  sessions() {
    return this.ctx.getWebSockets().map((ws) => ({ ws, a: ws.deserializeAttachment() || {} })).filter((s) => s.a.cid);
  }
  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch {} }
  broadcast(msg, except) {
    const s = JSON.stringify(msg);
    for (const { ws } of this.sessions()) if (ws !== except) { try { ws.send(s); } catch {} }
  }
  publicState() {
    const { gmKey, ...rest } = this.state;
    return rest;
  }
  online() {
    const m = {};
    for (const { a } of this.sessions()) m[a.cid] = { name: a.name, gm: a.gm, color: a.color };
    return m;
  }
  chatHistory(gm, cid) {
    return this.sql.exec("SELECT id, v FROM chat ORDER BY id DESC LIMIT 150").toArray().reverse()
      .map((r) => JSON.parse(r.v)).filter((m) => !m.toGm || gm || m.cid === cid);
  }
  postChat(msg) {
    msg.ts = Date.now();
    const r = this.sql.exec("INSERT INTO chat (v) VALUES (?) RETURNING id", JSON.stringify(msg)).one();
    msg.id = r.id;
    this.sql.exec("UPDATE chat SET v=? WHERE id=?", JSON.stringify(msg), r.id);
    this.sql.exec("DELETE FROM chat WHERE id <= ?", r.id - CHAT_KEEP);
    for (const { ws, a } of this.sessions()) {
      if (!msg.toGm || a.gm || a.cid === msg.cid) this.send(ws, { t: "chat", msg });
    }
  }
  canEditToken(a, tok) {
    return a.gm || (tok && (tok.owner === a.cid || tok.owner === "*"));
  }
  cleanToken(t, old = {}) {
    return {
      id: old.id || t.id,
      name: str(t.name ?? old.name, 40),
      x: clampNum(t.x ?? old.x, -100000, 100000, 0),
      y: clampNum(t.y ?? old.y, -100000, 100000, 0),
      size: clampNum(t.size ?? old.size, 0.25, 10, 1),
      color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : old.color || "#c0392b",
      img: t.img === null ? null : /^[a-z0-9]{12}$/.test(t.img || "") ? t.img : old.img || null,
      owner: t.owner !== undefined ? str(t.owner, 40) : old.owner,
      hidden: t.hidden !== undefined ? !!t.hidden : !!old.hidden,
      hp: t.hp !== undefined ? str(t.hp, 16) : old.hp || "",
    };
  }

  async webSocketMessage(ws, raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const a = ws.deserializeAttachment() || {};
    if (m.t === "hello") {
      const cid = str(m.cid, 40);
      if (!cid) return;
      const gm = !!m.gmKey && m.gmKey === this.state.gmKey;
      const name = str(m.name, 30).trim() || "Гравець";
      const color = /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : "#2e86de";
      ws.serializeAttachment({ cid, name, gm, color });
      this.state.players[cid] = { name, color, seen: Date.now() };
      this.save();
      this.send(ws, { t: "welcome", you: { cid, gm }, state: this.filtered(gm, cid), chat: this.chatHistory(gm, cid), online: this.online() });
      this.broadcast({ t: "online", online: this.online() }, ws);
      return;
    }
    if (!a.cid) return;
    const tokens = this.state.tokens;
    switch (m.t) {
      case "move": { // жива позиція під час перетягування (без збереження)
        const tok = tokens[m.id];
        if (!tok || !this.canEditToken(a, tok)) return;
        const x = clampNum(m.x, -100000, 100000, tok.x), y = clampNum(m.y, -100000, 100000, tok.y);
        this.broadcastToken({ t: "move", id: m.id, x, y }, tok, ws);
        if (m.final) { tok.x = x; tok.y = y; this.save(); }
        return;
      }
      case "token": {
        const old = tokens[m.tok?.id];
        if (old && !this.canEditToken(a, old)) return;
        if (!old) {
          if (Object.keys(tokens).length >= 300) return;
          const id = randId(8);
          const t = this.cleanToken({ ...m.tok, id }, { owner: a.gm ? "" : a.cid });
          if (!a.gm) { t.owner = a.cid; t.hidden = false; }
          tokens[id] = t;
          this.save();
          this.broadcastTokenFull(t, null);
          return;
        }
        const t = this.cleanToken(m.tok, old);
        if (!a.gm) { t.owner = old.owner; t.hidden = old.hidden; }
        tokens[old.id] = t;
        this.save();
        this.broadcastTokenFull(t, old);
        return;
      }
      case "delToken": {
        const tok = tokens[m.id];
        if (!tok || !this.canEditToken(a, tok)) return;
        delete tokens[m.id];
        this.save();
        this.broadcast({ t: "delToken", id: m.id });
        return;
      }
      case "scene": {
        if (!a.gm) return;
        const s = this.state.scene, n = m.scene || {};
        if (n.map !== undefined) s.map = /^[a-z0-9]{12}$/.test(n.map || "") ? n.map : null;
        if (n.w !== undefined) s.w = clampNum(n.w, 0, 20000, 0);
        if (n.h !== undefined) s.h = clampNum(n.h, 0, 20000, 0);
        if (n.grid) {
          const g = n.grid;
          s.grid = {
            size: clampNum(g.size, 10, 500, s.grid.size), ox: clampNum(g.ox, -500, 500, s.grid.ox), oy: clampNum(g.oy, -500, 500, s.grid.oy),
            show: g.show !== undefined ? !!g.show : s.grid.show, snap: g.snap !== undefined ? !!g.snap : s.grid.snap,
            color: /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : s.grid.color, alpha: clampNum(g.alpha, 0, 1, s.grid.alpha),
          };
        }
        if (n.title !== undefined) this.state.title = str(n.title, 80) || this.state.title;
        this.save();
        this.broadcast({ t: "scene", scene: s, title: this.state.title });
        return;
      }
      case "roll": {
        try {
          const r = roll(str(m.expr, 80));
          this.postChat({ kind: "roll", cid: a.cid, name: a.name, color: a.color, label: str(m.label, 40), roll: r, toGm: !!m.toGm });
        } catch (e) {
          this.send(ws, { t: "error", text: e.message });
        }
        return;
      }
      case "chat": {
        const text = str(m.text, 1000).trim();
        if (!text) return;
        this.postChat({ kind: "text", cid: a.cid, name: a.name, color: a.color, text, toGm: !!m.toGm });
        return;
      }
      case "ping": {
        this.broadcast({ t: "ping", x: clampNum(m.x, -100000, 100000, 0), y: clampNum(m.y, -100000, 100000, 0), color: a.color, name: a.name });
        return;
      }
      case "clearChat": {
        if (!a.gm) return;
        this.sql.exec("DELETE FROM chat");
        this.broadcast({ t: "chatCleared" });
        return;
      }
    }
  }

  filtered(gm, cid) {
    const s = this.publicState();
    if (gm) return s;
    const tokens = {};
    for (const [k, t] of Object.entries(s.tokens)) if (!t.hidden || t.owner === cid) tokens[k] = t;
    return { ...s, tokens };
  }
  broadcastToken(msg, tok, except) {
    const s = JSON.stringify(msg);
    for (const { ws, a } of this.sessions()) {
      if (ws === except) continue;
      if (tok.hidden && !a.gm && tok.owner !== a.cid) continue;
      try { ws.send(s); } catch {}
    }
  }
  broadcastTokenFull(t, old) {
    for (const { ws, a } of this.sessions()) {
      const sees = !t.hidden || a.gm || t.owner === a.cid;
      if (sees) this.send(ws, { t: "token", tok: t });
      else if (old) this.send(ws, { t: "delToken", id: t.id });
    }
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch {}
    this.broadcast({ t: "online", online: this.online() }, ws);
  }
  async webSocketError(ws) { this.webSocketClose(ws); }
}
