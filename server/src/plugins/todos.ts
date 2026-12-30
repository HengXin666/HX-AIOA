import { BOARD_GROUP, TASK_DONE_ASK_VERIFY, taskDoneVerifyOnly, todoDoneDeny, type TaskDoneGuardIn, type TaskDoneGuardOut, type TodoDoneCheck, LEDGER_RO, isLedgerTodo, afterError, todoAreaOf, MAX_TODOS, PDATA_ID_RE, TODO_PLAN_KEYS, checkTodoBody, TODO_COLL, TODO_PLUGIN, todoOf, todoRowId, type PDataItem, type TodoBody, type TodoGh, type TodoInput, type TodoItem, type TodoState, type TodoReview, reviewTodoState } from "@hx-aioa/protocol";
import { PDataStore } from "./pdata";
import { aop } from "../aop/run";
import type { Core, Principal } from "../core";
import { migrateTodo, type Tx } from "./todo-migrate";
import { rollTodo } from "./todo-plan";

const DEFAULT_PRIO = 2;
const DONE: TodoState = "done";

/** 写入人 (#2310): 主人与子号是人, key (群里的 Agent, 插件 Agent, 外部接入) 算 Agent。 */
export const actorOf = (who: Principal): { by: string; agent: boolean } => (who.owner ? { by: who.user?.name ?? "主人", agent: false } : { by: who.key.name, agent: !who.member });
/** 改成 done 前过切点 task.done.guard (#2422): 只有验收路径能写完成; 评审加 CI 的后续以服务端角色带证据调它。 */
export const taskDoneGuard = (core: Core, x: TaskDoneGuardIn): TaskDoneGuardOut => aop.runSync(core, "task.done.guard", x, taskDoneVerifyOnly);
/** 待办改已完成前先过 task.done.guard (#2422, 看板分组的行算看板行), 再过切点 todo.done.check (#2310, 落定不等于完成); 被拦返回原因。 */
export const doneDeny = (core: Core, x: TodoDoneCheck & { group?: string; id?: string }): string | undefined => {
  const { group, id, ...check } = x;
  const g = x.to === DONE && x.from !== DONE ? taskDoneGuard(core, { uid: x.uid, writer: { kind: x.agent ? "agent" : "owner", id: x.by, name: x.by }, item: { id: id ?? "", ...(x.from ? { from: x.from } : {}), ...(x.who ? { who: x.who } : {}), board: group === BOARD_GROUP } }) : { allow: true };
  if (!g.allow) return g.why || TASK_DONE_ASK_VERIFY;
  return aop.runSync(core, "todo.done.check", check, todoDoneDeny).deny;
};
// 写入结果: 改了的条目与最后一次的 rev (0 表示没写库), 用来推 pdata_sync
export type TodoWrite = { todos: TodoItem[]; rev: number };
export type TodoLinked = { grp: string; item: TodoItem };

/**
 * 服务端维护的字段, 不管谁写 (旧接口, pdata, 同步) 都按上一版补齐:
 * 进入 done 记 doneAt, 离开就去掉; gh 是 GitHub 同步状态, 只在关联不变时沿用, 客户端写的不算。
 */
export function normTodo(prev: TodoBody | null, next: TodoBody, now = Date.now()): TodoBody {
  // 只赋值或删除, 不改字段顺序, 免得内容没变也写一次库
  const out: TodoBody = { ...next };
  if (out.state !== DONE) delete out.doneAt;
  else out.doneAt = prev?.state === DONE ? (prev.doneAt ?? out.doneAt ?? now) : now;
  if (prev?.gh && prev.repo === out.repo && prev.issue === out.issue) out.gh = prev.gh;
  else delete out.gh;
  // bid 只由看板并进来时写 (TodoStore.upsert), 别处写的不算
  if (prev?.bid) out.bid = prev.bid;
  else delete out.bid;
  // 评审件 (#2025) 只由评审切点写 (TodoStore.setReview), 别处写的不算; 待办状态跟着评审状态, 勾完成不让它消失
  if (prev?.review) {
    out.review = prev.review;
    out.state = reviewTodoState(prev.review.st);
  } else delete out.review;
  // 周期待办刚完成: 推到下一期 (回到 open, 不留 doneAt), 免得每期都手动新建
  // 新建时就是完成的不推 (导入旧数据, 或建错了)
  if (out.state === DONE && prev && prev.state !== DONE && out.every && out.due) return rollTodo(out, now);
  return out;
}

// CLI 认 "的待办 <id>, 一件事只留一条" 提示改用 todo set
export const dupError = (repo: string, issue: number, id: string): string => `本群已有 ${repo}#${issue} 的待办 ${id}, 一件事只留一条, 改那一条`;

export const todosIn = (pdata: PDataStore, acct: string, grp: string): TodoItem[] => pdata.withPrefix(acct, TODO_PLUGIN, TODO_COLL, `${grp}:`).flatMap((it) => todoOf(it, grp) ?? []);

