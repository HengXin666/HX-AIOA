import { BOARD_GROUP, BOARD_STALE_REASON, BRIDGE_REASON, CTX_BRIDGE_START_MS, bridgeWorking, BOARD_MINE_Q, BOARD_ROW_PREFIX, MAX_BOARD_BATCH, MAX_TODO_NOTE, TODO_PLUGIN, boardItemOf, boardTodoId, boardFollowNote, boardWhoIs, parseBoardInput, type BoardList, type BoardWrite, type CtxGrant, type TodoInput, type TodoItem } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { syncTodos } from "../plugins/api-todos";
import { todoSvc } from "../plugins/todo-svc";
import { errCtxPermMissing } from "./constants";
import { aop } from "../aop/run";
import { bad } from "./read";
import { liveBridges } from "./pool";
import type { CtxReq } from "./route";

const ERR_TODO_OFF = "颁发人没有启用点子待办插件, 看板用不了";

function need(g: CtxGrant, perm: "read" | "send"): void {
  if (!g.perms.includes(perm)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(perm));
}

function store(core: Core, g: CtxGrant) {
  if (!core.kernel.isEnabled(g.uid, TODO_PLUGIN)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_TODO_OFF);
  return todoSvc(core).todos;
}

const board = (core: Core, g: CtxGrant) => store(core, g).list(BOARD_GROUP, g.uid).flatMap((t) => boardItemOf(t, g.id) ?? []);

/** GET /ctx/board[?mine=1] (#1062): 要 read; 读颁发人的看板, 各派活方的活都能看, mine 只看自己那组。切点 todo.board.read。 */
export async function boardRead(c: CtxReq): Promise<Response> {
  need(c.grant, "read");
  // 存量对账 (#16307): 读看板时顺手把负责人都已停的进行中挂起, 不加轮询
  await boardReconcile(c.core, c.grant.uid).catch((e: unknown) => console.warn("看板存量对账失败:", e));
  const all = board(c.core, c.grant);
  const items = c.url.searchParams.has(BOARD_MINE_Q) ? all.filter((x) => x.mine) : all;
  const out = await aop.run(c.core, "todo.board.read", { grant: c.grant, items }, async (x) => ({ items: x.items }));
  return json({ items: out.items } satisfies BoardList);
}

/** 盖章: 行 id 加派活方前缀, 派活方名字与令牌 id 由服务端写, Agent 写不了别人那组。 */
export const stamp = (g: CtxGrant, i: TodoInput): TodoInput => ({ ...i, id: boardTodoId(g.id, i.id), lead: g.name, leadId: g.id });

type Todos = ReturnType<typeof store>;
// 并到别的行时只带派活方管的几项, 标题与说明归那条原来的写入方 (#1100)
const MERGE_KEYS = ["state", "who", "link", "lead", "leadId", "after"] as const;

/**
 * 同一件事只留一条 (#1100): 已并过的按 bid 写回那条; 新活带 repo+issue 而群里已有整理员 / App 的同号行, 并到那条上记 bid;
 * 那条已由别的派活方在派就拒。
 */
function merged(rows: ReturnType<Todos["list"]>, g: CtxGrant, i: TodoInput): TodoInput {
  const bid = i.id.slice(boardTodoId(g.id, "").length);
  const hit = rows.find((t) => t.bid === bid && t.leadId === g.id);
  if (!hit && (rows.some((t) => t.id === i.id) || !i.repo || !i.issue)) return i;
  const t = hit ?? rows.find((x) => x.repo === i.repo && x.issue === i.issue && !x.id.startsWith(BOARD_ROW_PREFIX));
  if (!t) return i;
  if (t.leadId && t.leadId !== g.id) throw new ApiFail(409, CODE_CONFLICT, `这件事 (待办 ${t.id}) 已由 ${t.lead} 在派`);
  const out: TodoInput = { id: t.id, bid };
  for (const k of MERGE_KEYS) if (i[k] !== undefined) (out as Record<string, unknown>)[k] = i[k];
  return out;
}

/** POST /ctx/board {items} (#1062): 要 send; 只写自己那组, 没有删除 (清除只归主人)。切点 todo.board.write。 */
export async function boardWrite(c: CtxReq): Promise<Response> {
  const b = ((await readJson(c.req)) ?? {}) as Partial<BoardWrite>;
  need(c.grant, "send");
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > MAX_BOARD_BATCH) throw bad(`items 为 1 到 ${MAX_BOARD_BATCH} 条`);
  const parsed: TodoInput[] = [];
  for (const [i, r] of b.items.entries()) {
    const p = parseBoardInput(r);
    if (typeof p === "string") throw bad(`第 ${i + 1} 条: ${p}`);
    parsed.push(stamp(c.grant, p));
  }
  const todos = store(c.core, c.grant);
  const out = await aop.run(c.core, "todo.board.write", { grant: c.grant, inputs: parsed }, async (x) => ({ inputs: x.inputs }));
  if (out.deny) throw new ApiFail(403, CODE_FORBIDDEN, out.deny);
  const own = boardTodoId(c.grant.id, "");
  if (out.inputs.some((x) => !x.id.startsWith(own))) throw new ApiFail(403, CODE_FORBIDDEN, "只能写自己那组");
  // 一次请求只扫一遍本群 (每群至多 500 行), 并条与写入共用
  const rows = todos.list(BOARD_GROUP, c.grant.uid);
  const w = todos.upsert(BOARD_GROUP, out.inputs.map((i) => merged(rows, c.grant, i)), Date.now(), c.grant.uid, rows);
  if (typeof w === "string") throw new ApiFail(400, CODE_BAD_REQUEST, w);
  if (w.rev) syncTodos(c.core, BOARD_GROUP, w.rev, c.grant.uid);
  return json({ items: w.todos.flatMap((t) => boardItemOf(t, c.grant.id) ?? []) } satisfies BoardList);
}

