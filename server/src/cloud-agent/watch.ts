import { CLOUD_AGENT_WATCH_STEPS_S, parseMsgCard, type CloudMessage, type MsgCard, type MsgCardState } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { PluginContext } from "../plugins/sdk/types";
import { convKey, mergeRun, runPart, runSegs } from "./conv-card";
import { convShown, notifyPluginGroup, runDelivery, runGoing } from "./notify";
import { collectRun, runNotice, runSettled } from "./render";
import type { RunRow } from "./run-hub";
import type { CloudAgentService } from "./service";

const TIMER_WATCH = "cloud-agent:watch";
const SEC = 1000;

/**
 * 正在盯的消息 (#1367): 只在 DO 内存, 不写库; 实例回收后第一次读时由 seed 从源头 (开着的回合) 重新推出来。
 * 桥接盯梢 (#681) 用它, 行形状自定。
 */
export class WatchStore<R extends { id: string; next: number }> {
  private rows: Map<string, R> | null = null;

  constructor(private readonly seed: () => R[] = () => []) {}

  private all(): Map<string, R> {
    if (!this.rows) {
      this.rows = new Map();
      for (const r of this.seed()) this.rows.set(r.id, r);
    }
    return this.rows;
  }

  list(): R[] {
    return [...this.all().values()].sort((a, b) => a.next - b.next);
  }

  put(w: R): void {
    this.all().set(w.id, w);
  }

  remove(id: string): boolean {
    return this.all().delete(id);
  }

  nextAt(): number | undefined {
    return this.list()[0]?.next;
  }
}

// 盯梢与跟进的唤醒对齐到同一个 60 秒刻度 (DO 时长): 同一分钟到期的回合共用一次唤醒, 两个闹钟名也落在同一刻
export const WAKE_GRID_MS = 60_000;
// 刻度后这么短内的时刻算进这个刻度: 闹钟晚到几秒时按 now 加步长算出的下一次不被推到再下一分钟
const WAKE_SLACK_MS = 5_000;

/** 下次唤醒对齐到刻度: 向上取整 (最多晚 60 秒), 刚过刻度不到 WAKE_SLACK_MS 且仍在 now 之后的取这个刻度。 */
export function alignWake(t: number, now: number): number {
  const floor = Math.floor(t / WAKE_GRID_MS) * WAKE_GRID_MS;
  if (floor === t) return t;
  return t - floor <= WAKE_SLACK_MS && floor > now ? floor : floor + WAKE_GRID_MS;
}

/** 第 tries 次之后隔多久再查 (退避, 封顶在最后一档)。 */
export const stepOf = (tries: number, steps: readonly number[] = CLOUD_AGENT_WATCH_STEPS_S) => steps[Math.min(tries, steps.length - 1)]! * SEC;

/** 闹钟设在表里最早到期的一行, 没有就清掉 (软定时只改内存, 没变不重设闹钟, #1367)。 */
export async function rearm(store: WatchStore<{ id: string; next: number }>, ctx: PluginContext, timer = TIMER_WATCH): Promise<void> {
  const next = store.nextAt();
  if (next === undefined) await ctx.timers.clear(timer);
  else await ctx.timers.set(timer, next);
}

export const TIMER_FOLLOW = "cloud-agent:follow";
const MIN = 60 * SEC;
const QUOTE_MAX = 80;
export const FOLLOW_MAX_MS = 30 * MIN;
export const FOLLOW_AFTER_DONE_MS = 10 * MIN;
export const FOLLOW_STALE_MS = 5 * MIN;
const TOO_LONG = "超过 30 分钟还没回完";

export type { RunRow };
export type HookSignal = { status: "done" | "error" | "interrupted"; error?: string; messageId?: string; preview?: string };

// 切点 hengxin666.cloud-agent.run.follow 的 core: 实现 (#685): 下次跟进的时刻, 不再跟返回 undefined
// 跟进只在开着回调时有: 回调前等推送, 每 5 分钟兜底查一次 (回调投递丢了时接住); 网关只回调首条回复, 落定后每分钟取一次接住后续消息, 10 分钟停
// 逐条回调的网关 (pushed, #1700) 落定后后续回复都会回调, 不再跟: 没有挂起回合就不排下一次
export function followNext(run: Pick<RunRow, "at" | "status" | "doneAt" | "pushed">, now: number): number | undefined {
  if (now - run.at >= FOLLOW_MAX_MS) return undefined;
  if (run.status === "running") return Math.min(now + FOLLOW_STALE_MS, run.at + FOLLOW_MAX_MS);
  if (run.pushed) return undefined;
  if ((run.doneAt ?? now) + FOLLOW_AFTER_DONE_MS <= now) return undefined;
  return now + MIN;
}

const sameCard = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// 和存下来的一样过一遍宿主校验 (截断, 去空白), 才能逐字比较
const stored = (card: MsgCard): MsgCard => {
  const c = parseMsgCard(card);
  return typeof c === "string" ? card : c;
};
const scopeOf = (r: RunRow) => (r.accountId && r.projectId ? { accountId: r.accountId, projectId: r.projectId } : {});

