import type { Parsed } from "./event";
import { THREAD_ESCALATE_LABEL, THREAD_KIND_LABEL, THREAD_MODE_LABEL, type HandoffPacket, type Thread, type ThreadEntry, type ThreadKind, type ThreadMode, type ThreadMsg, type ThreadState } from "./thread";

// 协作线程的状态转移 (#2425): 谁 (发起方 from / 接收方 to) 在什么状态能发哪种消息, 发完到什么状态; 两端与服务端共用
type Side = "from" | "to";
type Rule = { by: readonly Side[]; in: readonly ThreadState[]; to: ThreadState };
const BOTH: readonly Side[] = ["from", "to"];
const FROM: readonly Side[] = ["from"];
const TO: readonly Side[] = ["to"];
const LIVE: readonly ThreadState[] = ["acked", "working", "answered", "rejected", "escalated"];

// 委派 / 移交 / 会诊: 接收方交结果, 发起方接受或驳回 (驳回后接收方可重交)
const WORK: Partial<Record<ThreadKind, Rule>> = {
  ack: { by: TO, in: ["requested"], to: "acked" },
  question: { by: BOTH, in: LIVE, to: "working" },
  answer: { by: BOTH, in: LIVE, to: "answered" },
  progress: { by: TO, in: LIVE, to: "working" },
  result: { by: TO, in: LIVE, to: "resulted" },
  accept: { by: FROM, in: ["resulted"], to: "accepted" },
  reject: { by: FROM, in: ["resulted"], to: "rejected" },
};
// 评审: 接收方只能接受或驳回带理由, 不交产物
const REVIEW: Partial<Record<ThreadKind, Rule>> = {
  ack: { by: TO, in: ["requested"], to: "acked" },
  question: { by: BOTH, in: ["acked", "working", "answered", "escalated"], to: "working" },
  answer: { by: BOTH, in: ["acked", "working", "answered", "escalated"], to: "answered" },
  progress: { by: TO, in: ["acked", "working", "answered", "escalated"], to: "working" },
  accept: { by: TO, in: ["acked", "working", "answered", "escalated"], to: "accepted" },
  reject: { by: TO, in: ["acked", "working", "answered", "escalated"], to: "rejected" },
};
export const THREAD_RULES: Record<ThreadMode, Partial<Record<ThreadKind, Rule>>> = { delegate: WORK, transfer: WORK, consult: WORK, review: REVIEW };
export const THREAD_DONE: readonly ThreadState[] = ["accepted", "closed"];

export const threadSide = (t: Pick<Thread, "from" | "to">, who: string): Side | null => (who === t.from ? "from" : who === t.to ? "to" : null);
/** 这条消息该送给谁: 另一方; 升级送给升级目标。 */
export const threadPeer = (t: Pick<Thread, "from" | "to">, by: string, msg: ThreadMsg): string => (msg.kind === "escalate" ? msg.to : by === t.from ? t.to : t.from);
export const threadOpen = (t: Pick<Thread, "state" | "mode">): boolean => !THREAD_DONE.includes(t.state) && !(t.mode === "review" && t.state === "rejected");