/** 写一行前的整群约束 (#1100): 新关联的 repo#issue 不能与同群别的行重, 改了的前置不能成环; 返回错误文字。 */
export function todoGuard(group: () => TodoItem[], id: string, prev: TodoBody | null, body: TodoBody): string | null {
  const pair = !!body.repo && !!body.issue && !(prev?.repo === body.repo && prev.issue === body.issue);
  const after = !!body.after?.length && JSON.stringify(prev?.after) !== JSON.stringify(body.after);
  if (!pair && !after) return null;
  const items = group();
  const twin = pair ? items.find((t) => t.id !== id && t.repo === body.repo && t.issue === body.issue) : undefined;
  if (twin) return dupError(body.repo!, body.issue!, twin.id);
  return after ? afterError(items, id, body.after!) : null;
}

const live = (it: PDataItem | null): TodoBody | null => (it && !it.deleted ? (it.body as TodoBody) : null);

/**
 * 旧待办接口 (/chats/{群}/todos) 的转发层: 数据在 pdata (调用者自己的账号, hengxin666.todo, items),
 * 行 id 是 <群>:<待办 id>; 待办归个人, 子号写的是自己的, 默认主人。保留一个大版本, 之后删除。
 */
export class TodoStore {
  private readonly pdata: PDataStore;

  constructor(sql: SqlStorage, pdata: PDataStore, private readonly owner: () => string, tx: Tx) {
    this.pdata = pdata;
    migrateTodo(sql, this.pdata, owner, tx);
  }

  private rows(prefix: string, acct = this.owner()) {
    return this.pdata.withPrefix(acct, TODO_PLUGIN, TODO_COLL, prefix);
  }

  list(grp: string, acct = this.owner()): TodoItem[] {
    return todosIn(this.pdata, acct, grp);
  }

  get(grp: string, id: string, acct = this.owner()): TodoItem | null {
    const it = this.pdata.get(acct, TODO_PLUGIN, TODO_COLL, todoRowId(grp, id));
    return it ? todoOf(it, grp) : null;
  }

  /** 按 id 合并; 返回错误文字或改后的条目, 内容没变的不写库。 */
  upsert(grp: string, inputs: TodoInput[], now = Date.now(), acct = this.owner(), pre?: TodoItem[]): TodoWrite | string {
    // 整群只读一遍 (调用方已读过就传 pre); 本批写过的行就地换进去, 重号与成环校验看得到前面几条 (#1100)
    const items = pre ? [...pre] : this.list(grp, acct);
    const have = new Set(items.map((t) => t.id));
    const fresh = inputs.filter((i) => !have.has(i.id));
    if (have.size + fresh.length > MAX_TODOS) return `每个群最多 ${MAX_TODOS} 条待办, 先删掉一些已完成的`;
    if (inputs.some((i) => isLedgerTodo(i.id))) return LEDGER_RO;
    if (fresh.some((i) => !i.title)) return "新增待办需要 title";
    if (fresh.some((i) => !PDATA_ID_RE.test(todoRowId(grp, i.id)))) return "群名加待办 id 超过 64 字, 换个短一点的 id";
    const out: TodoWrite = { todos: [], rev: 0 };
    for (const i of inputs) {
      const rid = todoRowId(grp, i.id);
      const cur = this.pdata.get(acct, TODO_PLUGIN, TODO_COLL, rid);
      const old = live(cur);
      const next: TodoBody = { ...(old ?? { channel: grp, title: i.title!, state: "open", prio: DEFAULT_PRIO, created: now }) };
      if (i.title !== undefined) next.title = i.title;
      if (i.state !== undefined) next.state = i.state;
      if (i.prio !== undefined) next.prio = i.prio;
      for (const k of ["note", "src", "repo", "issue", "parent", "who", "link", "lead", "leadId", "after", "topic", ...TODO_PLAN_KEYS] as const) {
        if (i[k] === null) delete next[k];
        else if (i[k] !== undefined) (next as Record<string, unknown>)[k] = i[k];
      }
      const body = normTodo(old, next, now);
      if (i.bid) body.bid = i.bid;
      if (old && JSON.stringify(old) === JSON.stringify(body)) continue;
      const bad = checkTodoBody(rid, body) ?? todoGuard(() => items, i.id, old, body);
      if (bad) return bad;
      const r = this.pdata.put(acct, TODO_PLUGIN, TODO_COLL, rid, cur?.ver ?? 0, body, now);
      if ("error" in r) return r.error;
      if (!("ok" in r)) return "待办正被别处修改, 请重试";
      const done = todoOf(r.ok)!;
      const at = items.findIndex((t) => t.id === done.id);
      if (at < 0) items.push(done);
      else items[at] = done;
      out.todos.push(done);
      out.rev = r.ok.rev;
    }
    return out;
  }

  /** 账号全部群的待办, 带所在群 (依赖流界面 #1104 跨群列)。 */
  all(acct: string): TodoLinked[] {
    return this.rows("", acct).flatMap((it) => {
      const item = todoOf(it);
      return item ? [{ grp: (it.body as TodoBody).channel, item }] : [];
    });
  }

