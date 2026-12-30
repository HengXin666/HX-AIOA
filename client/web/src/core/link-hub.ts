import { evCursor, CLOSE_KICKED, CLOSE_REVOKED, PING_TEXT, PONG_TEXT, QUERY_CLIENT, QUERY_CLIENT_BUILD, QUERY_DEVICE, QUERY_SINCE, QUERY_TOKEN, STREAM_PATH } from "@hx-aioa/protocol";
import { HALF_DEAD_CLOSE, HEARTBEAT_MS, PROBE_MS, RECONNECT_HIDDEN_MAX_MS, RECONNECT_MAX_MS, RECONNECT_MIN_MS, REFRESH_EARLY_MS, TOKEN_WAIT_MS } from "./constants";
import { pongLate, slept, withJitter } from "./reconnect";
import type { Frame, FromHub, LinkState, Token, ToHub } from "./link-proto";

type Client = { id: string; post: (m: FromHub) => void; visible: boolean; watch: string[] };
// 新标签加入时补给它的帧: 只有最后一份有意义, 其余帧不缓存
const STICKY = new Set(["welcome", "probes", "hosts", "agents", "online", "ag_hosts"]);

/**
 * 一个浏览器里唯一的那条 WebSocket。SharedWorker, 选出来的主标签, 或单页兜底都用它;
 * 页面只是 Client。连着的连接闲时服务端休眠, 不耗额度, 所以页面都隐藏也保持连接 (#1301):
 * 隐藏时断了照常退避重连 (退避上限放宽), 页面回到前台对开着的连接发一次 ping 探活, 没回音才重建。
 */
export class LinkHub {
  private clients = new Map<string, Client>();
  private ws: WebSocket | null = null;
  private state: LinkState = "idle";
  private retry = RECONNECT_MIN_MS;
  private heardAt = 0;
  // 上次发 ping 的时间; 判半死看 "发了 ping 多久没任何回音", 不看墙钟 (#1166: 隐藏标签定时器被节流时墙钟会误判)
  private pingAt = 0;
  // 上一次心跳定时器走到的时间; 两次之间隔太久是睡过一觉 (slept), 当场探活
  private tickAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private beat: ReturnType<typeof setInterval> | undefined;
  private probe: ReturnType<typeof setTimeout> | undefined;
  private since = 0;
  private token: Token | null = null;
  private waiting: ((t: Token | null) => void) | null = null;
  private device = "";
  private base = "";
  private sticky = new Map<string, Frame>();
  private presence = new Map<string, Frame>();
  private sentWatch = "";
  private stopped = false;
  private connecting = false;

  constructor(private readonly onEmpty?: () => void) {}

  add(id: string, post: (m: FromHub) => void): void {
    this.clients.set(id, { id, post, visible: false, watch: [] });
  }

  remove(id: string): void {
    if (!this.clients.delete(id)) return;
    if (this.clients.size === 0) {
      this.shutdown();
      this.onEmpty?.();
      return;
    }
    this.syncWatch();
  }

  ids(): string[] {
    return [...this.clients.keys()];
  }

  receive(id: string, m: ToHub): void {
    const c = this.clients.get(id);
    if (!c) return;
    switch (m.op) {
      case "hello":
        c.visible = m.visible;
        c.watch = m.watch;
        this.device = m.device;
        this.base = m.base;
        if (m.token) this.acceptToken(m.token);
        this.stopped = false;
        c.post({ op: "state", s: this.state });
        if (this.state === "online") this.replay(c);
        this.syncWatch();
        return this.wake();
      case "token":
        return this.acceptToken(m.token);
      case "write":
        if (m.frame.t === "watch") {
          c.watch = Array.isArray(m.frame.subjects) ? (m.frame.subjects as string[]) : [];
          return this.syncWatch();
        }
        return void this.send(m.frame);
      case "seen":
        if (m.seq > this.since) this.since = m.seq;
        return;
      case "visible": {
        const back = m.visible && !this.anyVisible();
        c.visible = m.visible;
        if (back) this.recheck();
        return this.wake();
      }
      case "recheck":
        this.recheck();
        return this.wake();
      case "bye":
        return this.remove(id);
    }
  }

  private acceptToken(t: Token | null): void {
    if (t) this.token = t;
    const w = this.waiting;
    this.waiting = null;
    w?.(t);
  }

  private anyVisible(): boolean {
    for (const c of this.clients.values()) if (c.visible) return true;
    return false;
  }

  private broadcast(m: FromHub): void {
    for (const c of this.clients.values()) c.post(m);
  }

  private set(s: LinkState): void {
    if (this.state === s) return;
    this.state = s;
    this.broadcast({ op: "state", s });
  }

  private replay(c: Client): void {
    for (const f of this.sticky.values()) c.post({ op: "frame", f });
    for (const f of this.presence.values()) c.post({ op: "frame", f });
  }

