import { BOARD_ALL_Q, BOARD_GROUP, BOARD_MINE_Q, BOARD_ROW_PREFIX, MAX_BOARD_BATCH, TODO_PLUGIN, boardItemOf, boardTodoId, boardTopLevel, parseBoardInput, type BoardList, type BoardWrite, type CtxGrant, type TodoInput } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { syncTodos } from "../plugins/api-todos";
import { todoSvc } from "../plugins/todo-svc";
import { doneDeny } from "../plugins/todos";
import { errCtxPermMissing } from "./constants";
import { aop } from "../aop/run";
import { bad } from "./read";
import { boardLinks } from "./board-parent";
import type { CtxReq } from "./route";

const ERR_TODO_OFF = "颁发人没有启用点子待办插件, 看板用不了";

function need(g: CtxGrant, perm: "read" | "send"): void {
  if (!g.perms.includes(perm)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(perm));
}

function store(core: Core, g: CtxGrant) {
  if (!core.kernel.isEnabled(g.uid, TODO_PLUGIN)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_TODO_OFF);
  return todoSvc(core).todos;
}

function board(core: Core, g: CtxGrant) {
  const rows = store(core, g).list(BOARD_GROUP, g.uid);
  const byId = new Map(rows.map((t) => [t.id, t]));
  return rows.flatMap((t) => boardItemOf(t, g.id, byId) ?? []);
}

/** GET /ctx/board[?mine=1][&all=1] (#1062): 要 read; 读颁发人的看板, 各派活方的活都能看, mine 只看自己那组; 默认只列顶层, all 连子项一起列。切点 todo.board.read (待办插件在这层先对账, #1358)。 */
export async function boardRead(c: CtxReq): Promise<Response> {
  need(c.grant, "read");
  const q = c.url.searchParams;
  const full = board(c.core, c.grant);
  const shown = q.has(BOARD_ALL_Q) ? full : boardTopLevel(full);
  const items = q.has(BOARD_MINE_Q) ? shown.filter((x) => x.mine) : shown;
  const out = await aop.run(c.core, "todo.board.read", { grant: c.grant, items }, async (x) => ({ items: x.items }));
  return json({ items: out.items } satisfies BoardList);
}

/** 盖章: 行 id 加派活方前缀, 派活方名字与令牌 id 由服务端写, Agent 写不了别人那组。 */
export const stamp = (g: CtxGrant, i: TodoInput): TodoInput => ({ ...i, id: boardTodoId(g.id, i.id), lead: g.name, leadId: g.id });

type Todos = ReturnType<typeof store>;
// 并到别的行时只带派活方管的几项, 标题与说明归那条原来的写入方 (#1100)
const MERGE_KEYS = ["state", "who", "link", "lead", "leadId", "after", "parent", "topic"] as const;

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
  const linked = boardLinks(rows, c.grant, out.inputs.map((i) => merged(rows, c.grant, i)));
  if (typeof linked === "string") throw new ApiFail(400, CODE_BAD_REQUEST, linked);
  // 落定不等于完成 (#2310 #2422): 改 done 过 task.done.guard (外接令牌默认不放行, 写 needs_verify 附 PR 链接) 与 todo.done.check
  for (const l of linked) {
    const prev = rows.find((t) => t.id === l.id);
    const deny = doneDeny(c.core, { uid: c.grant.uid, group: BOARD_GROUP, id: l.id, by: c.grant.name, agent: true, from: prev?.state, to: l.state, who: l.who === undefined ? prev?.who : (l.who ?? undefined) });
    if (deny) throw new ApiFail(403, CODE_FORBIDDEN, deny);
  }
  const w = todos.upsert(BOARD_GROUP, linked, Date.now(), c.grant.uid, rows);
  if (typeof w === "string") throw new ApiFail(400, CODE_BAD_REQUEST, w);
  if (w.rev) syncTodos(c.core, BOARD_GROUP, w.rev, c.grant.uid);
  const byId = new Map(rows.map((t) => [t.id, t]));
  for (const t of w.todos) byId.set(t.id, t);
  return json({ items: w.todos.flatMap((t) => boardItemOf(t, c.grant.id, byId) ?? []) } satisfies BoardList);
}