/** todo.board.follow 的 core:board-follow (#1266): 进行中的改挂起, 说明前面加一行原因, 原说明留着。 */
export const followCore = async ({ state, reason, items, now }: { state: "done" | "error"; reason: string; items: TodoItem[]; now: number }): Promise<{ inputs: TodoInput[] }> => ({
  inputs: items.map((t) => ({ id: t.id, state: "hold", note: [boardFollowNote(state, reason, now), t.note ?? ""].filter(Boolean).join("\n").slice(0, MAX_TODO_NOTE) })),
});

/** 回合落定后看板跟着变 (#1266): 颁发人看板上 who 是它且进行中的活经切点 todo.board.follow 改写; 返回改了的标题。没启用待办或没有就什么也不做。 */
export async function boardFollow(core: Core, g: CtxGrant, state: "done" | "error", reason: string, now = Date.now()): Promise<string[]> {
  if (!core.kernel.isEnabled(g.uid, TODO_PLUGIN)) return [];
  const todos = todoSvc(core).todos;
  const rows = todos.list(BOARD_GROUP, g.uid);
  const items = rows.filter((t) => t.state === "doing" && boardWhoIs(t.who, g.name));
  if (!items.length) return [];
  const out = await aop.run(core, "todo.board.follow", { grant: g, state, reason, items, now }, followCore);
  if (!out.inputs.length) return [];
  const w = todos.upsert(BOARD_GROUP, out.inputs, now, g.uid, rows);
  if (typeof w === "string") return (console.warn("看板跟随回合没写进去:", w), []);
  if (w.rev) syncTodos(core, BOARD_GROUP, w.rev, g.uid);
  const ids = new Set(out.inputs.map((i) => i.id));
  return items.filter((t) => ids.has(t.id)).map((t) => t.title);
}

const BRIDGE_KIND = "cloud-user";
const WHO_SPLIT = /[\s,，、;；/]+/;

/**
 * 看板存量对账 (#16307): 进行中且 5 分钟内没人改过的活, who 里每个名字都是颁发人的桥接 Agent, 而它们都没有回合在跑或待报到,
 * 就经切点 todo.board.follow 改挂起并写原因 (上一回合失败的写失败原因, 令牌已结束的写已结束, 否则写已停)。
 * who 里有不是桥接的名字 (本地 / 外接 Agent, 看不到它跑没跑) 不动; 真在跑的不动。在读看板与任一回合落定时调, 不加轮询; 返回改了的标题。
 */
export async function boardReconcile(core: Core, uid: string, now = Date.now()): Promise<string[]> {
  if (!core.ctx?.store || !core.kernel.isEnabled(uid, TODO_PLUGIN)) return [];
  const todos = todoSvc(core).todos;
  const rows = todos.list(BOARD_GROUP, uid);
  const doing = rows.filter((t) => t.state === "doing" && t.who && now - (t.updated ?? 0) >= CTX_BRIDGE_START_MS);
  if (!doing.length) return [];
  const bridges = core.ctx.store.grants(uid).filter((g) => g.kind === BRIDGE_KIND);
  const live = liveBridges(core, uid, now);
  // 一组: 同一把代表令牌, 同一状态与原因, 一次切点
  const groups = new Map<string, { grant: CtxGrant; state: "done" | "error"; reason: string; items: TodoItem[] }>();
  for (const t of doing) {
    const names = [...new Set(t.who!.split(WHO_SPLIT).map((w) => w.trim()).filter(Boolean))];
    const mine = names.map((n) => ({ n, gs: bridges.filter((g) => g.name === n) }));
    if (!mine.length || mine.some((x) => !x.gs.length)) continue;
    const ls = live.filter((x) => names.includes(x.g.name));
    if (ls.some((x) => bridgeWorking(x.b))) continue;
    const last = ls.sort((a, b) => b.b.lastActive - a.b.lastActive)[0];
    const grant = last?.g ?? mine[0]!.gs.sort((a, b) => b.expires - a.expires)[0]!;
    const v = !last ? { state: "error" as const, reason: BOARD_STALE_REASON.expired } : last.b.state === "error" ? { state: "error" as const, reason: last.b.reason || BOARD_STALE_REASON.failed } : last.b.state === "timeout" ? { state: "error" as const, reason: BRIDGE_REASON.stalled } : { state: "done" as const, reason: BOARD_STALE_REASON.idle };
    const k = `${grant.id}\n${v.reason}`;
    const gr = groups.get(k) ?? (groups.set(k, { grant, ...v, items: [] }), groups.get(k)!);
    gr.items.push(t);
  }
  const inputs: TodoInput[] = [];
  for (const x of groups.values()) inputs.push(...(await aop.run(core, "todo.board.follow", { grant: x.grant, state: x.state, reason: x.reason, items: x.items, now }, followCore)).inputs);
  if (!inputs.length) return [];
  const w = todos.upsert(BOARD_GROUP, inputs, now, uid, rows);
  if (typeof w === "string") return (console.warn("看板存量对账没写进去:", w), []);
  if (w.rev) syncTodos(core, BOARD_GROUP, w.rev, uid);
  const ids = new Set(inputs.map((i) => i.id));
  return doing.filter((t) => ids.has(t.id)).map((t) => t.title);
}
