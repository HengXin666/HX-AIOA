import { OVERVIEW_TOKEN_RENEW_S, PATH_OVERVIEW_TOKEN, type OverviewHost, type OverviewTokenReply, type OverviewWho } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { api } from "./auth";

// 直连数据源 (#1115 P4): 浏览器带 Hub 签的只读令牌直连各台 hxoad 的 /v1/overview/stream (SSE), 不经 Worker / DO。
// - 令牌每台设备每天向 Hub 换一次 (localStorage 缓存到过期前 10 分钟), 之后打开与挂着都 0 个 /api/v1 请求;
// - 路线: 上次成功的主机 → 令牌里的顺序, 失败带抖动退避 2s 到 60s; 25 秒一个 ping, 70 秒没字节当断;
// - 打开先画缓存的上次快照; 连不上时状态 offline 并写快照时刻, 绝不自动退回 Hub 轮询;
// - 页面不可见时断开, 回来再连。

export type DirectState = "connecting" | "live" | "offline" | "nokey" | "nohost";
// who: 连接令牌 → 接入 (#1667), 随令牌每天取一次, 行按它换真名
export type DirectStatus<R> = { state: DirectState; host?: string; at?: number; error?: string; rows: R[]; who?: Record<string, OverviewWho> };

const TOKEN_KEY = "hx.overview.token";
const SNAP_PREFIX = "hx.overview.snap.";
const LAST_KEY = "hx.overview.last";
const STALL_MS = 70_000;
const BACKOFF_MIN_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;

type Row = { id: string };
type Snap<R> = { at: number; host: string; rows: R[] };

function readJSON<T>(k: string): T | null {
  try {
    const s = localStorage.getItem(k);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}

/** 令牌: 缓存还有 10 分钟以上就用缓存, 否则向 Hub 换 (每台设备每天 1 次)。 */
export async function overviewToken(force = false): Promise<OverviewTokenReply> {
  const c = readJSON<OverviewTokenReply>(TOKEN_KEY);
  // 没有 who 的是 #1667 之前缓存的令牌: 换一次 (每台设备一次), 好拿到真名
  if (!force && c && c.who && c.exp - Date.now() > OVERVIEW_TOKEN_RENEW_S * 1000) return c;
  const r = await api<OverviewTokenReply>(PATH_OVERVIEW_TOKEN);
  localStorage.setItem(TOKEN_KEY, JSON.stringify(r));
  return r;
}

/** 按 上次成功 → 令牌顺序 排主机。 */
export function routeOrder(hosts: OverviewHost[], last: string | null): OverviewHost[] {
  const i = hosts.findIndex((h) => h.conn === last);
  return i <= 0 ? hosts : [hosts[i] as OverviewHost, ...hosts.slice(0, i), ...hosts.slice(i + 1)];
}

/** SSE 文本切成事件; 返回剩下没完的半截。 */
export function sseParse(buf: string, on: (event: string, data: string) => void): string {
  let rest = buf;
  for (let i = rest.indexOf("\n\n"); i >= 0; i = rest.indexOf("\n\n")) {
    const block = rest.slice(0, i);
    rest = rest.slice(i + 2);
    let ev = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) ev = line.slice(7);
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (data.length) on(ev, data.join("\n"));
  }
  return rest;
}

/** 把 diff 合进行表: 变了的行替换或加上, gone 的删掉; 顺序按服务端快照里的 last 新在前。 */
export function applyDiff<R extends Row>(rows: R[], changed: R[], gone: string[]): R[] {
  const m = new Map(rows.map((r) => [r.id, r]));
  for (const id of gone) m.delete(id);
  for (const r of changed) m.set(r.id, r);
  return [...m.values()];
}

export class DirectSource<R extends Row> {
  private status: DirectStatus<R>;
  private subs = new Set<(s: DirectStatus<R>) => void>();
  private ctl: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private backoff = BACKOFF_MIN_MS;
  private on = false;

  constructor(
    private readonly name: string,
    private readonly sort: (rows: R[]) => R[],
  ) {
    const s = readJSON<Snap<R>>(SNAP_PREFIX + name);
    const who = readJSON<OverviewTokenReply>(TOKEN_KEY)?.who;
    this.status = s ? { state: "connecting", host: s.host, at: s.at, rows: s.rows, who } : { state: "connecting", rows: [], who };
  }

  get(): DirectStatus<R> {
    return this.status;
  }

  subscribe(f: (s: DirectStatus<R>) => void): () => void {
    this.subs.add(f);
    if (this.subs.size === 1) this.start();
    return () => {
      this.subs.delete(f);
      if (!this.subs.size) this.stop();
    };
  }

