// Realtime-з'єднання з кімнатою (WebSocket з автоперепідключенням)
export class Net {
  constructor(roomId, hello, onMsg, onStatus) {
    this.roomId = roomId; this.hello = hello; this.onMsg = onMsg; this.onStatus = onStatus;
    this.retry = 0; this.queue = []; this.connect();
    document.addEventListener("visibilitychange", () => { if (!document.hidden && (!this.ws || this.ws.readyState > 1)) this.connect(); });
  }
  connect() {
    clearTimeout(this.t);
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = (this.ws = new WebSocket(`${proto}://${location.host}/api/rooms/${this.roomId}/ws`));
    this.onStatus("connecting");
    ws.onopen = () => {
      this.retry = 0; this.onStatus("ok");
      ws.send(JSON.stringify({ t: "hello", ...this.hello() }));
      for (const m of this.queue.splice(0)) ws.send(m);
      clearInterval(this.hb); this.hb = setInterval(() => { if (ws.readyState === 1) ws.send("ping"); }, 30000);
    };
    ws.onmessage = (e) => { if (e.data === "pong") return; try { this.onMsg(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => {
      clearInterval(this.hb);
      if (this.ws !== ws) return;
      this.onStatus("bad");
      this.t = setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** this.retry++));
    };
  }
  send(m, queueIfOffline = true) {
    const s = JSON.stringify(m);
    if (this.ws && this.ws.readyState === 1) this.ws.send(s);
    else if (queueIfOffline) this.queue.push(s);
  }
}
