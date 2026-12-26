import { HXOA_DOWN_NOTICE_MS, HXOA_KIND_ADMIN, type HxoaActivity } from "@hx-aioa/protocol";
import { HT } from "./tables";

// 断线提醒 (#438, #1743): 只盯 "接入连不上超过 10 分钟" 这一件要人知道的事; 计划, 验证, 交付, 命令跑得久都是执行日志,
// 只在活动页与进度卡里看, 不再拉活动扫它们, 也不发消息。推送在线的接入 (#1428) 不轮询, 心跳就是在线
export const WATCH_TIMER = "hxoa.watch";
// 断线确认间隔: 断开 10 分钟才提醒, 5 分钟一轮足够, 不再有 30 秒的忙时档
export const WATCH_EVERY_MS = 5 * 60_000;
export const WATCH_IDLE_MS = WATCH_EVERY_MS;
// 活动页把跑了这么久的命令标成可能卡住 (只显示, 不提醒)
export const STUCK_MS = 10 * 60_000;
const SENT_MAX = 500;
const MIN_MS = 60_000;
const TEXT_MAX = 120;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** 发给 Hub 的提醒: 断线超过 10 分钟发一条, 恢复时按同一个 key 撤掉, 不另发 "已恢复"。 */
export type WatchNotice = { key: string; title: string; text: string; retract?: false } | { key: string; retract: true };

export type WatchConn = { u: string; id: string; name: string };
export type DownState = { since: number; sent: boolean };
export type WatchDeps = {
  conns: () => WatchConn[];
  enabled: (uid: string) => boolean;
  activity: (uid: string, conn: string) => Promise<HxoaActivity>;
  notify: (uid: string, n: WatchNotice) => Promise<void>;
  // 连不上本身 (不是 hxoa 回了错误)
  isDown: (e: unknown) => boolean;
  // 断线状态落在接入表里, 只在断开 / 提醒 / 恢复时写
  down: (c: WatchConn, now: number) => DownState;
  downSent: (c: WatchConn) => void;
  up: (c: WatchConn) => DownState | null;
};

/** 连不上超过 10 分钟才提醒 (主人定, #1743), 重启与网络抖动不打扰。 */
export const DOWN_AFTER_MS = HXOA_DOWN_NOTICE_MS;

/** 断线时长: 不到 1 分钟按 1 分钟算。 */
export const downFor = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / MIN_MS));
  return m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时 ${m % 60} 分钟`;
};

const downKey = (c: WatchConn) => `down:${c.id}`;

export const downNotice = (c: WatchConn, st: DownState, now: number, why: string): WatchNotice => ({
  key: downKey(c),
  title: `${c.name} 连不上了`,
  text: clip(`已经 ${downFor(now - st.since)} 连不上: ${why}`, TEXT_MAX),
});

export const upNotice = (c: WatchConn): WatchNotice => ({ key: downKey(c), retract: true });

/** 去重状态只在内存: 发过的事件键; Durable Object 休眠后清空, 断线状态本身在接入表里, 不会重发。 */
export class HxoaWatch {
  private readonly sent = new Set<string>();
  // 太老的 hxoa (没有活动接口) 一小时内不再拉
  private readonly old = new Map<string, number>();

  constructor(private readonly deps: WatchDeps) {}

  /** 跑一轮; 返回还有没有要盯的接入 (没有就不再排闹钟)。 */
  async tick(nowLocal = Date.now()): Promise<boolean> {
    const conns = this.deps.conns().filter((c) => this.deps.enabled(c.u));
    await Promise.all(conns.map((c) => this.one(c, nowLocal)));
    return conns.length > 0;
  }

  /** 下一轮隔多久: 固定 5 分钟。 */
  nextIn(): number {
    return WATCH_EVERY_MS;
  }

  private async one(c: WatchConn, nowLocal: number): Promise<void> {
    const k = `${c.u}:${c.id}`;
    if ((this.old.get(k) ?? 0) > nowLocal) return;
    try {
      await this.deps.activity(c.u, c.id);
    } catch (e) {
      if (this.deps.isDown(e)) return this.wentDown(c, k, nowLocal, e instanceof Error ? e.message : String(e));
      // 回了错误也说明连得上
      if (e instanceof Error && "code" in e && (e as { code: string }).code === "hxoa_old") this.old.set(k, nowLocal + 60 * MIN_MS);
    }
    await this.cameUp(c, k);
  }

  /** 推送在线的接入收到心跳 (#1428): 心跳说明它在, 接入表记着断线就走一次恢复; 不拉活动。 */
  async pushed(c: WatchConn, _nowLocal: number, _changed: boolean, down = false): Promise<void> {
    if (down) await this.cameUp(c, `${c.u}:${c.id}`);
  }

  private async wentDown(c: WatchConn, k: string, now: number, why: string): Promise<void> {
    const st = this.deps.down(c, now);
    if (st.sent || now - st.since < DOWN_AFTER_MS) return;
    const key = `${k}:down:${st.since}`;
    this.deps.downSent(c);
    if (this.sent.has(key)) return;
    this.remember(key);
    await this.deps.notify(c.u, downNotice(c, st, now, why)).catch(() => undefined);
  }

  private async cameUp(c: WatchConn, k: string): Promise<void> {
    const st = this.deps.up(c);
    if (!st?.sent) return;
    const key = `${k}:up:${st.since}`;
    if (this.sent.has(key)) return;
    this.remember(key);
    await this.deps.notify(c.u, upNotice(c)).catch(() => undefined);
  }

  private remember(key: string): void {
    this.sent.add(key);
    if (this.sent.size <= SENT_MAX) return;
    const first = this.sent.values().next().value;
    if (first !== undefined) this.sent.delete(first);
  }
}

/** 要盯的接入: 管理令牌接入且开着提醒。 */
export const watchedConns = (sql: SqlStorage): WatchConn[] => sql.exec<WatchConn>(`SELECT u, id, name FROM ${HT.conn} WHERE kind = ? AND watch = 1`, HXOA_KIND_ADMIN).toArray();
