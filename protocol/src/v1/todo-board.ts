import { PATH_CTX } from "./ctx";
import { TODO_STATES, parseTodoInput, type TodoInput, type TodoItem, type TodoState } from "./plugin";

// 任务看板 (#1062): 调度方 Agent 经外接令牌把手头的活写进颁发人的待办, 两端按派活方分组; 已完成的留在板上等主人勾选清除
export const PATH_CTX_BOARD = `${PATH_CTX}/board`;
// 看板的活都放在待办插件自己的群下, 行 id 是 b.<令牌 id>.<活 id>, 各派活方互不覆盖
export const BOARD_GROUP = "plugin-todo";
export const BOARD_ROW_PREFIX = "b.";
export const MAX_BOARD_ID = 24;
export const MAX_BOARD_BATCH = 20;
// Agent 能写的状态: 待进行, 进行中, 挂起, 已完成; 清除只归主人
export const BOARD_STATES: readonly TodoState[] = TODO_STATES.filter((s) => s !== "dropped");
export const BOARD_MINE_Q = "mine";

export const boardTodoId = (leadId: string, id: string): string => `${BOARD_ROW_PREFIX}${leadId}.${id}`;
/** 看板行的活 id (去掉派活方前缀; 并进整理员 / App 那条的认 bid); 不是看板行返回 null。 */
export function boardLocalId(t: Pick<TodoItem, "id" | "leadId" | "bid">): string | null {
  if (t.bid && t.leadId) return t.bid;
  const p = t.leadId ? `${BOARD_ROW_PREFIX}${t.leadId}.` : "";
  return p && t.id.startsWith(p) ? t.id.slice(p.length) : null;
}

// 读到的一条: mine 是这条归读的这把令牌
export type BoardItem = Pick<TodoItem, "title" | "state" | "note" | "repo" | "issue" | "who" | "link" | "updated" | "doneAt" | "after"> & { id: string; lead: string; leadId: string; mine: boolean };
export type BoardList = { items: BoardItem[] };
export type BoardWrite = { items: unknown[] };

const BOARD_KEYS = ["id", "title", "state", "note", "repo", "issue", "who", "link", "after"] as const;
const ID_RE = new RegExp(`^[\\w-]{1,${MAX_BOARD_ID}}$`);

/** Agent 写的一条: 只收看板认的字段, 状态不能是放弃; id 是派活方自己的活 id, 落库前由服务端加前缀。 */
export function parseBoardInput(raw: unknown): TodoInput | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "每条必须是对象";
  const r = raw as Record<string, unknown>;
  const extra = Object.keys(r).find((k) => !(BOARD_KEYS as readonly string[]).includes(k));
  if (extra) return `不认识的字段 ${extra}, 只能写 ${BOARD_KEYS.join(", ")}`;
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return `id 只能是字母数字 _ -, 1 到 ${MAX_BOARD_ID} 字`;
  if (r.state !== undefined && !BOARD_STATES.includes(r.state as TodoState)) return `state 只能是 ${BOARD_STATES.join("/")}`;
  return parseTodoInput(r);
}

/** 待办行转成看板读到的样子; 不是看板行返回 null。 */
export function boardItemOf(t: TodoItem, reader: string): BoardItem | null {
  const id = boardLocalId(t);
  if (id === null || !t.lead || !t.leadId) return null;
  const { title, state, note, repo, issue, who, link, updated, doneAt, after } = t;
  return { id, title, state, lead: t.lead, leadId: t.leadId, mine: t.leadId === reader, updated, ...(note ? { note } : {}), ...(repo ? { repo } : {}), ...(issue ? { issue } : {}), ...(who ? { who } : {}), ...(link ? { link } : {}), ...(doneAt ? { doneAt } : {}), ...(after?.length ? { after } : {}) };
}

// 看板跟着回合 (#1266): 负责人的回合落定时它名下进行中的活改挂起, 说明前面写这一行
const FOLLOW_HEAD = { error: "执行失败", done: "回合已结束, 负责人已停, 待派活方确认收口或再派" } as const;
const WHO_SPLIT = /[\s,，、;；/]+/;
const hhmm = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(5, 16).replace("T", " ");
export const boardFollowNote = (state: "done" | "error", reason: string, now: number): string => `[${hhmm(now)}] ${FOLLOW_HEAD[state]}${state === "error" && reason ? `: ${reason}` : ""}`;
/** who 里点了这个名字 (who 可写多个, 逗号空格顿号分隔)。 */
export const boardWhoIs = (who: string | undefined, name: string): boolean => !!who && who.split(WHO_SPLIT).some((w) => w.trim() === name);

// 存量对账 (#16307): 进行中的活负责人都已停时写的原因
export const BOARD_STALE_REASON = {
  idle: "负责人空闲, 没有在跑的回合 (存量对账), 待派活方确认收口或再派",
  expired: "负责人的接入令牌已结束, 没人在执行 (存量对账), 换一位再派",
  failed: "负责人上一回合失败 (存量对账), 换一位再派",
} as const;
