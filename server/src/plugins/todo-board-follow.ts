import { AGENT_KIND_CAPS, BOARD_GROUP, BOARD_STALE_REASON, BRIDGE_REASON, CTX_BRIDGE_START_MS, MAX_TODO_NOTE, TODO_PLUGIN, boardFollowNote, boardItemOf, boardWhoIs, bridgeBusy, type BoardItem, type CtxGrant, type TodoInput, type TodoItem } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { aop } from "../aop/run";
import { liveBridges } from "../ctx/pool";
import type { GrantAdvices } from "../ctx/grant-points";
import { syncTodos } from "./api-todos";
import type { TodoSvc } from "./todo-svc";
import { topicReconcileOnRead } from "./todo-topic";
import { boardWritten } from "../converge/write";

// 任务面板的对账与跟随 (#1358): 待办插件自己的事, 数据在插件自己的 pdata 集合; 内核只在回合落定与读面板时过通用切点, 不再替它读写
const WHO_SPLIT = /[\s,，、;；/]+/;
type Settle = { grant: CtxGrant; state: "done" | "error"; reason: string; items: TodoItem[] };

/** todo.board.follow 的 core:board-follow (#1266): 回合停下的进行中改待验收 (#2422, 完成只由验收路径写), 出错的改挂起; 说明前面加一行原因, 原说明留着。 */
export const followCore = async ({ state, reason, items, now }: { state: "done" | "error"; reason: string; items: TodoItem[]; now: number }): Promise<{ inputs: TodoInput[] }> => ({
  inputs: items.map((t) => ({ id: t.id, state: state === "done" ? "needs_verify" : "hold", note: [boardFollowNote(state, reason, now), t.note ?? ""].filter(Boolean).join("\n").slice(0, MAX_TODO_NOTE) })),
});

// 刚落定的这把令牌: who 是它且进行中的活一组
function followGroup(rows: TodoItem[], g: CtxGrant, state: "done" | "error", reason: string): Settle | null {
  const items = rows.filter((t) => t.state === "doing" && boardWhoIs(t.who, g.name));
  return items.length ? { grant: g, state, reason, items } : null;
}

/**
 * 存量对账 (#16307): 进行中且 5 分钟内没人改过的活, who 里每个名字都是颁发人的桥接 Agent, 而它们都没有回合在跑或待报到, 就按上一回合定挂起原因;
 * who 里有不是桥接的名字 (看不到它跑没跑) 不动; 真在跑的不动; 已在跟随组里的不重复。
 */
function staleGroups(core: Core, uid: string, rows: TodoItem[], now: number, skip: ReadonlySet<string>): Settle[] {
  const doing = rows.filter((t) => t.state === "doing" && t.who && !skip.has(t.id) && now - (t.updated ?? 0) >= CTX_BRIDGE_START_MS);
  if (!doing.length || !core.ctx?.store) return [];
  const bridges = core.ctx.store.grants(uid).filter((g) => AGENT_KIND_CAPS[g.kind].bridged);
  const live = liveBridges(core, uid, now);
  const groups = new Map<string, Settle>();
  for (const t of doing) {
    const names = [...new Set(t.who!.split(WHO_SPLIT).map((w) => w.trim()).filter(Boolean))];
    const mine = names.map((n) => ({ n, gs: bridges.filter((g) => g.name === n) }));
    if (!mine.length || mine.some((x) => !x.gs.length)) continue;
    const ls = live.filter((x) => names.includes(x.g.name));
    if (ls.some((x) => bridgeBusy(x.b))) continue;
    const last = ls.sort((a, b) => b.b.lastActive - a.b.lastActive)[0];
    const grant = last?.g ?? mine[0]!.gs.sort((a, b) => b.expires - a.expires)[0]!;
    const v = !last ? { state: "error" as const, reason: BOARD_STALE_REASON.expired } : last.b.state === "error" ? { state: "error" as const, reason: last.b.reason || BOARD_STALE_REASON.failed } : last.b.state === "timeout" ? { state: "error" as const, reason: BRIDGE_REASON.stalled } : { state: "done" as const, reason: BOARD_STALE_REASON.idle };
    const k = `${grant.id}\n${v.reason}`;
    const gr = groups.get(k) ?? (groups.set(k, { grant, ...v, items: [] }), groups.get(k)!);
    gr.items.push(t);
  }
  return [...groups.values()];
}