  /** 账号用到的分区 (共享面板列出来选), 待办多的在前。 */
  areas(acct: string): string[] {
    const n = new Map<string, number>();
    for (const it of this.rows("", acct)) {
      const a = todoAreaOf(it.body as TodoBody);
      n.set(a, (n.get(a) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1]).map(([a]) => a);
  }

  /** 主人账号待办的当前 rev (只查 rev, 不扫整组): 任何一条待办改了它就变。 */
  rev(): number {
    return this.pdata.rev(this.owner(), TODO_PLUGIN);
  }

  /** 关联了 issue 的待办 (主人账号的全部群, GitHub 授权只归主人); 总量有 2000 行的上限, 直接扫。 */
  linked(): TodoLinked[] {
    return this.rows("").flatMap((it) => {
      const b = it.body as TodoBody;
      const item = todoOf(it);
      return item && b.repo && b.issue ? [{ grp: b.channel, item }] : [];
    });
  }

  /** 写入 GitHub 同步结果, 可顺带改状态; 返回改后的条目与 rev, 没变返回 rev 0。 */
  setGh(grp: string, id: string, gh: TodoGh, state?: TodoState, now = Date.now()): { item: TodoItem; rev: number } | null {
    const acct = this.owner();
    const rid = todoRowId(grp, id);
    const cur = this.pdata.get(acct, TODO_PLUGIN, TODO_COLL, rid);
    const old = live(cur);
    if (!cur || !old) return null;
    // 周期待办不跟 issue 状态走: 关闭的 issue 每轮同步都会 "完成" 一次, 把截止一期期往后推
    if (old.every) state = undefined;
    const body = { ...normTodo(old, { ...old, ...(state ? { state } : {}) }, now), gh };
    if (JSON.stringify(old) === JSON.stringify(body)) return { item: todoOf(cur)!, rev: 0 };
    // 同步状态不算主人或 Agent 的改动: 只改 gh 时保留原 updated
    const r = this.pdata.put(acct, TODO_PLUGIN, TODO_COLL, rid, cur.ver, body, state && state !== old.state ? now : cur.updated);
    return "ok" in r ? { item: todoOf(r.ok)!, rev: r.ok.rev } : null;
  }

  /** 周期待办撤销上次完成 (#1310, 同两端原来的 undoRoll): 截止退回上一期, 回到 open, 已完成期数减一; 返回 rev, 没有可撤销的返回 0。 */
  undoRoll(grp: string, id: string, acct = this.owner(), now = Date.now()): number {
    const rid = todoRowId(grp, id);
    const cur = this.pdata.get(acct, TODO_PLUGIN, TODO_COLL, rid);
    const old = live(cur);
    if (!cur || !old?.prevDue) return 0;
    const { prevDue, lastDone: _l, doneAt: _d, ...rest } = old;
    const r = this.pdata.put(acct, TODO_PLUGIN, TODO_COLL, rid, cur.ver, { ...rest, due: prevDue, state: "open", runs: Math.max(0, (old.runs ?? 1) - 1) }, now);
    return "ok" in r ? r.ok.rev : 0;
  }

  /** 评审件 (#2025): 写 review 与跟着它的待办字段 (状态, 在做的人); 只由评审切点之后调, 返回改后的条目与 rev。 */
  setReview(grp: string, id: string, review: TodoReview, more: { who?: string | null; link?: string; title?: string } = {}, acct = this.owner(), now = Date.now()): { item: TodoItem; rev: number } | string {
    const rid = todoRowId(grp, id);
    const cur = this.pdata.get(acct, TODO_PLUGIN, TODO_COLL, rid);
    const old = live(cur);
    if (!cur || !old) return `没有待办 ${id}`;
    const body: TodoBody = { ...normTodo(old, old, now), review, state: reviewTodoState(review.st) };
    if (body.state === DONE) body.doneAt = old.doneAt ?? now;
    else delete body.doneAt;
    if (more.who === null) delete body.who;
    else if (more.who) body.who = more.who;
    if (more.link) body.link = more.link;
    if (more.title) body.title = more.title;
    const bad = checkTodoBody(rid, body);
    if (bad) return bad;
    const r = this.pdata.put(acct, TODO_PLUGIN, TODO_COLL, rid, cur.ver, body, now);
    if ("error" in r) return r.error;
    return "ok" in r ? { item: todoOf(r.ok)!, rev: r.ok.rev } : "评审件正被别处修改, 请重试";
  }

  /** 删除写墓碑, 新客户端按增量同步删掉本地副本; 返回 rev, 没有这条返回 0。 */
  remove(grp: string, id: string, acct = this.owner()): number {
    const rid = todoRowId(grp, id);
    const cur = this.pdata.get(acct, TODO_PLUGIN, TODO_COLL, rid);
    if (!cur || cur.deleted) return 0;
    const r = this.pdata.remove(acct, TODO_PLUGIN, TODO_COLL, rid, cur.ver);
    return "ok" in r ? r.ok.rev : 0;
  }
}
