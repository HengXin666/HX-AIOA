// hxaioa ctx todos (#2149): 外接令牌读本群待办, 含看板上关联本群议题的活; 接口 GET /api/v1/ctx/todos?room=<群>[&topic=<议题>] (要 read, 服务端判范围)
import { ApiError } from "./http.mjs";
import { todoLine } from "./todo.mjs";
import { PATH_CTX_TODOS } from "./paths.gen.mjs";

const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const HINT = "用法: hxaioa ctx todos <群> [--topic 议题id] [--json] | ctx todos --topic 议题id";

/** 查询串: 给了议题时群可省 (服务端按议题定群)。 */
export function todosQuery(room, topic) {
  const t = topic === undefined ? undefined : String(topic).replace(/^(议题)?#/, "");
  if (t !== undefined && !/^\d+$/.test(t)) throw new ApiError(0, `--topic 要是议题 id\n${HINT}`);
  if (!room && t === undefined) throw new ApiError(0, `缺少群\n${HINT}`);
  const q = new URLSearchParams();
  if (room) q.set("room", room);
  if (t !== undefined) q.set("topic", t);
  return `${PATH_CTX_TODOS}?${q}`;
}

/** 给人读: 一行一条, 看板的活前面写派活方。 */
export function todosText(r) {
  const list = Array.isArray(r?.todos) ? r.todos : [];
  const head = r?.topic ? `议题#${r.topic} 关联待办` : `群 ${r?.room ?? ""} 待办`;
  if (!list.length) return `${head}: 没有`;
  return [`${head} ${list.length} 条:`, ...list.map((t) => `  ${t.lead ? `[${t.lead}] ` : ""}${todoLine(t)}`)].join("\n");
}

export async function todos(call, cfg, v, [room]) {
  const r = await call(cfg, "GET", todosQuery(room, v.topic));
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : todosText(r));
}

export const TODOS_USAGE = `  hxaioa ctx todos <群> [--topic 议题id]   本群待办 (要 read): 颁发人账号里这个群的待办, 加看板上关联本群议题的活; --topic 只看关联这个议题的 (可不写群); 议题结单时关联的自动改已完成`;
