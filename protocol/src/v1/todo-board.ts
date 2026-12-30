import { PATH_CTX } from "./ctx";
import { TODO_STATES, parseTodoInput, type TodoInput, type TodoItem, type TodoState } from "./plugin";

// 任务看板 (#1062): 调度方 Agent 经外接令牌把手头的活写进颁发人的待办, 两端按派活方分组; 已完成的留在板上等主人勾选清除
export const PATH_CTX_BOARD = `${PATH_CTX}/board`;
// 看板的活都放在待办插件自己的群下, 行 id 是 b.<令牌 id>.<活 id>, 各派活方互不覆盖
export const BOARD_GROUP = "plugin-todo";
export const BOARD_ROW_PREFIX = "b.";
export const MAX_BOARD_ID = 24;
export const MAX_BOARD_BATCH = 20;
// Agent 能写的状态: 待进行, 进行中, 挂起, 待验收, 已完成 (已完成要过 task.done.guard, Agent 默认不放行, #2422); 清除只归主人
export const BOARD_STATES: readonly TodoState[] = TODO_STATES.filter((s) => s !== "dropped");
export const BOARD_MINE_Q = "mine";
// 默认只列顶层, all 连挂在父项下的一起列 (各带 parent / after)
export const BOARD_ALL_Q = "all";
// 外接令牌读本群待办 (#2149): room 是群, topic 只要关联这个议题的; 回本群待办加关联到本群议题的看板行
export const PATH_CTX_TODOS = `${PATH_CTX}/todos`;
export const CTX_TODOS_Q = { room: "room", topic: "topic" } as const;
export type CtxTodoList = { room: string; topic?: number; todos: TodoItem[] };

export const boardTodoId = (leadId: string, id: string): string => `${BOARD_ROW_PREFIX}${leadId}.${id}`;
/** 看板行的活 id (去掉派活方前缀; 并进整理员 / App 那条的认 bid); 不是看板行返回 null。 */
export function boardLocalId(t: Pick<TodoItem, "id" | "leadId" | "bid">): string | null {
  if (t.bid && t.leadId) return t.bid;
  const p = t.leadId ? `${BOARD_ROW_PREFIX}${t.leadId}.` : "";
  return p && t.id.startsWith(p) ? t.id.slice(p.length) : null;
}

// 读到的一条: mine 是这条归读的这把令牌
export type BoardItem = Pick<TodoItem, "title" | "state" | "note" | "repo" | "issue" | "who" | "link" | "updated" | "doneAt" | "after" | "topic"> & { id: string; lead: string; leadId: string; mine: boolean; parent?: string };
export type BoardList = { items: BoardItem[] };
export type BoardWrite = { items: unknown[] };

const BOARD_KEYS = ["id", "title", "state", "note", "repo", "issue", "who", "link", "after", "parent", "topic"] as const;
const ID_RE = new RegExp(`^[\\w-]{1,${MAX_BOARD_ID}}$`);

/** Agent 写的一条: 只收看板认的字段, 状态不能是放弃; id 是派活方自己的活 id, 落库前由服务端加前缀。 */
export function parseBoardInput(raw: unknown): TodoInput | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "每条必须是对象";
  const r = raw as Record<string, unknown>;
  const extra = Object.keys(r).find((k) => !(BOARD_KEYS as readonly string[]).includes(k));
  if (extra) return `不认识的字段 ${extra}, 只能写 ${BOARD_KEYS.join(", ")}`;
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return `id 只能是字母数字 _ -, 1 到 ${MAX_BOARD_ID} 字`;
  if (r.state !== undefined && !BOARD_STATES.includes(r.state as TodoState)) return `state 只能是 ${BOARD_STATES.join("/")}`;
  if (r.parent !== undefined && r.parent !== null && !(typeof r.parent === "string" && ID_RE.test(r.parent))) return "parent 是你这组的活 id, 清掉写 null";
  if (r.parent === r.id) return "不能挂到自己下面";
  return parseTodoInput(r);
}

/** 存的全行 id 换回读到的活 id: 同一派活方的看板行 (含并进别条的) 换成活 id, 别的原样 (旧数据里的活 id 也原样)。 */
export function boardRefOf(ref: string, leadId: string, rows?: ReadonlyMap<string, TodoItem>): string {
  const t = rows?.get(ref);
  const local = t && t.leadId === leadId ? boardLocalId(t) : null;
  if (local !== null) return local;
  const p = boardTodoId(leadId, "");
  return ref.startsWith(p) ? ref.slice(p.length) : ref;
}

