import { $, store, uid, el, toast, initials, shrinkImage } from "./util.js";
import { Net } from "./net.js";
import { Board } from "./board.js";
import { renderMsg } from "./chat.js";

const cid = store.get("cid") || uid(); store.set("cid", cid);
const path = location.pathname.split("/").filter(Boolean);

if (path[0] === "r" && /^[a-z0-9]{6,16}$/.test(path[1] || "")) startRoom(path[1]);
else startHome();

// ================= Головна =================
function startHome() {
  document.title = "Ігровий стіл";
  $("home").hidden = false;
  $("cName").value = store.get("name", "");
  const mine = store.get("rooms", []);
  if (mine.length) {
    $("mine").hidden = false;
    for (const r of mine.slice().reverse()) {
      const li = el("li"), a = el("a"); a.href = "/r/" + r.id;
      a.append(el("b", "", r.title), el("small", "", r.gm ? "Ви ГМ" : "Ви гравець"));
      li.append(a); $("mineList").append(li);
    }
  }
  $("createForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true; $("cErr").hidden = true;
    try {
      const title = $("cTitle").value.trim(), name = $("cName").value.trim();
      const r = await fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title }) });
      if (!r.ok) throw new Error("Сервер не відповів (" + r.status + ")");
      const { id, gmKey } = await r.json();
      store.set("gm:" + id, gmKey); store.set("name", name);
      rememberRoom(id, title, true);
      location.href = "/r/" + id;
    } catch (err) { $("cErr").textContent = err.message; $("cErr").hidden = false; btn.disabled = false; }
  });
}
function rememberRoom(id, title, gm) {
  const list = store.get("rooms", []).filter((r) => r.id !== id);
  list.push({ id, title, gm }); store.set("rooms", list.slice(-30));
}