  private send(f: Frame): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(f));
    return true;
  }

  // 各页面在看的指标主体取并集, 只在变化时发; 重连后服务端忘了, 要再发一次
  private syncWatch(): void {
    const all = [...new Set([...this.clients.values()].flatMap((c) => c.watch))].sort();
    const key = all.join("\n");
    if (key === this.sentWatch) return;
    if (this.send({ t: "watch", subjects: all })) this.sentWatch = key;
  }

  // 没连着: 立刻连 (退避清零)。页面在不在前台都连: 连着闲置不耗额度, 回来就是连着的
  private wake(): void {
    if (this.stopped || this.ws || this.clients.size === 0) return;
    clearTimeout(this.timer);
    this.retry = RECONNECT_MIN_MS;
    void this.connect();
  }

  private needToken(): Promise<Token | null> {
    if (this.token && this.token.exp - Date.now() > REFRESH_EARLY_MS) return Promise.resolve(this.token);
    const asked = [...this.clients.values()].find((c) => c.visible) ?? this.clients.values().next().value;
    if (!asked) return Promise.resolve(null);
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.waiting = null;
        resolve(null);
      }, TOKEN_WAIT_MS);
      this.waiting = (v) => {
        clearTimeout(t);
        resolve(v && v.exp - Date.now() > 0 ? v : null);
      };
      asked.post({ op: "need-token" });
    });
  }

  private async connect(): Promise<void> {
    if (this.ws || this.connecting || this.stopped) return;
    this.connecting = true;
    this.set("connecting");
    const token = await this.needToken();
    this.connecting = false;
    if (this.ws || this.stopped || this.clients.size === 0) return;
    if (!token) {
      this.set("offline");
      return this.schedule();
    }
    const url = new URL(STREAM_PATH, this.base);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set(QUERY_TOKEN, token.value);
    url.searchParams.set(QUERY_DEVICE, this.device);
    // 插件按端兼容 (#156): 服务端据此过滤界面贡献
    url.searchParams.set(QUERY_CLIENT, "web");
    url.searchParams.set(QUERY_CLIENT_BUILD, String(__WEB_BUILD__.web));
    if (this.since > 0) url.searchParams.set(QUERY_SINCE, String(this.since));
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = RECONNECT_MIN_MS;
      // 新连接上服务端不记得 watch; 没人在看就不用发
      this.sentWatch = "";
      this.set("online");
      this.syncWatch();
      clearInterval(this.beat);
      this.heardAt = Date.now();
      this.pingAt = 0;
      this.tickAt = Date.now();
      // 心跳: 发了 ping 之后一个周期还没收到任何东西 (含 pong) 就当半死的连接, 主动关掉走重连 (#126 终端断线)
      this.beat = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const now = Date.now(), woke = slept(this.tickAt, now);
        this.tickAt = now;
        if (pongLate(this.pingAt, this.heardAt, now)) {
          return this.drop(ws);
        }
        // 睡醒 (#2403): 不等下一个周期, 3 秒探活, 死了马上重建补拉, 卡上状态不停在睡前
        if (woke) return this.recheck();
        ws.send(PING_TEXT);
        if (this.pingAt <= this.heardAt) this.pingAt = Date.now();
      }, HEARTBEAT_MS);
    };
    ws.onmessage = (e) => {
      this.heardAt = Date.now();
      if (typeof e.data !== "string" || e.data === PONG_TEXT) return;
      let f: Frame;
      try {
        f = JSON.parse(e.data) as Frame;
      } catch {
        return;
      }
      if (typeof f.t !== "string") return;
      this.track(f);
      this.broadcast({ op: "frame", f });
    };
    ws.onclose = (e) => {
      clearInterval(this.beat);
      clearTimeout(this.probe);
      if (this.ws === ws) this.ws = null;
      if (e.code === CLOSE_KICKED || e.code === CLOSE_REVOKED) {
        this.broadcast({ op: "kicked" });
        this.shutdown();
        return;
      }
      // 握手被拒 (令牌失效) 也走这里: 丢掉令牌, 下次重新要
      if (e.code === 1006 || e.code === 1008) this.token = null;
      this.set("offline");
      this.schedule();
    };
  }

  private track(f: Frame): void {
    if (f.t === "ev") {
      // 游标按 evCursor (#1463): 原地落定的回合卡 seq 不变, 带着更大的 rev
      const seq = evCursor({ seq: Number((f.ev as { seq?: number } | undefined)?.seq) || 0, rev: Number((f.ev as { rev?: number } | undefined)?.rev) || 0 });
      if (seq > this.since) this.since = seq;
    } else if (f.t === "welcome") {
      const head = Number(f.head) || 0;
      if (f.resync || head > this.since) this.since = head;
      // 新连接 (#17754): 服务端随后补的在线状态只含此刻有人的群, 断线前缓存的旧帧丢掉, 免得已停的 Agent 一直显示进行中
      this.presence.clear();
    } else if (f.t === "presence" && typeof f.channel === "string") {
      this.presence.set(f.channel, f);
    }
    if (STICKY.has(f.t)) this.sticky.set(f.t, f);
  }

  // 半死的连接 close 可能很久才回 onclose: 先摘掉回调, 立刻按断开处理
  private drop(ws: WebSocket): void {
    const onclose = ws.onclose;
    ws.onclose = null;
    ws.close();
    onclose?.call(ws, new CloseEvent("close", { code: HALF_DEAD_CLOSE }));
  }

  // 第一个页面回到前台: 睡眠/冻结后连接可能已半死却没报关闭, 发一次 ping, PROBE_MS 内没任何回音就重建 (带 since 补发)
  private recheck(): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const at = Date.now();
    ws.send(PING_TEXT);
    clearTimeout(this.probe);
    this.probe = setTimeout(() => {
      if (this.ws !== ws || this.heardAt >= at) return;
      this.drop(ws);
      this.wake();
    }, PROBE_MS);
  }

  // 断线退避重连; 页面都在后台时退避上限放宽, 回到前台 wake() 会清零立刻连
  private schedule(): void {
    if (this.stopped || this.clients.size === 0) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.connect(), withJitter(this.retry));
    this.retry = Math.min(this.retry * 2, this.anyVisible() ? RECONNECT_MAX_MS : RECONNECT_HIDDEN_MAX_MS);
  }

  shutdown(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.probe);
    clearInterval(this.beat);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.sticky.clear();
    this.presence.clear();
    this.token = null;
    this.since = 0;
    this.set("idle");
  }
}