/** 取这次发送所在会话的消息; 没有 Agent 也没有会话时取不了, 返回空。 */
export async function runMessages(svc: CloudAgentService, r: RunRow): Promise<CloudMessage[]> {
  const scope = scopeOf(r);
  if (!r.agentId && !scope.accountId) return [];
  return svc.messages(r.gateway, r.agentId, scope);
}

/**
 * 重取整轮, 重画通知群里这个会话那张卡 (#1835: 同一个 key 原地换, 这次发送续成一段, 落定记在卡尾); 内容没变不写。
 * 回调 (hook), 定时跟进与打开会话都走这里; 第一次落定才响, 进行中与落定后的补发只走长连。
 */
export async function syncRun(svc: CloudAgentService, core: Core, r: RunRow, opt: { hook?: HookSignal; list?: CloudMessage[]; expired?: boolean }, now = Date.now()): Promise<MsgCardState> {
  const hook = opt.hook;
  let list = opt.list;
  if (!list) {
    try {
      list = await runMessages(svc, r);
    } catch (e) {
      if (!hook) throw e;
      list = [];
    }
  }
  const run = collectRun(list, r.messageId, hook?.messageId);
  const conv = await convShown(core, svc.uid, r);
  const shown = runPart(conv?.card, r.messageId);
  const quote = r.text.slice(0, QUOTE_MAX);
  const base = { messages: run, who: r.agentName || r.agentId || "云端", quote, ask: r.text };
  const failed = hook && hook.status !== "done" ? hook : undefined;
  const finalBefore = r.status !== "running";
  let state: MsgCardState = "going";
  if (failed || (finalBefore && r.status !== "done")) state = "error";
  else if (finalBefore || (hook && (runSettled(run) || !run.length))) state = "done";
  else if (runSettled(run) && sameCard(shown?.segs, stored({ state: "going", parts: [], segs: runSegs(runNotice({ ...base, state: "going" }).card, r.messageId) }).segs)) state = "done";
  else if (opt.expired) state = "error";
  if (state === "going" && !run.length) return state;
  const error = failed ? hook!.error || (failed.status === "interrupted" ? "回复被中断" : "未知错误") : opt.expired && state === "error" ? TOO_LONG : r.error || undefined;
  const head = failed?.status === "interrupted" ? "回复被中断" : undefined;
  const out = runNotice({ ...base, state, ...(head ? { head } : {}), ...(state === "error" && error ? { error } : {}), ...(hook?.preview ? { fallback: hook.preview } : {}) });
  const ongoing = state === "going";
  const card = mergeRun(conv?.card, r.messageId, out.card, { quote, ...(state === "error" && error ? { error } : {}), now });
  if (!(conv && conv.text === out.text && sameCard(conv.card, stored(card)))) {
    const d = runDelivery(state, !finalBefore && !ongoing && !opt.expired);
    const link = { gateway: r.gateway, accountId: r.accountId, projectId: r.projectId };
    await notifyPluginGroup(core, svc.uid, out.text, d.route, link, { key: convKey(r), live: d.live, card });
  }
  if (!finalBefore && !ongoing && !opt.expired) {
    const status = failed ? failed.status : state === "done" ? "done" : "error";
    await svc.finishRun(r.gateway, r.messageId, status, error, run[run.length - 1]?.id, now);
    // 没回调时由跟进落定: 等这条 ask 的外接令牌照样收到推送 (#1169); 回调那条路在 webhook 里推过
    if (!hook) core.ctx?.stream.ask(svc.uid, r.gateway, r.messageId, status, now);
  }
  return state;
}

/** 跟进一个账号在跟的发送: 同一会话只取一次消息, 各会话同时取 (一次唤醒的墙钟约等于最慢的那次); 返回下次最早的跟进时刻。 */
export async function followAccount(svc: CloudAgentService, core: Core, rows: RunRow[], now = Date.now()): Promise<number | undefined> {
  const lists = new Map<string, Promise<CloudMessage[]>>();
  let next: number | undefined;
  const due: { r: RunRow; key: string; expired: boolean }[] = [];
  for (const r of rows) {
    const at = followNext(r, now);
    const expired = at === undefined && r.status === "running" && runGoing(await convShown(core, svc.uid, r), r.messageId);
    if (at === undefined && !expired) continue;
    const key = `${r.gateway}|${r.accountId ?? ""}|${r.projectId ?? ""}|${r.agentId}`;
    if (!lists.has(key)) lists.set(key, runMessages(svc, r));
    due.push({ r, key, expired });
    if (at !== undefined) next = next === undefined ? at : Math.min(next, at);
  }
  // 先全部发出再逐条落卡; 取不到的在落卡那步报
  for (const l of lists.values()) l.catch(() => undefined);
  for (const { r, key, expired } of due) {
    try {
      await syncRun(svc, core, r, { list: await lists.get(key)!, expired }, now);
    } catch (e) {
      console.error("云 Agent 跟进回复失败:", e);
    }
  }
  return next;
}
