import { HXOA_ACTIVITY_MOUNT, HXOA_KIND_ADMIN, HXOA_PLUGIN, hxoaAgentName, type HxoaActivity, type HxoaAgentActivity } from "@hx-aioa/protocol";
import type { PluginNotice } from "../plugins/sdk/notify";
import { HT } from "./tables";

// 关键节点提醒 (#438): 定时拉每条开着提醒的接入的活动, 新计划, 验证, 交付, 命令卡住时推给账号本人
export const WATCH_TIMER = "hxoa.watch";
export const WATCH_EVERY_MS = 30_000;
// 空闲时一轮的间隔 (#1043): 没有命令在跑, 近 10 分钟没有新计划 / 检查点, 没有待确认的断线, 就 5 分钟看一次;
// 30 秒一个闹钟空闲时一天唤醒 Hub 2,880 次, 每次唤醒各模块 boot 都跑一遍
export const WATCH_IDLE_MS = 5 * 60_000;
// 计划 / 检查点在这么久以内算有事在做
const BUSY_MS = 10 * 60_000;
export const STUCK_MS = 10 * 60_000;
// 上一轮的 hxoa 时刻太旧 (闹钟停过) 时只看最近一个周期, 不补发积压
const STALE_MS = WATCH_IDLE_MS + 3 * WATCH_EVERY_MS;
const SENT_MAX = 500;
const MIN_MS = 60_000;
const VERIFY_RE = /verify|验证/i;
const SHIP_RE = /(^|[^a-z])(ship|pr)([^a-z]|$)/i;

export type WatchKind = "plan" | "verify" | "ship" | "stuck";
export type WatchEvent = { kind: WatchKind; key: string; agent: HxoaAgentActivity; title: string; text: string };