/** 发一条消息后线程的状态与轮数; 不合规给原因。轮数: 发起方在接收方之后再开口算新一轮。re 要指向线程里存在的那条。 */
export function threadStep(t: Thread, msg: ThreadMsg, by: string, lastBy: string | undefined, has: (seq: number) => ThreadKind | undefined): Parsed<{ state: ThreadState; round: number }> {
  const side = threadSide(t, by);
  const round = side === "from" && lastBy === t.to ? t.round + 1 : t.round;
  if (msg.kind === "escalate") return threadOpen(t) ? { ok: true, value: { state: "escalated", round } } : { ok: false, error: "线程已结束, 不能再升级" };
  if (!side) return { ok: false, error: "你不是这条线程的一方" };
  if (!threadOpen(t)) return { ok: false, error: `线程已${t.state === "accepted" ? "接受" : "结束"}, 不能再发` };
  const rule = THREAD_RULES[t.mode][msg.kind];
  if (!rule) return { ok: false, error: `${THREAD_MODE_LABEL[t.mode]}线程里不发 ${msg.kind}` };
  if (!rule.by.includes(side)) return { ok: false, error: `${msg.kind} 只能由${rule.by.includes("from") ? "发起方" : "接收方"}发` };
  if (!rule.in.includes(t.state)) return { ok: false, error: `线程在 ${t.state}, 这时不能发 ${msg.kind}` };
  if ("re" in msg) {
    const want: ThreadKind[] = msg.kind === "answer" ? ["question"] : t.mode === "review" ? ["request", "ack"] : ["result"];
    if (!want.includes(has(msg.re) as ThreadKind)) return { ok: false, error: `${msg.kind} 的 re 要指向一条 ${want.join(" / ")}` };
  }
  return { ok: true, value: { state: rule.to, round } };
}

const bullets = (title: string, l: readonly string[]) => (l.length ? [`${title}:`, ...l.map((x) => `- ${x}`)] : []);

/** 交接包的纯文字 (只陈述内容, 不带命令与指示): 群里那条消息与桥接转给云 Agent 的都是它。 */
export function renderPacket(p: HandoffPacket): string[] {
  return [
    `目标: ${p.goal}`,
    ...bullets("验收", p.acceptance),
    ...(p.done_so_far ? [`已做: ${p.done_so_far}`] : []),
    ...bullets("已定", p.decisions),
    ...bullets("待答", p.open_questions),
    ...bullets("产物", p.artifacts),
    ...bullets("约束", p.constraints),
    ...bullets("授权", p.grants),
    ...(p.reply_by ? [`回复时限: ${new Date(p.reply_by).toISOString()}`] : []),
  ];
}

/** 一条线程消息在议题里的正文: 抬头写线程, 模式, 种类与 seq, 正文是消息内容。 */
export function renderThreadEntry(t: Pick<Thread, "id" | "mode">, e: Pick<ThreadEntry, "seq"> & ThreadMsg): string {
  const head = `[协作 ${t.id} · ${THREAD_MODE_LABEL[t.mode]} · ${THREAD_KIND_LABEL[e.kind]} #${e.seq}]`;
  const body = ((): string[] => {
    switch (e.kind) {
      case "request":
        return renderPacket(e.packet);
      case "ack":
        return [`复述: ${e.restate}`];
      case "question":
      case "progress":
        return [e.text];
      case "answer":
        return [`回 #${e.re}: ${e.text}`];
      case "result":
        return [e.text, "证据:", ...e.evidence.map((v) => `- ${v.kind} ${v.ref}${v.url ? ` ${v.url}` : ""}${v.exit !== undefined ? ` (退出码 ${v.exit})` : ""}`)];
      case "accept":
        return [`接受 #${e.re}`];
      case "reject":
        return [`驳回 #${e.re}: ${e.why}`];
      case "escalate":
        return [`升级 (${THREAD_ESCALATE_LABEL[e.why]})${e.text ? `: ${e.text}` : ""}`];
    }
  })();
  return [head, ...body].join("\n");
}

/** 被接受的结果写回议题卡来龙去脉的一行。 */
export const threadWritebackLine = (t: Pick<Thread, "id" | "mode">, names: { from: string; to: string }, r: Extract<ThreadMsg, { kind: "result" }>): string =>
  `协作 ${t.id} (${THREAD_MODE_LABEL[t.mode]} ${names.from} → ${names.to}) 结论: ${r.text} 证据: ${r.evidence.map((v) => `${v.kind} ${v.url ?? v.ref}`).join(", ")}`;

export const HOP_OVERFLOW_TEXT = (max: number) => `接力超过 ${max} 层已停, 请改用协作线程`;
