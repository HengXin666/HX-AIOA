import {
  digest,
  runLiveWindow,
  runOf,
  runSummary,
  TURN_RUN_POINT,
  turnRunSummary,
  turnRunView,
  turnStepKind,
  turnStepLines,
  type AnswerDigest,
  type MsgCard,
  type MsgCardMedia,
  type MsgCardStep,
  type RunLine,
  type TurnRunView,
  type TurnStepLine,
} from "@hx-aioa/protocol";

// 回合块的显示模型 (切点 ui.chat.turn.run 的网页 core, 设计 v5 turn 方案 A + multi 规则 1/2): 一张回合卡 -> 状态 (协议 turnRunView), 过程行 (协议 runOf: 中间短话, 状态句, 中间长回复, 步骤, 补充, 间隔),
// 答案与它的确定性摘要 (协议 digest); QQ 气泡与时间线两种排法共用, 这里只把两份协议结果拼成一份, 不另推规则
export const RUN_BLOCK_POINT = TURN_RUN_POINT;

export type RunItem =
  | { kind: "step"; line: TurnStepLine; at: number }
  | { kind: "say" | "status"; text: string; at: number }
  | { kind: "interim"; text: string; md: string; at: number }
  | { kind: "ins"; by: string; text: string; seq?: number; uid?: string; at: number }
  | { kind: "note"; tone: "info" | "danger"; text: string; at: number }
  | { kind: "gap"; text: string; at: number };
export type RunBlockAnswer = { text: string; digest: AnswerDigest; streaming: boolean; gap: string };
export type RunBlock = {
  view: TurnRunView;
  // 全部过程行 (时间顺序) 与此刻露出的那几行; 落定收起时 shown 只剩补充 (补充永远露出)
  items: RunItem[];
  shown: RunItem[];
  hidden: number;
  // 完成后收成一行; 出错全露; 进行中只露最近几行
  collapsed: boolean;
  summary: string;
  answer: RunBlockAnswer | null;
  media: MsgCardMedia[];
  tail: string[];
};

const stepLines = (steps: MsgCardStep[], at: number): RunItem[] => turnStepLines(steps).map((line) => ({ kind: "step", line, at: line.at ?? at }));

/** 过程行: runOf 的行原样, 连着的步骤经 turnStepLines 收拢 (读文件并成 "读取了 N 个文件"); 有待办清单时待办工具那步不进行 (同 turnRunView)。 */
export function runItems(card: MsgCard, lines: readonly RunLine[], plan: boolean): RunItem[] {
  const out: RunItem[] = [];
  let run: MsgCardStep[] = [], runAt = 0;
  const flush = () => (run.length && out.push(...stepLines(run, runAt)), (run = []));
  const uidOf = (seq?: number) => card.parts.find((p) => p.type === "note" && p.ins === seq && p.uid) as { uid?: string } | undefined;
  for (const l of lines) {
    if (l.kind === "step") {
      if (plan && turnStepKind(l.step) === "plan") continue;
      if (!run.length) runAt = l.at;
      run.push(l.step);
      continue;
    }
    flush();
    if (l.kind === "ins") {
      const uid = uidOf(l.seq)?.uid;
      out.push({ kind: "ins", by: l.by, text: l.text, at: l.at, ...(l.seq !== undefined ? { seq: l.seq } : {}), ...(uid ? { uid } : {}) });
    } else out.push(l);
  }
  flush();
  return out;
}

/**
 * 回合卡 -> 回合块 (纯函数)。all: 用户点开了 "前面 N 条" 或完成后的摘要行; me: 我的显示名 (答案 @ 我时摘要里那行优先); talk: 中途说的话不收。
 * 摘要行: "已处理 8 步 · 4/4 项 · 2 条中间消息 · 用时 4 分 45 秒 · 含 林 的补充" (步数与清单取 turnRunView, 中间消息取 runOf)。
 */
export function runBlock(card: MsgCard, opt: { all?: boolean; me?: string; talk?: boolean } = {}): RunBlock {
  const view = turnRunView(card, { all: true });
  const fold = runOf({ ...card, ask: card.ask ?? null });
  const items = runItems(card, fold.lines, view.plan?.src === "todo");
  const collapsed = view.collapsed && !opt.all;
  const win = view.phase === "error" || opt.all ? { from: 0, hidden: 0 } : runLiveWindow(items);
  // 补充永远露出; talk (一件事一张卡里) 时 Agent 中途说的话也永远露出 (那里聊天内容不收)
  const keep = (x: RunItem) => x.kind === "ins" || (!!opt.talk && (x.kind === "say" || x.kind === "interim"));
  const shown = items.filter((x, i) => (collapsed ? false : i >= win.from) || keep(x));
  const summary = [turnRunSummary(view.nStep, view.plan, undefined, []), runSummary({ nStep: 0, nSay: fold.nSay, nInterim: fold.nInterim, insBy: view.insBy }, view.took)].filter(Boolean).join(" · ");
  const a = fold.answer;
  const answer = a ? { text: a.text, digest: digest(a.text, opt.me ? { me: opt.me } : {}), streaming: a.streaming, gap: a.gap } : null;
  const hidden = collapsed ? 0 : items.slice(0, win.from).filter((x) => x.kind !== "gap" && !keep(x)).length;
  return { view, items, shown, hidden, collapsed, summary, answer, media: fold.media, tail: fold.tail };
}
