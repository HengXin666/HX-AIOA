import { BINDING_STAGES, type Binding, type BindingStage } from "./binding";
import type { TodoItem, TodoState } from "./plugin";
import type { TopicStatus } from "./topic";

// 原话即待办 (#2259): 每条原话绑定读时现算成一条待办, 不落库; 状态跟落实阶段走, 不要 Agent 建或改
export const LEDGER_TODO_PREFIX = "ledger-";
export const LEDGER_TODO_AREA = "落实";
export const LEDGER_TITLE_MAX = 80;
export const LEDGER_RO = "这条待办由原话落实自动生成, 跟着 issue, PR, 合入, 部署, 实测走, 不用手动改";
export const LEDGER_STAGE_LABEL: Record<BindingStage, string> = { dispatched: "已派", started: "在做", pr: "有 PR", merged: "已合入", deployed: "已部署", verified: "已实测" };
// 原话里写了实测的, 部署后还要实测才算完成
const NEEDS_VERIFY_RE = /实测/;
const LEAD_MENTION_RE = /^(?:\s*@\S+)+\s*/;
const HTTPS_RE = /^https:\/\//;

export type LedgerLinked = { grp: string; item: TodoItem };
// 一条绑定读时要的旁证: 原话全文 (读不到为空), 关联议题的状态
export type LedgerSource = { binding: Binding; text: string; topic?: TopicStatus };

export const ledgerTodoId = (seq: number): string => `${LEDGER_TODO_PREFIX}${seq}`;
export const isLedgerTodo = (id: string): boolean => id.startsWith(LEDGER_TODO_PREFIX);

/** 完成判据: 到实测算完成; 原话没写实测的, 到部署就算完成。 */
export const ledgerDone = (stage: BindingStage, text: string): boolean => stage === "verified" || (stage === "deployed" && !NEEDS_VERIFY_RE.test(text));

/** 标题: 原话去掉开头的 @, 空白并成一个, 过长截断; 读不到原话写 原话 #seq。 */
export function ledgerTitle(text: string, seq: number): string {
  const t = text.replace(LEAD_MENTION_RE, "").replace(/\s+/g, " ").trim();
  if (!t) return `原话 #${seq}`;
  return t.length > LEDGER_TITLE_MAX ? `${t.slice(0, LEDGER_TITLE_MAX - 1)}…` : t;
}

/** 次行的关联: 议题, issue, PR 与当前阶段。 */
export function ledgerChips(b: Binding): string {
  const parts = [b.topic !== undefined ? `议题#${b.topic}` : "", b.issues.map((n) => `#${n}`).join(" "), b.prs.map((n) => `PR #${n}`).join(" "), LEDGER_STAGE_LABEL[b.stage]];
  return parts.filter(Boolean).join(" · ");
}

function stateOf(s: LedgerSource): TodoState {
  if (s.topic === "dropped") return "dropped";
  if (ledgerDone(s.binding.stage, s.text) || s.topic === "done") return "done";
  return BINDING_STAGES.indexOf(s.binding.stage) >= BINDING_STAGES.indexOf("started") ? "doing" : "open";
}

/** 一条绑定读成的待办: 群就是原话所在的群, src 指回原话, 议题结单 / 放弃也算完成 / 放弃 (同 #2149 的跟随)。 */
export function ledgerTodoOf(s: LedgerSource): LedgerLinked {
  const b = s.binding;
  const state = stateOf(s);
  const link = [...b.evidence].reverse().find((e) => HTTPS_RE.test(e.ref))?.ref;
  const item: TodoItem = {
    id: ledgerTodoId(b.seq),
    title: ledgerTitle(s.text, b.seq),
    state,
    prio: 2,
    src: b.seq,
    created: b.updatedAt,
    updated: b.updatedAt,
    area: LEDGER_TODO_AREA,
    lead: ledgerChips(b),
    ...(b.topic !== undefined ? { topic: b.topic } : {}),
    ...(b.agents.length ? { who: b.agents.join(", ") } : {}),
    ...(link ? { link } : {}),
    ...(state === "done" ? { doneAt: b.updatedAt } : {}),
  };
  return { grp: b.room, item };
}

/** 合并进手动待办时留下的原话待办: 同群已有手动行指着同一条原话 (src) 或同一个议题 (topic) 的不再出, 免得一件事两条。 */
export function ledgerKept(manual: readonly LedgerLinked[], derived: readonly LedgerLinked[]): LedgerLinked[] {
  const covered = new Set<string>();
  for (const { grp, item } of manual) {
    if (item.src !== undefined) covered.add(`${grp}\u0000s${item.src}`);
    if (item.topic !== undefined) covered.add(`${grp}\u0000t${item.topic}`);
  }
  return derived.filter(({ grp, item }) => !covered.has(`${grp}\u0000s${item.src}`) && !(item.topic !== undefined && covered.has(`${grp}\u0000t${item.topic}`)));
}
