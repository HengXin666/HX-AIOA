import { PROBE_UPDATE_TIMEOUT_MS, PROBE_VERSION, type HostCard, type ProbeUpdateStage } from "@hx-aioa/protocol";
import { Emitter } from "./emitter";
import { link } from "./link";
import { updateProbe } from "./probes";
import { resources } from "./resources";

// 一键更新全部探针 (#206): 逐台发更新, 按探针上报的阶段与 hosts 帧里的版本号推进; 新版回来 (pv 到最新) 才算完成
export type UpdState = "sending" | ProbeUpdateStage | "done";
export type HostUpd = { subject: string; name: string; state: UpdState; done?: number; total?: number; err?: string; at: number };
export type UpdRun = { items: HostUpd[]; at: number } | null;
const TICK_MS = 1_000;
// 每个阶段在整体进度里占多少
const SHARE = { sending: 0.05, download: 0.05, downloadSpan: 0.6, restart: 0.8 } as const;
export const TXT_TIMEOUT = "两分钟内没回到新版本, 旧版继续在跑或已自动回退";

export const isStale = (h: HostCard) => h.info.pv !== undefined && h.info.pv < PROBE_VERSION;
export const isLegacy = (h: HostCard) => h.info.pv === undefined && Object.keys(h.info).length > 0;
export const finished = (u: HostUpd) => u.state === "done" || u.state === "error";
// 正在换新版的主机: 重启那几秒仍按在线显示, 卡片不跳到离线区
export const updatingNow = (run: UpdRun, subject: string) => !!run?.items.some((u) => u.subject === subject && !finished(u));

export function shareOf(u: HostUpd): number {
  if (finished(u)) return 1;
  if (u.state === "restart") return SHARE.restart;
  if (u.state === "download" && u.total) return SHARE.download + (SHARE.downloadSpan * (u.done ?? 0)) / u.total;
  return SHARE.sending;
}

class ProbeUpdates {
  readonly changed = new Emitter<void>();
  private run: UpdRun = null;
  private timer = 0;

  snapshot = (): UpdRun => this.run;

  attach(): () => void {
    const offFrame = link.frames.on((f) => {
      if (f.t !== "probe_update_status" || typeof f.subject !== "string") return;
      const stage = f.stage as ProbeUpdateStage;
      this.patch(f.subject, (u) => (finished(u) ? u : { ...u, state: stage, done: f.done as number | undefined, total: f.total as number | undefined, err: f.err as string | undefined }));
    });
    const offHosts = resources.changed.on(() => this.check());
    return () => {
      offFrame();
      offHosts();
      clearInterval(this.timer);
    };
  }

  start(hosts: HostCard[]): void {
    const at = Date.now();
    // 显示主体名 (卡片标题也是它); 同一台机器上的几个探针 hostname 一样
    const items = hosts.map((h): HostUpd => ({ subject: h.subject, name: h.subject, state: "sending", at }));
    this.run = { items, at };
    this.emit();
    for (const h of hosts) void this.send(h.subject);
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.check(), TICK_MS);
  }

  retryFailed(): void {
    const failed = this.run?.items.filter((u) => u.state === "error") ?? [];
    const now = Date.now();
    for (const u of failed) this.patch(u.subject, (x) => ({ ...x, state: "sending", err: undefined, done: undefined, total: undefined, at: now }));
    for (const u of failed) void this.send(u.subject);
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.check(), TICK_MS);
  }

  dismiss(): void {
    clearInterval(this.timer);
    this.run = null;
    this.emit();
  }

  private async send(subject: string): Promise<void> {
    try {
      await updateProbe(subject);
    } catch (e) {
      this.patch(subject, (u) => ({ ...u, state: "error", err: (e as Error).message }));
    }
  }

  // 新版回来了就完成; 超时算失败 (探针那边已自动回退或旧版照常在跑)
  private check(): void {
    if (!this.run) return;
    const hosts = new Map(resources.snapshot().hosts.map((h) => [h.subject, h]));
    const now = Date.now();
    for (const u of this.run.items) {
      if (finished(u)) continue;
      const h = hosts.get(u.subject);
      if (h?.online && (h.info.pv ?? 0) >= PROBE_VERSION) this.patch(u.subject, (x) => ({ ...x, state: "done" }));
      else if (now - u.at > PROBE_UPDATE_TIMEOUT_MS) this.patch(u.subject, (x) => ({ ...x, state: "error", err: x.err ?? TXT_TIMEOUT }));
    }
    if (this.run.items.every(finished)) clearInterval(this.timer);
  }

  private patch(subject: string, fn: (u: HostUpd) => HostUpd): void {
    if (!this.run || !this.run.items.some((u) => u.subject === subject)) return;
    this.run = { ...this.run, items: this.run.items.map((u) => (u.subject === subject ? fn(u) : u)) };
    this.emit();
  }

  private emit(): void {
    this.changed.emit();
  }
}

export const probeUpdates = new ProbeUpdates();
