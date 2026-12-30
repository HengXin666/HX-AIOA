// hxaioa ctx board (#1062): 任务看板, 调度方 Agent 写自己手头的活, 主人在两端按派活方看, 已完成的由主人勾选清除
// 接口见 protocol/src/v1/todo-board.ts (服务端 server/src/ctx/board.ts):
//   GET  /api/v1/ctx/board[?mine=1][&all=1]   要 read, 回 { items: [{ id, title, state, lead, leadId, mine, who?, link?, parent?, after?, ... }] }; 默认只列顶层
//   POST /api/v1/ctx/board {items}     要 send, 只写自己那组 (派活方按令牌盖章), 没有删除
import { ApiError } from "./http.mjs";
import { parseAfter } from "./todo.mjs";
import { PATH_CTX_BOARD as PATH_BOARD } from "./paths.gen.mjs";

// 来源 protocol/src/v1/todo-board.ts PATH_CTX_BOARD / BOARD_STATES
export { PATH_BOARD };
// needs_verify 待验收 (#2422): 停下后写它并 --link 附 PR; done 只有验收路径 (评审通过加 CI 绿, 或主人) 能写, Agent 写回 403
const STATES = ["open", "doing", "hold", "needs_verify", "done"];
const LABEL = { open: "待进行", doing: "进行中", hold: "挂起", needs_verify: "待验收", done: "已完成", dropped: "放弃" };
const HINT = "用法: hxaioa ctx board [--mine] [--all] [--json] | ctx board set <id> [标题] [--state doing|needs_verify|open|hold] [--who 谁在做] [--link https://...] [--note 说明] [--repo o/r --issue N] [--topic 议题id] [--after 同群待办 id,id] [--parent 父项 id, 给空串挂回顶层]";
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

/** 给人读: 按派活方分组, 每组先在做后已完成; 自己那组标 (我); 带 parent 的缩进列在父项下面。 */
export function boardText(raw) {
  const items = (Array.isArray(raw) ? raw : []).filter((x) => x?.id && x?.title);
  if (!items.length) return "看板上还没有活";
  const groups = new Map();
  for (const x of items) groups.set(x.lead, [...(groups.get(x.lead) ?? []), x]);
  const line = (x, pad) => `${pad}${x.state === "done" ? "[x]" : "[ ]"} ${x.id} ${x.title} · ${LABEL[x.state] ?? x.state}${x.who ? ` · ${x.who}` : ""}${x.topic ? ` · 议题#${x.topic}` : ""}${x.link ? ` · ${x.link}` : ""}${x.after?.length ? ` · after: ${x.after.join(",")}` : ""}`;
  const order = (xs) => xs.sort((a, b) => Number(a.state === "done") - Number(b.state === "done"));
  const tree = (xs) => {
    const ids = new Set(xs.map((x) => x.id));
    const kids = (p) => order(xs.filter((x) => (p === null ? !ids.has(x.parent) : x.parent === p)));
    const walk = (p, pad, seen) => kids(p).filter((x) => !seen.has(x.id)).flatMap((x) => (seen.add(x.id), [line(x, pad), ...walk(x.id, `${pad}  `, seen)]));
    return walk(null, "  ", new Set());
  };
  return [...groups]
    .map(([lead, xs]) => {
      const verify = xs.filter((x) => x.state === "needs_verify").length;
      return [`${lead}${xs[0].mine ? " (我)" : ""}: ${xs.filter((x) => x.state !== "done" && x.state !== "needs_verify").length} 在做, ${verify ? `${verify} 待验收, ` : ""}${xs.filter((x) => x.state === "done").length} 完成`, ...tree(xs)].join("\n");
    })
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
  if (v.topic !== undefined) item.topic = v.topic === "" ? null : Number(String(v.topic).replace(/^#/, ""));
  if (v.after !== undefined) item.after = parseAfter(v.after).length ? parseAfter(v.after) : null;
  if (v.parent !== undefined) item.parent = v.parent.trim() || null;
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
  const q = [v.mine ? "mine=1" : "", v.all ? "all=1" : ""].filter(Boolean).join("&");
  const r = await call(cfg, "GET", `${PATH_BOARD}${q ? `?${q}` : ""}`);
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : boardText(r?.items));
}

export const BOARD_USAGE = `  hxaioa ctx board [--mine] [--all]    任务看板: 各派活方手头的活与已完成的 (要 read); --mine 只看自己那组; 默认只列顶层, --all 连挂在父项下的一起列
  hxaioa ctx board set <id> [标题] [--state doing|needs_verify] [--who 谁在做] [--link url] [--repo o/r --issue N] [--topic 议题id] [--after id,id] [--parent id]
                                       写自己那组 (要 send), 同 id 再写就是更新; --topic 关联议题, 议题结单时自动改已完成, 主人点头同议题的评审件时挂起的改进行中; 带 repo+issue 而群里已有同号待办时并到那条上; --after 是先做完的同群待办 id; --parent 挂到自己那组的父项下, 给空串挂回顶层, 只给它不动别的字段; 做完写 needs_verify 并 --link 附 PR, 已完成只由验收 (评审通过加 CI 全绿, 或主人) 写, Agent 写 done 回 403; 已完成的由主人勾选清除, Agent 不删`;