const ms = (s: string) => Date.parse(s);
const inWindow = (at: string, lo: number, hi: number) => {
  const t = ms(at);
  return t > lo && t <= hi;
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const TEXT_MAX = 120;
const STEPS_SHOWN = 3;

/** 检查点阶段归哪一类: 含 verify / 验证 是验证, ship 或 pr 是交付; 其余不提醒。 */
export function ckptKind(phase: string): "verify" | "ship" | null {
  if (VERIFY_RE.test(phase)) return "verify";
  if (SHIP_RE.test(phase)) return "ship";
  return null;
}

/**
 * 一轮的触发规则 (纯函数): 时刻都是 hxoa 自己的时钟, 不受两边时差影响。
 * 只认落在 (lo, now] 里的计划与检查点; 命令卡住是在这一轮跨过 10 分钟的那条 (每条命令一次)。
 */
export function scanActivity(act: HxoaActivity, lo: number): WatchEvent[] {
  const now = ms(act.now);
  const out: WatchEvent[] = [];
  for (const a of act.agents) {
    const who = hxoaAgentName(a);
    if (a.plan && inWindow(a.plan.at, lo, now)) {
      const head = a.plan.steps.slice(0, STEPS_SHOWN).join(" / ");
      const more = a.plan.steps.length > STEPS_SHOWN ? " …" : "";
      out.push({ kind: "plan", key: `${a.id}:plan:${a.plan.at}`, agent: a, title: `${who} 定了新计划`, text: clip(`${a.ws} · ${a.plan.steps.length} 步: ${head}${more}`, TEXT_MAX) });
    }
    const k = a.ckpt ? ckptKind(a.ckpt.phase) : null;
    if (a.ckpt && k && inWindow(a.ckpt.at, lo, now)) {
      const res = a.ckpt.result ? ` (${a.ckpt.result})` : "";
      out.push({ kind: k, key: `${a.id}:ckpt:${a.ckpt.at}`, agent: a, title: `${who} ${k === "verify" ? "在验证" : "要交付"}`, text: clip(`${a.ws} · ${a.ckpt.decision}${res}`, TEXT_MAX) });
    }
    if (a.current) {
      const since = ms(a.current.since);
      if (now - since > STUCK_MS && lo - since <= STUCK_MS) {
        out.push({ kind: "stuck", key: `${a.id}:stuck:${a.current.since}`, agent: a, title: `${who} 一条命令跑了 ${Math.floor((now - since) / MIN_MS)} 分钟`, text: clip(`${a.ws} · ${a.current.target}`, TEXT_MAX) });
      }
    }
  }
  return out;
}

/** 提醒的消息: 点开直达活动页; 同一 Agent 同一类覆盖上一条, 不堆满通知群。 */
export const watchNotice = (conn: string, e: WatchEvent): PluginNotice => ({
  title: e.title,
  text: e.text,
  key: `act:${conn}:${e.agent.id}:${e.kind}`,
  open: { to: "plugin", plugin: HXOA_PLUGIN, path: [HXOA_ACTIVITY_MOUNT] },
});

export type WatchConn = { u: string; id: string; name: string };
export type DownState = { since: number; sent: boolean };
export type WatchDeps = {
  conns: () => WatchConn[];
  enabled: (uid: string) => boolean;
  activity: (uid: string, conn: string) => Promise<HxoaActivity>;
  notify: (uid: string, n: PluginNotice) => Promise<void>;
  // 连不上本身 (不是 hxoa 回了错误)
  isDown: (e: unknown) => boolean;
  // 断线状态落在接入表里, 只在断开 / 提醒 / 恢复时写
  down: (c: WatchConn, now: number) => DownState;
  downSent: (c: WatchConn) => void;
  up: (c: WatchConn) => DownState | null;
};

/** 连续两轮 (约 1 分钟) 连不上才提醒, 一次网络抖动不打扰。 */
export const DOWN_AFTER_MS = WATCH_EVERY_MS - 5000;

/** 断线时长: 不到 1 分钟按 1 分钟算。 */
export const downFor = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / MIN_MS));
  return m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时 ${m % 60} 分钟`;
};

export const downNotice = (c: WatchConn, st: DownState, now: number, why: string): PluginNotice => ({
  title: `hxoa ${c.name} 连不上了`,
  text: clip(`已经 ${downFor(now - st.since)} 连不上: ${why}`, TEXT_MAX),
  key: `down:${c.id}`,
  open: { to: "plugin", plugin: HXOA_PLUGIN, path: [HXOA_ACTIVITY_MOUNT] },
});

export const upNotice = (c: WatchConn, st: DownState, now: number): PluginNotice => ({
  title: `hxoa ${c.name} 已恢复`,
  text: `断开了 ${downFor(now - st.since)}`,
  key: `down:${c.id}`,
  open: { to: "plugin", plugin: HXOA_PLUGIN, path: [HXOA_ACTIVITY_MOUNT] },
});

/**
 * 去重状态只在内存: 每条接入上一轮的 hxoa 时刻, 与发过的事件键。
 * Durable Object 休眠后内存清空, 这时窗口退回到最近一个周期, 发过的键保证同一进程里不重发。
 */
export class HxoaWatch {
  private readonly last = new Map<string, number>();
  private readonly sent = new Set<string>();
  // 太老的 hxoa (没有活动接口) 一小时内不再拉
  private readonly old = new Map<string, number>();
  // 这一轮看到有事在做 (下一轮按 30 秒); 否则按空闲间隔
  private hot = false;
  // 推送在线的接入 (#1428): 下一次要拉活动的本地时刻 (在跑的命令将跨过 10 分钟时)
  private readonly due = new Map<string, number>();

  constructor(private readonly deps: WatchDeps) {}

  /** 跑一轮; 返回还有没有要盯的接入 (没有就不再排闹钟)。 */
  async tick(nowLocal = Date.now()): Promise<boolean> {
    const conns = this.deps.conns().filter((c) => this.deps.enabled(c.u));
    this.hot = false;
    await Promise.all(conns.map((c) => this.one(c, nowLocal)));
    return conns.length > 0;
  }

  /** 下一轮隔多久: 上一轮有事在做 30 秒, 空闲 5 分钟。 */
  nextIn(): number {
    return this.hot ? WATCH_EVERY_MS : WATCH_IDLE_MS;
  }

  private async one(c: WatchConn, nowLocal: number): Promise<void> {
    const k = `${c.u}:${c.id}`;
    if ((this.old.get(k) ?? 0) > nowLocal) return;
    let act: HxoaActivity;
    try {
      act = await this.deps.activity(c.u, c.id);
    } catch (e) {
      if (this.deps.isDown(e)) return this.wentDown(c, k, nowLocal, e instanceof Error ? e.message : String(e));
      // 回了错误也说明连得上
      await this.cameUp(c, k, nowLocal);
      if (e instanceof Error && "code" in e && (e as { code: string }).code === "hxoa_old") this.old.set(k, nowLocal + 60 * MIN_MS);
      return;
    }
    await this.cameUp(c, k, nowLocal);
    await this.scan(c, k, act);
  }

  /**
   * 推送在线的接入收到心跳 (#1428): 不轮询, 心跳内容变了或到了命令卡住的时刻才拉一次活动, 提醒与轮询同一套。
   * 拉不到不记断线 (心跳说明它在); down: 接入表记着断线, 走一次恢复。
   */
  async pushed(c: WatchConn, nowLocal: number, changed: boolean, down = false): Promise<void> {
    const k = `${c.u}:${c.id}`;
    if (down) await this.cameUp(c, k, nowLocal);
    if ((this.old.get(k) ?? 0) > nowLocal) return;
    if (!changed && (this.due.get(k) ?? Infinity) > nowLocal) return;
    let act: HxoaActivity;
    try {
      act = await this.deps.activity(c.u, c.id);
    } catch (e) {
      if (e instanceof Error && "code" in e && (e as { code: string }).code === "hxoa_old") this.old.set(k, nowLocal + 60 * MIN_MS);
      return;
    }
    const now = ms(act.now);
    let next = Infinity;
    for (const a of act.agents) {
      const t = a.current ? ms(a.current.since) + STUCK_MS : -1;
      if (t >= now) next = Math.min(next, t);
    }
    if (next === Infinity) this.due.delete(k);
    else this.due.set(k, nowLocal + next - now + 1);
    await this.scan(c, k, act);
  }

  private async scan(c: WatchConn, k: string, act: HxoaActivity): Promise<void> {
    const now = ms(act.now);
    const prev = this.last.get(k);
    const lo = prev !== undefined && now - prev <= STALE_MS && prev < now ? prev : now - WATCH_IDLE_MS;
    this.last.set(k, now);
    if (busy(act, now)) this.hot = true;
    for (const e of scanActivity(act, lo)) {
      this.hot = true;
      const key = `${k}:${e.key}`;
      if (this.sent.has(key)) continue;
      this.remember(key);
      await this.deps.notify(c.u, watchNotice(c.id, e)).catch(() => undefined);
    }
  }

  private async wentDown(c: WatchConn, k: string, now: number, why: string): Promise<void> {
    const st = this.deps.down(c, now);
    // 刚连不上还没提醒: 下一轮 30 秒后确认; 提醒过的长期离线不再催快
    if (!st.sent) this.hot = true;
    if (st.sent || now - st.since < DOWN_AFTER_MS) return;
    const key = `${k}:down:${st.since}`;
    this.deps.downSent(c);
    if (this.sent.has(key)) return;
    this.remember(key);
    await this.deps.notify(c.u, downNotice(c, st, now, why)).catch(() => undefined);
  }

  private async cameUp(c: WatchConn, k: string, now: number): Promise<void> {
    const st = this.deps.up(c);
    if (st) this.hot = true;
    if (!st?.sent) return;
    const key = `${k}:up:${st.since}`;
    if (this.sent.has(key)) return;
    this.remember(key);
    await this.deps.notify(c.u, upNotice(c, st, now)).catch(() => undefined);
  }

  private remember(key: string): void {
    this.sent.add(key);
    if (this.sent.size <= SENT_MAX) return;
    const first = this.sent.values().next().value;
    if (first !== undefined) this.sent.delete(first);
  }
}

/** 这台 hxoa 有事在做: 有命令在跑, 或近 10 分钟定过计划 / 到过检查点。 */
export function busy(act: HxoaActivity, now = ms(act.now)): boolean {
  return act.agents.some((a) => a.current || (a.plan && now - ms(a.plan.at) <= BUSY_MS) || (a.ckpt && now - ms(a.ckpt.at) <= BUSY_MS));
}

/** 要盯的接入: 管理令牌接入且开着提醒。 */
export const watchedConns = (sql: SqlStorage): WatchConn[] => sql.exec<WatchConn>(`SELECT u, id, name FROM ${HT.conn} WHERE kind = ? AND watch = 1`, HXOA_KIND_ADMIN).toArray();
