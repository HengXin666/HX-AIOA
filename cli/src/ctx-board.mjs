// hxaioa ctx board (#1062): 任务看板, 调度方 Agent 写自己手头的活, 主人在两端按派活方看, 已完成的由主人勾选清除
// 接口见 protocol/src/v1/todo-board.ts (服务端 server/src/ctx/board.ts):
//   GET  /api/v1/ctx/board[?mine=1]   要 read, 回 { items: [{ id, title, state, lead, leadId, mine, who?, link?, ... }] }
//   POST /api/v1/ctx/board {items}     要 send, 只写自己那组 (派活方按令牌盖章), 没有删除
import { ApiError } from "./http.mjs";
import { parseAfter } from "./todo.mjs";
import { PATH_CTX_BOARD as PATH_BOARD } from "./paths.gen.mjs";

// 来源 protocol/src/v1/todo-board.ts PATH_CTX_BOARD / BOARD_STATES
export { PATH_BOARD };
const STATES = ["open", "doing", "hold", "done"];
const LABEL = { open: "待进行", doing: "进行中", hold: "挂起", done: "已完成" };
const HINT = "用法: hxaioa ctx board [--mine] [--json] | ctx board set <id> [标题] [--state doing|done|open|hold] [--who 谁在做] [--link https://...] [--note 说明] [--repo o/r --issue N] [--after 同群待办 id,id]";
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

/** 给人读: 按派活方分组, 每组先在做后已完成; 自己那组标 (我)。 */
export function boardText(raw) {
  const items = (Array.isArray(raw) ? raw : []).filter((x) => x?.id && x?.title);
  if (!items.length) return "看板上还没有活";
  const groups = new Map();
  for (const x of items) groups.set(x.lead, [...(groups.get(x.lead) ?? []), x]);
  const line = (x) => `  ${x.state === "done" ? "[x]" : "[ ]"} ${x.id} ${x.title} · ${LABEL[x.state] ?? x.state}${x.who ? ` · ${x.who}` : ""}${x.link ? ` · ${x.link}` : ""}`;
  return [...groups]
    .map(([lead, xs]) => [`${lead}${xs[0].mine ? " (我)" : ""}: ${xs.filter((x) => x.state !== "done").length} 在做, ${xs.filter((x) => x.state === "done").length} 完成`, ...xs.sort((a, b) => Number(a.state === "done") - Number(b.state === "done")).map(line)].join("\n"))
    .join("\n");
}

/** set 的请求体: 只带给了的字段; 新活要标题由服务端判。 */
export function boardItem(v, [id, ...title]) {
  if (!id) throw new ApiError(0, `缺少活的 id\n${HINT}`);
  if (v.state !== undefined && !STATES.includes(v.state)) throw new ApiError(0, `--state 只能是 ${STATES.join("/")}`);
  const item = { id };
  if (title.length) item.title = title.join(" ");
  for (const k of ["state", "who", "link", "note", "repo"]) if (v[k] !== undefined) item[k] = v[k];
  if (v.issue !== undefined) item.issue = Number(v.issue);
  if (v.after !== undefined) item.after = parseAfter(v.after).length ? parseAfter(v.after) : null;
  return item;
}

export async function board(call, cfg, v, [sub, ...args]) {
  if (sub === "set") {
    const r = await call(cfg, "POST", PATH_BOARD, { items: [boardItem(v, args)] });
    if (v.json) return out(JSON.stringify(r ?? {}, null, 2));
    const x = r?.items?.[0];
    return out(x ? `已写进看板: ${x.id} ${x.title} · ${LABEL[x.state] ?? x.state}` : "内容没变, 看板不用更新");
  }
  if (sub) throw new ApiError(0, `未知的 ctx board ${sub}\n${HINT}`);
  const r = await call(cfg, "GET", `${PATH_BOARD}${v.mine ? "?mine=1" : ""}`);
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : boardText(r?.items));
}

export const BOARD_USAGE = `  hxaioa ctx board [--mine]            任务看板: 各派活方手头的活与已完成的 (要 read); --mine 只看自己那组
  hxaioa ctx board set <id> [标题] [--state doing|done] [--who 谁在做] [--link url] [--repo o/r --issue N] [--after id,id]
                                       写自己那组 (要 send), 同 id 再写就是更新; 带 repo+issue 而群里已有同号待办时并到那条上; --after 是先做完的同群待办 id; 已完成的由主人勾选清除, Agent 不删`;