/** 待办行转成看板读到的样子; 不是看板行返回 null。rows 是同群全行 (按行 id), 给了才把 parent / after 换回活 id。 */
export function boardItemOf(t: TodoItem, reader: string, rows?: ReadonlyMap<string, TodoItem>): BoardItem | null {
  const id = boardLocalId(t);
  if (id === null || !t.lead || !t.leadId) return null;
  const { title, state, note, repo, issue, who, link, updated, doneAt, topic } = t;
  const lead = t.leadId;
  const after = t.after?.map((x) => boardRefOf(x, lead, rows));
  const parent = t.parent ? boardRefOf(t.parent, lead, rows) : undefined;
  return { id, title, state, lead: t.lead, leadId: lead, mine: lead === reader, updated, ...(note ? { note } : {}), ...(repo ? { repo } : {}), ...(issue ? { issue } : {}), ...(who ? { who } : {}), ...(link ? { link } : {}), ...(doneAt ? { doneAt } : {}), ...(topic ? { topic } : {}), ...(after?.length ? { after } : {}), ...(parent ? { parent } : {}) };
}

/** 默认只列顶层: 父项也在这份列表里 (同一派活方) 的不列。 */
export function boardTopLevel(items: BoardItem[]): BoardItem[] {
  const have = new Set(items.map((x) => `${x.leadId}:${x.id}`));
  return items.filter((x) => !x.parent || !have.has(`${x.leadId}:${x.parent}`));
}

// 看板跟着回合 (#1266): 负责人的回合落定时它名下进行中的活改待验收 (停下, #2422) 或挂起 (出错), 说明前面写这一行
const FOLLOW_HEAD = { error: "执行失败", done: "负责人已停下, 待验收: 评审通过且 CI 全绿自动记完成, 或主人手动勾" } as const;
const WHO_SPLIT = /[\s,，、;；/]+/;
const hhmm = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(5, 16).replace("T", " ");
export const boardFollowNote = (state: "done" | "error", reason: string, now: number): string => `[${hhmm(now)}] ${FOLLOW_HEAD[state]}${state === "error" && reason ? `: ${reason}` : ""}`;
/** who 里点了这个名字 (who 可写多个, 逗号空格顿号分隔)。 */
export const boardWhoIs = (who: string | undefined, name: string): boolean => !!who && who.split(WHO_SPLIT).some((w) => w.trim() === name);

// 存量对账 (#16307): 进行中的活负责人都已停时写的原因
export const BOARD_STALE_REASON = {
  idle: "负责人空闲, 没有在跑的回合 (存量对账), 待验收或再派",
  expired: "负责人的接入令牌已结束, 没人在执行 (存量对账), 换一位再派",
  failed: "负责人上一回合失败 (存量对账), 换一位再派",
} as const;

// 落定不等于完成 (#2310, 调研 D25): 待办改成已完成前过切点 todo.done.check; uid 待办所属账号, by 写入人名字, agent 是不是 Agent (人是主人或子号),
// from / to 前后状态, who 负责人
export type TodoDoneCheck = { uid: string; by: string; agent: boolean; from?: TodoState; to?: TodoState; who?: string };
export const TODO_DONE_SELF = "落定不等于完成: 你是这件事的负责人, 不能自己勾已完成; 报完成后等验收人 (派活方或主人) 勾, 可先改挂起并在说明写待验收";
/** todo.done.check 的 core: 人照常, 派活方照常; Agent 把没完成的改成已完成而负责人 (who) 里有它自己就拦下给原因。 */
export function todoDoneDeny(x: TodoDoneCheck): { deny?: string } {
  return x.agent && x.to === "done" && x.from !== "done" && boardWhoIs(x.who, x.by) ? { deny: TODO_DONE_SELF } : {};
}