// ================= Стіл =================
async function startRoom(roomId) {
  // ключ ГМ із посилання #gm=...
  const hm = location.hash.match(/^#gm=([a-z0-9]{24})$/);
  if (hm) { store.set("gm:" + roomId, hm[1]); history.replaceState(null, "", location.pathname); }
  const gmKey = store.get("gm:" + roomId);

  const info = await fetch(`/api/rooms/${roomId}/info`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!info) {
    $("home").hidden = false; startHome();
    toast("Такої гри не знайдено. Перевірте посилання.", 5000);
    return;
  }
  document.title = info.title + " · Ігровий стіл";
  $("room").hidden = false; $("rTitle").textContent = info.title;

  let name = store.get("name", ""), color = store.get("color", randomColor());
  if (!name) {
    $("joinTitle").textContent = info.title; $("jColor").value = color;
    await new Promise((res) => {
      $("dJoin").showModal(); $("jName").focus();
      $("dJoin").addEventListener("cancel", (e) => e.preventDefault());
      $("joinForm").addEventListener("submit", () => {
        name = $("jName").value.trim() || "Гравець"; color = $("jColor").value;
        store.set("name", name); store.set("color", color); res();
      });
    });
  }
  store.set("color", color);

  const app = {
    roomId, state: null, me: { cid, gm: false }, online: {}, unread: 0,
    canEdit: (t) => app.me.gm || t.owner === cid || t.owner === "*",
    isMine: (t) => t.owner === cid,
    onMove: (id, x, y, final) => net.send({ t: "move", id, x, y, final }, final),
    onSelect: (id) => showTokBar(id),
    onOpen: (id) => openToken(id),
    onPing: (x, y) => net.send({ t: "ping", x, y }, false),
  };
  const board = new Board($("board"), app);
  if (new URLSearchParams(location.search).has("debug")) window.__board = board;

  const net = new Net(roomId, () => ({ cid, name, color, gmKey }), onMsg, (s) => {
    $("conn").className = "conn " + (s === "ok" ? "ok" : s === "bad" ? "bad" : "");
    $("conn").title = s === "ok" ? "З'єднано" : "Перепідключення…";
  });

  function onMsg(m) {
    switch (m.t) {
      case "welcome": {
        const first = !app.state;
        app.me = m.you; app.state = m.state; app.online = m.online;
        $("room").classList.toggle("is-gm", m.you.gm);
        $("rRole").textContent = m.you.gm ? "Ви ГМ" : "Гравець: " + name;
        setTitle(m.state.title);
        rememberRoom(roomId, m.state.title, m.you.gm);
        $("log").replaceChildren(); m.chat.forEach((c) => addMsg(c, false));
        if (first) board.fit();
        renderOnline(); updateEmpty(); board.dirty = true;
        if (first && !m.you.gm && !Object.values(m.state.tokens).some((t) => t.owner === cid))
          sys("Натисніть «+ Токен», щоб додати свого персонажа на карту.");
        break;
      }
      case "online": app.online = m.online; renderOnline(); break;
      case "scene": app.state.scene = m.scene; setTitle(m.title); board.dirty = true; updateEmpty(); fillScene(); break;
      case "token": app.state.tokens[m.tok.id] = m.tok; board.dirty = true; if (board.sel === m.tok.id) showTokBar(m.tok.id); break;
      case "move": { const t = app.state?.tokens[m.id]; if (t && board.drag?.id !== m.id) { t.x = m.x; t.y = m.y; board.dirty = true; } break; }
      case "delToken": delete app.state.tokens[m.id]; if (board.sel === m.id) board.select(null); board.dirty = true; break;
      case "chat": addMsg(m.msg, true); break;
      case "chatCleared": $("log").replaceChildren(); sys("ГМ очистив чат"); break;
      case "ping": board.ping(m.x, m.y, m.color); break;
      case "error": toast(m.text); break;
    }
  }
  function setTitle(t) { $("rTitle").textContent = t; document.title = t + " · Ігровий стіл"; }
  function renderOnline() {
    const box = $("online"); box.replaceChildren();
    for (const [id, p] of Object.entries(app.online)) {
      const s = el("span", p.gm ? "gm" : "", initials(p.name));
      s.style.background = p.color; s.title = p.name + (p.gm ? " (ГМ)" : "") + (id === cid ? " — ви" : "");
      box.append(s);
    }
  }
  function updateEmpty() {
    const e = $("empty"), s = app.state.scene;
    if (s.map) { e.hidden = true; return; }
    e.hidden = false;
    e.textContent = app.me.gm
      ? "Карти ще немає. Натисніть «Сцена», щоб завантажити зображення карти й налаштувати сітку."
      : "ГМ ще не завантажив карту. Можна вже кидати кубики в чаті.";
  }
  function sys(text) { const li = el("li", "sys", text); $("log").append(li); scrollLog(); }
  function scrollLog() { const l = $("log"); l.scrollTop = l.scrollHeight; }
  function addMsg(msg, live) {
    $("log").append(renderMsg(msg, cid)); scrollLog();
    if (live && !$("side").classList.contains("open") && matchMedia("(max-width:820px)").matches) {
      app.unread++; $("unread").textContent = app.unread; $("unread").hidden = false;
    }
  }

  // ----- Панель токена -----
  function showTokBar(id) {
    const t = id && app.state.tokens[id];
    if (!t) { $("tokBar").hidden = true; return; }
    $("tbName").textContent = t.name + (t.hp ? " ❤ " + t.hp : "");
    const can = app.canEdit(t);
    $("tbEdit").hidden = !can; $("tbDel").hidden = !can; $("tokBar").hidden = false;
  }
  $("tbClose").onclick = () => board.select(null);
  $("tbEdit").onclick = () => board.sel && openToken(board.sel);
  $("tbDel").onclick = () => {
    const t = app.state.tokens[board.sel]; if (!t) return;
    if ($("tbDel").dataset.confirm !== t.id) { $("tbDel").dataset.confirm = t.id; $("tbDel").textContent = "Точно?"; setTimeout(() => { $("tbDel").textContent = "Видалити"; delete $("tbDel").dataset.confirm; }, 2500); return; }
    net.send({ t: "delToken", id: t.id }); board.select(null);
  };
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input,textarea,select,dialog")) return;
    if ((e.key === "Delete" || e.key === "Backspace") && board.sel) { const t = app.state.tokens[board.sel]; if (t && app.canEdit(t)) { net.send({ t: "delToken", id: t.id }); board.select(null); } }
    if (e.key === "Escape") board.select(null);
  });

  // ----- Діалог токена -----
  let tokImg = null, editId = null;
  function openToken(id) {
    editId = id || null;
    const t = id ? app.state.tokens[id] : { name: app.me.gm ? "" : name, color: app.me.gm ? "#b3322a" : color, size: 1, hp: "", img: null, owner: app.me.gm ? "" : cid, hidden: false };
    $("tkHead").textContent = id ? "Токен" : "Новий токен";
    $("tkName").value = t.name; $("tkColor").value = t.color; $("tkSize").value = String(t.size);
    if (![...$("tkSize").options].some((o) => o.value === String(t.size))) $("tkSize").value = "1";
    $("tkHp").value = t.hp || ""; tokImg = t.img || null; previewTok();
    const sel = $("tkOwner"); sel.replaceChildren();
    const opts = [["", "Лише ГМ"], ["*", "Усі гравці"]];
    for (const [pid, p] of Object.entries(app.state.players || {})) opts.push([pid, p.name]);
    for (const [pid, p] of Object.entries(app.online)) if (!opts.some((o) => o[0] === pid)) opts.push([pid, p.name]);
    for (const [v, l] of opts) { const o = el("option", "", l); o.value = v; sel.append(o); }
    sel.value = t.owner || ""; $("tkHidden").checked = !!t.hidden; $("tkErr").hidden = true;
    $("dTok").showModal();
  }
  function previewTok() { const p = $("tkPrev"); p.hidden = !tokImg; if (tokImg) p.src = `/api/rooms/${roomId}/assets/${tokImg}`; }
  $("bToken").onclick = () => openToken(null);
  $("tkImgDel").onclick = () => { tokImg = null; previewTok(); };
  $("tkImg").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { $("tkSave").disabled = true; tokImg = await upload(f, 320, true); previewTok(); }
    catch (err) { $("tkErr").textContent = err.message; $("tkErr").hidden = false; }
    finally { $("tkSave").disabled = false; }
  };
  $("dTok").addEventListener("close", () => {
    if ($("dTok").returnValue !== "save") return;
    const tok = { name: $("tkName").value.trim() || "Токен", color: $("tkColor").value, size: +$("tkSize").value, hp: $("tkHp").value.trim(), img: tokImg };
    if (app.me.gm) { tok.owner = $("tkOwner").value; tok.hidden = $("tkHidden").checked; }
    if (editId) { tok.id = editId; }
    else {
      const c = board.centerWorld(), d = tok.size * app.state.scene.grid.size;
      const s = freeSpot(tok, c.x - d / 2, c.y - d / 2, d); tok.x = s.x; tok.y = s.y;
    }
    net.send({ t: "token", tok });
  });

  // знайти вільну клітинку поруч (по спіралі), щоб нові токени не лягали один на одного
  function freeSpot(tok, x, y, d) {
    const g = app.state.scene.grid.size, list = Object.values(app.state.tokens);
    const busy = (px, py) => list.some((t) => Math.abs(t.x - px) < d * 0.6 && Math.abs(t.y - py) < d * 0.6);
    for (let r = 0; r < 8; r++)
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const p = board.snap(tok, x + dx * g, y + dy * g);
          if (!busy(p.x, p.y)) return p;
        }
    return board.snap(tok, x, y);
  }

  // ----- Завантаження зображень -----
  async function upload(file, maxSide, square) {
    if (!file.type.startsWith("image/")) throw new Error("Це не зображення");
    toast("Завантаження…", 20000);
    const { blob, w, h } = await shrinkImage(file, maxSide, square);
    const r = await fetch(`/api/rooms/${roomId}/assets`, { method: "POST", headers: { "content-type": blob.type, "x-client-id": cid, ...(gmKey ? { "x-gm-key": gmKey } : {}) }, body: blob });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Помилка завантаження");
    toast("Завантажено");
    upload.last = { w, h };
    return j.id;
  }

  // ----- Діалог сцени (ГМ) -----
  function fillScene() {
    if (!app.state || !$("dScene").open) return;
    const s = app.state.scene, g = s.grid;
    $("sTitle").value = app.state.title; $("sSize").value = g.size; $("oSize").textContent = g.size;
    $("sOx").value = g.ox; $("sOy").value = g.oy; $("sColor").value = g.color; $("sAlpha").value = g.alpha;
    $("sShow").checked = g.show; $("sSnap").checked = g.snap;
    $("sMapInfo").textContent = s.map ? `Карта ${s.w}×${s.h} пікс. Сітка: ${Math.round(s.w / g.size)}×${Math.round(s.h / g.size)} клітинок.` : "Карту не завантажено.";
  }
  $("bScene").onclick = () => { $("dScene").showModal(); fillScene(); };
  const sendGrid = () => {
    const grid = { size: +$("sSize").value, ox: +$("sOx").value, oy: +$("sOy").value, color: $("sColor").value, alpha: +$("sAlpha").value, show: $("sShow").checked, snap: $("sSnap").checked };
    Object.assign(app.state.scene.grid, grid); $("oSize").textContent = grid.size; board.dirty = true;
    clearTimeout(sendGrid.t); sendGrid.t = setTimeout(() => net.send({ t: "scene", scene: { grid } }), 150);
  };
  for (const id of ["sSize", "sOx", "sOy", "sColor", "sAlpha", "sShow", "sSnap"]) $(id).addEventListener("input", sendGrid);
  $("sTitle").addEventListener("change", () => net.send({ t: "scene", scene: { title: $("sTitle").value.trim() } }));
  $("sMap").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      const id = await upload(f, 4096, false);
      const { w, h } = upload.last;
      net.send({ t: "scene", scene: { map: id, w, h } });
      app.state.scene = { ...app.state.scene, map: id, w, h }; board.fit(); updateEmpty(); fillScene();
    } catch (err) { toast(err.message, 5000); }
  };
  $("sMapDel").onclick = () => net.send({ t: "scene", scene: { map: null, w: 0, h: 0 } });
  $("sClear").onclick = () => { if ($("sClear").textContent !== "Точно?") { $("sClear").textContent = "Точно?"; setTimeout(() => ($("sClear").textContent = "Очистити чат"), 2500); return; } net.send({ t: "clearChat" }); $("sClear").textContent = "Очистити чат"; };

  // ----- Запрошення -----
  $("bInvite").onclick = () => {
    $("invLink").value = `${location.origin}/r/${roomId}`;
    $("gmLink").value = gmKey ? `${location.origin}/r/${roomId}#gm=${gmKey}` : "";
    $("dInvite").showModal();
  };
  document.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => {
    const inp = $(b.dataset.copy); inp.select();
    try { await navigator.clipboard.writeText(inp.value); toast("Скопійовано"); } catch { document.execCommand?.("copy"); toast("Скопійовано"); }
  }));

  // ----- Кубики і чат -----
  for (const d of [4, 6, 8, 10, 12, 20, 100]) {
    const b = el("button", "btn die", "d" + d); b.type = "button";
    b.onclick = () => roll(`1d${d}${modStr()}`, "");
    $("diceRow").append(b);
  }
  const modStr = () => { const m = parseInt($("dMod").value, 10) || 0; return m > 0 ? "+" + m : m < 0 ? String(m) : ""; };
  $("dAdv").onclick = () => roll(`2d20kh1${modStr()}`, "з перевагою");
  $("dDis").onclick = () => roll(`2d20kl1${modStr()}`, "з перешкодою");
  function roll(expr, label) { net.send({ t: "roll", expr, label, toGm: $("dGm").checked }); }
  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("chatIn").value.trim(); if (!v) return;
    const rm = v.match(/^\/(?:r|roll|к|кинь)\s+(.+)$/i);
    if (rm) roll(rm[1], ""); else net.send({ t: "chat", text: v, toGm: $("dGm").checked });
    $("chatIn").value = "";
  });

  // ----- Мобільна панель чату -----
  $("bChat").onclick = () => { $("side").classList.toggle("open"); app.unread = 0; $("unread").hidden = true; setTimeout(scrollLog, 250); };
  $("sideClose").onclick = () => $("side").classList.remove("open");
  $("zIn").onclick = () => board.zoomAt(1.25); $("zOut").onclick = () => board.zoomAt(0.8); $("zFit").onclick = () => board.fit();
}

function randomColor() {
  const c = ["#2e86de", "#4f6b4a", "#8e44ad", "#d35400", "#16a085", "#c0392b", "#7f8c8d", "#b7950b"];
  return c[Math.floor(Math.random() * c.length)];
}