const FOLLOW_BY = "core:board-follow";

/** 跟随与对账合成一次写: 各组过切点 todo.board.follow, 所有改动一批 upsert, 一次推同步; 返回改了的行 (跟随组的标题进回执)。 */
async function settle(core: Core, svc: TodoSvc, uid: string, rows: TodoItem[], groups: Settle[], now: number): Promise<TodoItem[]> {
  const inputs: TodoInput[] = [];
  for (const x of groups) inputs.push(...(await aop.run(core, "todo.board.follow", { ...x, now }, followCore)).inputs);
  if (!inputs.length) return [];
  const w = svc.todos.upsert(BOARD_GROUP, inputs, now, uid, rows);
  if (typeof w === "string") return (console.warn("任务面板跟随没写进去:", w), []);
  if (w.rev) syncTodos(core, BOARD_GROUP, w.rev, uid);
  boardWritten(core, FOLLOW_BY, rows, w.todos);
  return w.todos;
}

/** 回合落定: 刚落定的这把令牌名下进行中的活跟着改, 顺手对账颁发人面板上别人的存量假在做; 返回跟随改了的标题 (对账的不进这条回执)。 */
export async function boardSettled(core: Core, svc: TodoSvc, g: CtxGrant, state: "done" | "error", reason: string, now: number): Promise<string[]> {
  const rows = svc.todos.list(BOARD_GROUP, g.uid);
  const own = followGroup(rows, g, state, reason);
  const skip = new Set(own?.items.map((t) => t.id));
  const changed = await settle(core, svc, g.uid, rows, [...(own ? [own] : []), ...staleGroups(core, g.uid, rows, now, skip)], now);
  const ids = new Set(changed.map((t) => t.id));
  return (own?.items ?? []).filter((t) => ids.has(t.id)).map((t) => t.title);
}

/** 只对账 (读面板时): 返回改了的行。 */
export async function boardReconcile(core: Core, svc: TodoSvc, uid: string, now = Date.now()): Promise<TodoItem[]> {
  const rows = svc.todos.list(BOARD_GROUP, uid);
  return settle(core, svc, uid, rows, staleGroups(core, uid, rows, now, new Set()), now);
}

/** 待办插件挂在通用切点上的两层: 回合落定跟随 + 对账, 读面板前对账并把读到的行换成对账后的。 */
export const TODO_BOARD_ASPECTS: GrantAdvices<TodoSvc> = {
  "agent.turn.settled": async (svc, jp, next, ctx) => {
    const out = await next();
    const x = jp.input;
    const titles = await boardSettled(ctx.core(), svc, x.grant, x.state, x.reason, x.now).catch((e: unknown) => (console.warn("任务面板跟随回合失败:", e), [] as string[]));
    return { ...out, board: [...out.board, ...titles] };
  },
  "todo.board.read": async (svc, jp, next, ctx) => {
    const x = jp.input;
    // 议题已结 / 已点头的存量先跟上 (#30355), 再对账假在做
    const byTopic = await topicReconcileOnRead(ctx.core(), svc).catch((e: unknown) => (console.warn("待办跟议题存量对账失败:", e), [] as TodoItem[]));
    const stale = await boardReconcile(ctx.core(), svc, x.grant.uid).catch((e: unknown) => (console.warn("任务面板存量对账失败:", e), [] as TodoItem[]));
    const fixed = [...new Map([...byTopic, ...stale].map((t) => [t.id, t])).values()];
    if (!fixed.length) return next();
    const by = new Map(fixed.flatMap((t) => boardItemOf(t, x.grant.id) ?? []).map((b) => [`${b.leadId}:${b.id}`, b]));
    // 对账只改状态与说明, parent / after 用读时已换成活 id 的那份
    const swap = (b: BoardItem, f?: BoardItem): BoardItem => (f ? { ...f, ...(b.parent ? { parent: b.parent } : {}), ...(b.after ? { after: b.after } : {}) } : b);
    return next({ ...x, items: x.items.map((b) => swap(b, by.get(`${b.leadId}:${b.id}`))) });
  },
};
