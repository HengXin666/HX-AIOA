import { HANDLED_SET_MAX, NEXT_LIMIT, SOURCE_TYPE_USER, parseInterval, type ChatAgent, type Envelope } from "@hx-aioa/protocol";
import type { Core } from "./core";

// 云 Agent 的处理游标 (docs/design/agent-skill.md 实现契约): handled 之前的人发消息都处理过, handledSet 是之后零散处理过的
// 只走群流 (#830): 发进议题的消息不给巡群 Agent, 也不挡游标
const SYSTEM_PREFIX = "system:";
const SCAN_BATCH = 200;
// 数 "还剩几条" 时最多数到这里
export const LEFT_MAX = 999;
export type Cursor = { handled: number; handledSet: number[] };

/** 人发的消息: App 里发的带 user 类型, 主人令牌直接发的不带类型; Agent, 脚本, 系统消息都不算 (与命令行 watch 一致)。 */
export function isHuman(ev: Envelope): boolean {
  if (ev.deleted || ev.kind !== "event") return false;
  if (ev.source.id.startsWith(SYSTEM_PREFIX)) return false;
  return !ev.source.type || ev.source.type === SOURCE_TYPE_USER;
}

/** 游标之后没处理过的人发消息, 按 seq 升序, 最多 limit 条。 */
export async function pendingOf(core: Core, channel: string, cur: Cursor, limit = NEXT_LIMIT): Promise<Envelope[]> {
  const skip = new Set(cur.handledSet);
  const out: Envelope[] = [];
  let after = cur.handled;
  for (;;) {
    const batch = await core.store.inChannel(channel, after, SCAN_BATCH, true);
    for (const ev of batch) {
      if (!isHuman(ev) || skip.has(ev.seq)) continue;
      out.push(ev);
      if (out.length >= limit) return out;
    }
    const last = batch.at(-1);
    if (batch.length < SCAN_BATCH || !last) return out;
    after = last.seq;
  }
}

/** 老 Agent 第一次用: 它在本群最后一条消息; 没发过就取接入前最后一条; 都没有为 0。 */
export async function initialHandled(core: Core, channel: string, agent: ChatAgent): Promise<number> {
  return await core.store.lastBy(channel, agent.sourceId) ?? await core.store.lastBefore(channel, agent.joined ?? agent.created) ?? 0;
}

export async function cursorOf(core: Core, channel: string, agent: ChatAgent): Promise<Cursor> {
  return { handled: agent.handled ?? await initialHandled(core, channel, agent), handledSet: agent.handledSet ?? [] };
}

/**
 * 把 seqs 记为已处理再推进游标: 人发消息必须在集合里才能越过, Agent 与系统消息直接越过 (回复不会留在集合里);
 * 集合超过上限时直接推到其中最小那段连续值之后。
 */
export async function advance(core: Core, channel: string, cur: Cursor, seqs: number[]): Promise<Cursor> {
  let handled = cur.handled;
  const set = new Set([...cur.handledSet, ...seqs].filter((s) => s > handled));
  while (set.size > HANDLED_SET_MAX) {
    let end = Math.min(...set);
    while (set.has(end + 1)) end += 1;
    handled = end;
    for (const s of set) if (s <= end) set.delete(s);
  }
  for (let more = true; more; ) {
    const batch = await core.store.inChannel(channel, handled, SCAN_BATCH, true);
    more = batch.length === SCAN_BATCH;
    for (const ev of batch) {
      if (isHuman(ev) && !set.has(ev.seq)) {
        more = false;
        break;
      }
      handled = ev.seq;
      set.delete(ev.seq);
    }
  }
  return { handled, handledSet: [...set].filter((s) => s > handled).sort((a, b) => a - b) };
}

export const sameCursor = (a: Cursor, b: Cursor) => a.handled === b.handled && a.handledSet.join() === b.handledSet.join();

const STEP = /^\*\/(\d+)$/;
const NUM = /^\d+$/;
const MIN_S = 60;
const HOUR_S = 3600;
const pos = (n: number) => (Number.isFinite(n) && n > 0 ? n : undefined);

/** 定时表达式推算间隔秒数 (旧客户端只认 every): every 2h, 每 2 小时, 分钟或小时步进的 cron, 纯数字秒; 看不懂返回 undefined。 */
export function parseEvery(expr: string): number | undefined {
  const t = expr.trim();
  const plain = parseInterval(t);
  if (plain) return plain;
  const f = t.split(/\s+/);
  if (f.length !== 5 || !f.slice(2).every((x) => x === "*")) return undefined;
  const [mi = "", ho = ""] = f;
  const m = STEP.exec(mi);
  if (m && ho === "*") return pos(Number(m[1]) * MIN_S);
  const h = STEP.exec(ho);
  if (h && NUM.test(mi)) return pos(Number(h[1]) * HOUR_S);
  return undefined;
}
