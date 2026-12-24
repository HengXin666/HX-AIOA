import { CLOUD_AGENT_WATCH_STEPS_S, parseMsgCard, type CloudMessage, type MsgCard, type MsgCardState } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { PluginContext } from "../plugins/sdk/types";
import { notifyPluginGroup, runDelivery, runGoing, runKey, runShown } from "./notify";
import { collectRun, runNotice, runSettled } from "./render";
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

export type RunRow = NonNullable<ReturnType<CloudAgentService["sentOf"]>>;
export type HookSignal = { status: "done" | "error" | "interrupted"; error?: string; messageId?: string; preview?: string };

// 切点 hengxin666.cloud-agent.run.follow 的 core: 实现 (#685): 下次跟进的时刻, 不再跟返回 undefined
// 跟进只在开着回调时有: 回调前等推送, 每 5 分钟兜底查一次 (回调投递丢了时接住); 网关只回调首条回复, 落定后每分钟取一次接住后续消息, 10 分钟停
export function followNext(run: Pick<RunRow, "at" | "status" | "done_at">, now: number): number | undefined {
  if (now - run.at >= FOLLOW_MAX_MS) return undefined;
  if (run.status === "running") return Math.min(now + FOLLOW_STALE_MS, run.at + FOLLOW_MAX_MS);
  if ((run.done_at ?? now) + FOLLOW_AFTER_DONE_MS <= now) return undefined;
  return now + MIN;
}

const sameCard = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// 和存下来的一样过一遍宿主校验 (截断, 去空白), 才能逐字比较
const stored = (card: MsgCard): MsgCard => {
  const c = parseMsgCard(card);
  return typeof c === "string" ? card : c;
};
const scopeOf = (r: RunRow) => (r.account_id && r.project_id ? { accountId: r.account_id, projectId: r.project_id } : {});

/** 取这次发送所在会话的消息; 没有 Agent 也没有会话时取不了, 返回空。 */
export async function runMessages(svc: CloudAgentService, r: RunRow): Promise<CloudMessage[]> {
  const scope = scopeOf(r);
  if (!r.agent_id && !scope.accountId) return [];
  return svc.messages(r.gateway, r.agent_id, scope);
}

/**
 * 重取整轮, 重画通知群里那张卡片 (同一个 key 原地换); 内容没变不写。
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
  const run = collectRun(list, r.message_id, hook?.messageId);
  const shown = runShown(core, svc.uid, r.message_id);
  const quote = r.text.slice(0, QUOTE_MAX);
  const base = { messages: run, who: r.agent_name || r.agent_id || "云端", quote, ask: r.text };
  const failed = hook && hook.status !== "done" ? hook : undefined;
  const finalBefore = r.status !== "running";
  let state: MsgCardState = "going";
  if (failed || (finalBefore && r.status !== "done")) state = "error";
  else if (finalBefore || (hook && (runSettled(run) || !run.length))) state = "done";
  else if (runSettled(run) && sameCard(shown?.card?.parts, stored(runNotice({ ...base, state: "going" }).card).parts)) state = "done";
  else if (opt.expired) state = "error";
  if (state === "going" && !run.length) return state;
  const error = failed ? hook!.error || (failed.status === "interrupted" ? "回复被中断" : "未知错误") : opt.expired && state === "error" ? TOO_LONG : r.error || undefined;
  const head = failed?.status === "interrupted" ? "回复被中断" : undefined;
  const out = runNotice({ ...base, state, ...(head ? { head } : {}), ...(state === "error" && error ? { error } : {}), ...(hook?.preview ? { fallback: hook.preview } : {}) });
  const ongoing = state === "going";
  if (!(shown && shown.text === out.text && sameCard(shown.card, stored(out.card)))) {
    const d = runDelivery(state, !finalBefore && !ongoing && !opt.expired);
    const link = { gateway: r.gateway, accountId: r.account_id ?? undefined, projectId: r.project_id ?? undefined };
    await notifyPluginGroup(core, svc.uid, out.text, d.route, link, { key: runKey(r.message_id), live: d.live, card: out.card });
  }
  if (!finalBefore && !ongoing && !opt.expired) {
    const status = failed ? failed.status : state === "done" ? "done" : "error";
    svc.finishRun(r.gateway, r.message_id, status, error, run[run.length - 1]?.id, now);
    // 没回调时由跟进落定: 等这条 ask 的外接令牌照样收到推送 (#1169); 回调那条路在 webhook 里推过
    if (!hook) core.ctx?.stream.ask(svc.uid, r.gateway, r.message_id, status, now);
  }
  return state;
}

/** 跟进一个账号在跟的发送: 同一会话只取一次消息; 返回下次最早的跟进时刻。 */
export async function followAccount(svc: CloudAgentService, core: Core, rows: RunRow[], now = Date.now()): Promise<number | undefined> {
  const lists = new Map<string, Promise<CloudMessage[]>>();
  let next: number | undefined;
  for (const r of rows) {
    const at = followNext(r, now);
    const expired = at === undefined && r.status === "running" && runGoing(runShown(core, svc.uid, r.message_id));
    if (at === undefined && !expired) continue;
    const key = `${r.gateway}|${r.account_id ?? ""}|${r.project_id ?? ""}|${r.agent_id}`;
    if (!lists.has(key)) lists.set(key, runMessages(svc, r));
    try {
      await syncRun(svc, core, r, { list: await lists.get(key)!, expired }, now);
    } catch (e) {
      console.error("云 Agent 跟进回复失败:", e);
    }
    if (at !== undefined) next = next === undefined ? at : Math.min(next, at);
  }
  return next;
}
