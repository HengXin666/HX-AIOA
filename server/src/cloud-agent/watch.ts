import { CLOUD_AGENT_WATCH_STEPS_S, parseMsgCard, type CloudMessage, type MsgCard, type MsgCardState } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { PluginContext } from "../plugins/sdk/types";
import { notifyPluginGroup, runDelivery, runGoing, runKey, runShown } from "./notify";
import { collectRun, runNotice, runSettled } from "./render";
import type { CloudAgentService } from "./service";

const TIMER_WATCH = "cloud-agent:watch";
const SEC = 1000;

/**
 * 正在盯的消息: 一行一条, 只在登记, 退避, 结束时写, 和存着的一样不写 (#1043); 表第一次用到才建。桥接盯梢 (#681) 用同一张表的写法, 行形状自定。
 * sched 是纯排程字段 (#1350, 如 next, poll, tries): 只改它们时只记内存不写库, 闹钟仍是唤醒源; 休眠后库里那行的 next 旧了, 到点就当已到期。
 */
export class WatchStore<R extends { id: string; next: number }> {
  private ready = false;
  // 内存里的最新行 (含排程) 与库里那行去掉排程后的样子
  private readonly mem = new Map<string, R>();
  private readonly saved = new Map<string, string>();
  constructor(
    private readonly sql: SqlStorage,
    private readonly table: string,
    private readonly sched: readonly string[] = [],
  ) {}

  private init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.table} (id TEXT PRIMARY KEY, next INTEGER NOT NULL, body TEXT NOT NULL)`);
  }

  private core(w: R): string {
    if (!this.sched.length) return JSON.stringify(w);
    const rest: Record<string, unknown> = { ...w };
    for (const k of this.sched) delete rest[k];
    return JSON.stringify(rest);
  }

  list(): R[] {
    this.init();
    const rows = this.sql.exec<{ body: string }>(`SELECT body FROM ${this.table} ORDER BY next`).toArray().map((r) => JSON.parse(r.body) as R);
    if (!this.sched.length) return rows;
    for (const r of rows) if (!this.saved.has(r.id)) this.saved.set(r.id, this.core(r));
    return rows.map((r) => this.mem.get(r.id) ?? r).sort((a, b) => a.next - b.next);
  }

  put(w: R): void {
    this.init();
    if (this.sched.length) {
      this.mem.set(w.id, w);
      const core = this.core(w);
      const was = this.saved.get(w.id) ?? this.sql.exec<{ body: string }>(`SELECT body FROM ${this.table} WHERE id = ?`, w.id).toArray().map((r) => this.core(JSON.parse(r.body) as R))[0];
      if (was === core) return;
      this.saved.set(w.id, core);
    }
    this.sql.exec(`INSERT INTO ${this.table} (id, next, body) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET next = excluded.next, body = excluded.body WHERE next != excluded.next OR body != excluded.body`, w.id, w.next, JSON.stringify(w));
  }

  remove(id: string): boolean {
    this.init();
    this.mem.delete(id);
    this.saved.delete(id);
    return this.sql.exec(`DELETE FROM ${this.table} WHERE id = ?`, id).rowsWritten > 0;
  }

  purge(): number {
    this.init();
    this.mem.clear();
    this.saved.clear();
    return this.sql.exec(`DELETE FROM ${this.table}`).rowsWritten;
  }

  nextAt(): number | undefined {
    this.init();
    if (this.sched.length) return this.list()[0]?.next;
    return this.sql.exec<{ n: number | null }>(`SELECT MIN(next) AS n FROM ${this.table}`).one().n ?? undefined;
  }
}

/** 第 tries 次之后隔多久再查 (退避, 封顶在最后一档)。 */
export const stepOf = (tries: number, steps: readonly number[] = CLOUD_AGENT_WATCH_STEPS_S) => steps[Math.min(tries, steps.length - 1)]! * SEC;

// 上次排下的闹钟 (#1350): 最早到期没变且还在将来就不再去碰定时表; 闹钟到点时 (fire 开头) 调 rearmed 作废
const armed = new WeakMap<object, Map<string, number | undefined>>();
export const rearmed = (store: object): void => void armed.delete(store);

/** 闹钟设在表里最早到期的一行, 没有就清掉。 */
export async function rearm(store: WatchStore<{ id: string; next: number }>, ctx: PluginContext, timer = TIMER_WATCH, now = Date.now()): Promise<void> {
  const next = store.nextAt();
  const memo = armed.get(store) ?? armed.set(store, new Map()).get(store)!;
  if (memo.has(timer) && memo.get(timer) === next && (next === undefined || next > now)) return;
  memo.set(timer, next);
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
