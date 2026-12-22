import { BOARD_GROUP, BOARD_MINE_Q, MAX_BOARD_BATCH, TODO_PLUGIN, boardItemOf, boardTodoId, parseBoardInput, type BoardList, type BoardWrite, type CtxGrant, type TodoInput } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { syncTodos } from "../plugins/api-todos";
import { todoSvc } from "../plugins/todo-svc";
import { errCtxPermMissing } from "./constants";
import { run } from "./grant-points";
import { bad } from "./read";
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
  const all = board(c.core, c.grant);
  const items = c.url.searchParams.has(BOARD_MINE_Q) ? all.filter((x) => x.mine) : all;
  const out = await run(c.core, "todo.board.read", { grant: c.grant, items }, async (x) => ({ items: x.items }));
  return json({ items: out.items } satisfies BoardList);
}

/** 盖章: 行 id 加派活方前缀, 派活方名字与令牌 id 由服务端写, Agent 写不了别人那组。 */
export const stamp = (g: CtxGrant, i: TodoInput): TodoInput => ({ ...i, id: boardTodoId(g.id, i.id), lead: g.name, leadId: g.id });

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
  const out = await run(c.core, "todo.board.write", { grant: c.grant, inputs: parsed }, async (x) => ({ inputs: x.inputs }));
  if (out.deny) throw new ApiFail(403, CODE_FORBIDDEN, out.deny);
  const own = boardTodoId(c.grant.id, "");
  if (out.inputs.some((x) => !x.id.startsWith(own))) throw new ApiFail(403, CODE_FORBIDDEN, "只能写自己那组");
  const w = todos.upsert(BOARD_GROUP, out.inputs, Date.now(), c.grant.uid);
  if (typeof w === "string") throw new ApiFail(400, CODE_BAD_REQUEST, w);
  if (w.rev) syncTodos(c.core, BOARD_GROUP, w.rev, c.grant.uid);
  return json({ items: w.todos.flatMap((t) => boardItemOf(t, c.grant.id) ?? []) } satisfies BoardList);
}