// 任务状态 (#2422, issue 里叫 TaskState, 协议里这个名字已归 Agent 任务 constants.ts, 这里叫 TaskItemState): 回合落定 (Agent 停下) 与任务完成拆开; 绑了看板行或议题的开发任务停下后是 needs_verify, done 只有验收路径能写, 判据走同步切点 task.done.guard
// 纯问答回合没有看板行或议题, 不进待验收 (否则永远挂着), 回合卡只写已停下与落定原因
export type TaskItemState = TodoState;
export const TASK_ITEM_STATES: readonly TaskItemState[] = TODO_STATES;
// 写入人的种类: agent 外接令牌或群里的 Agent, review 评审节点, ci CI 结果, server 服务端角色 (系统迁移, 评审加 CI 的后续 core:board-done), owner 人在 App 里手动改 (主人或子号)
export const TASK_WRITER_KINDS = ["agent", "review", "ci", "server", "owner"] as const;
export type TaskWriterKind = (typeof TASK_WRITER_KINDS)[number];
export type TaskWriter = { kind: TaskWriterKind; id: string; name?: string };
// 哪些路径能写 done (core:verify-only 的口径, 也是给人看的说明)
export const TASK_DONE_WRITERS: Record<TaskWriterKind, string> = {
  agent: "不能写, 停下后写 needs_verify 并在 link 附 PR 链接",
  review: "评审节点通过且这个 PR 的 CI 全绿, 带证据 repo#pr@sha",
  ci: "评审节点通过且这个 PR 的 CI 全绿, 带证据 repo#pr@sha",
  server: "服务端角色: 系统迁移, 评审加 CI 的后续",
  owner: "人在 App 里手动改",
};
// 验收证据: review 是评审节点结论, checks 是这个 sha 上 GitHub check 的汇总
export type TaskDoneEvidence = { repo: string; pr: number; sha: string; review: "pass" | "fix"; checks: "green" | "red" | "pending" };
// 要改的那一条: board 是看板行 (派活方分组), 非看板的生活待办只沿用 "负责人不能勾自己的活"
export type TaskDoneItem = { id: string; from?: TaskItemState; who?: string; board: boolean; repo?: string; issue?: number; topic?: number };
export type TaskDoneGuardIn = { uid: string; writer: TaskWriter; item: TaskDoneItem; evidence?: TaskDoneEvidence };
export type TaskDoneGuardOut = { allow: boolean; why?: string };
export const TASK_DONE_ASK_VERIFY = "完成要由验收路径写, 请写 needs_verify 并附 PR 链接";
export const TASK_DONE_NO_EVIDENCE = "评审通过且 CI 全绿才能记完成, 证据不全";
export const taskEvidenceText = (e: Pick<TaskDoneEvidence, "repo" | "pr" | "sha">): string => `${e.repo}#${e.pr}@${e.sha.slice(0, 7)}`;
export const taskEvidencePass = (e: TaskDoneEvidence | undefined): boolean => !!e && e.review === "pass" && e.checks === "green";
/** task.done.guard 的 core:verify-only: 本来就是 done 或人 / 服务端写照常; 评审与 CI 要证据齐; Agent 写看板行一律不放行, 写生活待办只拦负责人勾自己的活。 */
export function taskDoneVerifyOnly(x: TaskDoneGuardIn): TaskDoneGuardOut {
  if (x.item.from === "done" || x.writer.kind === "owner" || x.writer.kind === "server") return { allow: true };
  if (x.writer.kind !== "agent") return taskEvidencePass(x.evidence) ? { allow: true } : { allow: false, why: TASK_DONE_NO_EVIDENCE };
  if (x.item.board) return { allow: false, why: TASK_DONE_ASK_VERIFY };
  return boardWhoIs(x.item.who, x.writer.name ?? x.writer.id) ? { allow: false, why: TODO_DONE_SELF } : { allow: true };
}

// 验收落定 (#2422, 切点 task.verify.settle): 评审节点给了结论或 CI 跑完后, 这个 PR 在 sha 上的验收结果; closes 是 PR 正文 Closes #N 的 issue 号
export type TaskVerifyIn = { uid: string; repo: string; pr: number; sha: string; review: TaskDoneEvidence["review"]; checks: TaskDoneEvidence["checks"]; closes: number[]; now: number };
// 代码托管读一个提交上 check 的汇总 (切点 vcs.checks.read): unknown 是读不到 (没授权, 出错), 按没跑完算
export const VCS_CHECKS = ["green", "red", "pending", "unknown"] as const;
export type VcsChecks = (typeof VCS_CHECKS)[number];
export const taskChecksOf = (c: VcsChecks): TaskDoneEvidence["checks"] => (c === "unknown" ? "pending" : c);
/** 看板行是这个 PR 的活: link 就是这个 PR, 或同仓库且 issue 在 PR 的 Closes 里。 */
export function taskRowOfPr(t: Pick<TodoItem, "link" | "repo" | "issue">, repo: string, pr: number, closes: readonly number[]): boolean {
  const url = `github.com/${repo}/pull/${pr}`.toLowerCase();
  const l = t.link?.toLowerCase() ?? "";
  const at = l.indexOf(url);
  if (at >= 0 && !/\d/.test(l.charAt(at + url.length))) return true;
  return !!t.repo && t.repo.toLowerCase() === repo.toLowerCase() && t.issue !== undefined && closes.includes(t.issue);
}
export const taskVerifyNote = (e: Pick<TaskDoneEvidence, "repo" | "pr" | "sha">, now: number): string => `[${hhmm(now)}] 验收通过: ${taskEvidenceText(e)} (评审通过, CI 全绿)`;