  private set(p: Partial<DirectStatus<R>>) {
    this.status = { ...this.status, ...p };
    for (const f of this.subs) f(this.status);
  }

  start() {
    if (this.on) return;
    this.on = true;
    this.backoff = BACKOFF_MIN_MS;
    void this.loop();
  }

  stop() {
    this.on = false;
    clearTimeout(this.timer);
    this.ctl?.abort();
    this.ctl = null;
  }

  private retry(state: DirectState, error: string) {
    this.set({ state, error });
    if (!this.on) return;
    const wait = this.backoff * (0.75 + Math.random() / 2);
    this.backoff = Math.min(BACKOFF_MAX_MS, this.backoff * 2);
    this.timer = setTimeout(() => void this.loop(), wait);
  }

  private async loop() {
    if (!this.on) return;
    let tok: OverviewTokenReply;
    try {
      tok = await overviewToken();
    } catch (e) {
      return this.retry("offline", e instanceof Error ? e.message : String(e));
    }
    if (tok.who) this.set({ who: tok.who });
    if (!tok.hosts.length) return this.retry("nohost", "还没有能直连的主机 (hxoad 要 v2.30.12 起, 推送登记后才有)");
    let lastErr = "";
    for (const h of routeOrder(tok.hosts, localStorage.getItem(LAST_KEY))) {
      if (!this.on) return;
      const r = await this.stream(h, tok.token);
      if (r === "expired") {
        await overviewToken(true).catch(() => undefined);
        return void this.loop();
      }
      if (r === "ok") return this.retry("offline", `${h.name} 断开, 重连中`); // 连过后断了: 退避已复位, 约 2 秒后重连
      lastErr = r;
    }
    this.retry("offline", lastErr);
  }

  /** 连一台; 读到首帧就算 live。返回 "ok" (连过后断了), "expired", 或错误文字。 */
  private async stream(h: OverviewHost, token: string): Promise<string> {
    const ctl = new AbortController();
    this.ctl = ctl;
    let stall: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(stall);
      stall = setTimeout(() => ctl.abort(), STALL_MS);
    };
    let got = false;
    try {
      arm();
      const res = await fetch(`${h.base}/v1/overview/stream`, { headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal, cache: "no-store" });
      if (res.status === 401) {
        const b = (await res.json().catch(() => ({}))) as { error?: string };
        return /过期|吊销/.test(b.error ?? "") ? "expired" : `${h.name}: ${b.error ?? "令牌被拒"}`;
      }
      if (res.status === 503) {
        this.set({ state: "nokey" });
        return `${h.name}: 还没登记总览公钥`;
      }
      if (!res.ok || !res.body) return `${h.name}: HTTP ${res.status}`;
      const rd = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        arm();
        buf = sseParse(buf + value, (ev, data) => {
          if (ev === "expired") throw new Error("expired");
          const d = JSON.parse(data) as { rows: R[]; gone?: string[] };
          const rows = ev === "snap" ? d.rows : applyDiff(this.status.rows, d.rows ?? [], d.gone ?? []);
          got = true;
          this.backoff = BACKOFF_MIN_MS;
          localStorage.setItem(LAST_KEY, h.conn);
          const at = Date.now();
          this.set({ state: "live", host: h.name, at, error: undefined, rows: this.sort(rows) });
          localStorage.setItem(SNAP_PREFIX + this.name, JSON.stringify({ at, host: h.name, rows: this.status.rows } satisfies Snap<R>));
        });
      }
      return got ? "ok" : `${h.name}: 流断了`;
    } catch (e) {
      if (e instanceof Error && e.message === "expired") return "expired";
      return got && this.on ? "ok" : `${h.name}: ${ctl.signal.aborted ? "连接超时" : e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearTimeout(stall);
    }
  }
}

/** 订阅一个直连数据源; 页面不可见时断开。 */
export function useDirect<R extends Row>(src: DirectSource<R>): DirectStatus<R> {
  const [s, set] = useState(() => src.get());
  useEffect(() => {
    let off: (() => void) | null = null;
    const sync = () => {
      if (document.visibilityState === "hidden") {
        off?.();
        off = null;
      } else if (!off) off = src.subscribe(set);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      off?.();
    };
  }, [src]);
  return s;
}

/** 每秒本地重画 (时钟与时长走, 不发请求)。 */
export function useTick(ms = 1000): number {
  const [t, set] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => set(Date.now()), ms);
    return () => clearInterval(i);
  }, [ms]);
  return t;
}
