import { turnTook, type MsgCard, type MsgCardFace, type MsgCardMedia, type MsgCardStep } from "./chat-ext";
import { digest, mdPlain, parseMd } from "./run-digest";

// 一回合一块 (切点 ui.chat.turn.run): 网关一回合送来几条都画成一块, 中间短话 / 状态句变过程行, 最后一段实质内容是答案; QQ 气泡与时间线两种外观共用
export const TURN_RUN_POINT = "ui.chat.turn.run";
// 没有结构且不到这么多字的一段算 "中间短话" (过程行), 不能当答案
export const RUN_INTERIM_CHARS = 80;
// 两件事隔这么久以上插一行 "N 分钟后"
export const RUN_GAP_MS = 5 * 60_000;
// 进行中只露最近几行过程 (间隔行不算), 更早的收成 "前面 N 条"
export const RUN_LIVE_SHOW = 4;
// "[工作中... 启动专家 代码审查]" "【处理中】" 这种整段是状态句
export const RUN_STATUS_RE = /^\s*[[【]\s*((?:工作中|处理中|正在|进行中|启动|排队|等待)[^\]】]*)[\]】]\s*$/;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// 等批准的请求: 只认标题与谁能批 (卡上的 ask 字段, 两端只画 "需要你在 Hark 里批准" + 看对话)
export type RunAsk = { title: string; who?: string };
export type RunCard = Pick<MsgCard, "state" | "parts"> & { face?: Pick<MsgCardFace, "at" | "end" | "live">; ask?: RunAsk | null };
export type RunLine = (
  | { kind: "say" | "status"; text: string }
  | { kind: "interim"; text: string; md: string }
  | { kind: "step"; step: MsgCardStep }
  | { kind: "ins"; by: string; text: string; seq?: number }
  | { kind: "note"; tone: "info" | "danger"; text: string }
  | { kind: "gap"; text: string }
) & { at: number };
export type RunAnswer = { text: string; at: number; gap: string; streaming: boolean; part: number };
export type TurnRunFold = {
  lines: RunLine[];
  nStep: number;
  nSay: number;
  nInterim: number;
  insBy: string[];
  tail: string[];
  media: MsgCardMedia[];
  answer: RunAnswer | null;
  live: string;
  ask: RunAsk | null;
  startAt: number | null;
  lastAt: number | null;
};

/** 一段能不能当答案: 有结构 (标题, 条目, 代码, 表格, 引用) 或纯文字够长。 */
export function runSubstantive(text: string): boolean {
  if (parseMd(text).some((b) => b.t !== "p")) return true;
  return mdPlain(text).length >= RUN_INTERIM_CHARS;
}

/** 间隔行: "10 分钟后" / "1 小时 5 分钟后"。 */
export function runGapText(ms: number): string {
  if (ms < HOUR) return `${Math.round(ms / MINUTE)} 分钟后`;
  const m = Math.round((ms % HOUR) / MINUTE);
  return `${Math.floor(ms / HOUR)} 小时${m ? ` ${m} 分钟` : ""}后`;
}

const statusText = (s: string) => s.replace(/\.{2,}|…+/g, " ").replace(/\s+/g, " ").trim();

/**
 * 切点 ui.chat.turn.run 的 core: 一张回合卡 -> 过程行 + 答案 (纯函数, 部件按网关原始顺序, 时间取部件与步骤上服务端盖的 at)。
 * 答案 = 最后一段实质内容 (进行中也取, 标 streaming); 落定后找不到就取最后一段正文。答案之前: 短话 say, 状态句 status, 长段 interim (只写摘要标题),
 * 步骤 step, 补充 ins (永远露出), 其它提示 note; 答案之后的短话进 tail; 隔 RUN_GAP_MS 以上插 gap。
 */
export function runOf(card: RunCard): TurnRunFold {
  const settled = card.state !== "going";
  const ps = card.parts;
  let ans = -1;
  for (let i = ps.length - 1; i >= 0 && ans < 0; i--) {
    const p = ps[i]!;
    if (p.type === "markdown" && runSubstantive(p.text)) ans = i;
  }
  if (ans < 0 && settled) ans = ps.map((p) => p.type).lastIndexOf("markdown");
  const lines: RunLine[] = [], tail: string[] = [], media: MsgCardMedia[] = [], insBy: string[] = [];
  let nStep = 0, nSay = 0, nInterim = 0;
  let prev: number | null = null, clock = card.face?.at ?? 0;
  const timeOf = (at: number | undefined) => (clock = at ?? clock);
  const push = (x: RunLine) => {
    if (prev !== null && x.at - prev >= RUN_GAP_MS) lines.push({ kind: "gap", text: runGapText(x.at - prev), at: x.at });
    lines.push(x);
    prev = x.at;
  };
  ps.forEach((p, i) => {
    const at = timeOf(p.at);
    if (i === ans) return;
    if (p.type === "markdown") {
      if (ans >= 0 && i > ans && !runSubstantive(p.text)) return void tail.push(mdPlain(p.text));
      const st = p.text.match(RUN_STATUS_RE);
      if (st) (push({ kind: "status", text: statusText(st[1]!), at }), nSay++);
      else if (runSubstantive(p.text)) (push({ kind: "interim", text: digest(p.text).title, md: p.text, at }), nInterim++);
      else (push({ kind: "say", text: mdPlain(p.text), at }), nSay++);
    } else if (p.type === "steps") for (const s of p.steps) (push({ kind: "step", step: s, at: s.at ?? at }), nStep++);
    else if (p.type === "note" && p.ins) {
      const by = p.by ?? "";
      if (by && !insBy.includes(by)) insBy.push(by);
      push({ kind: "ins", by, text: p.text, seq: p.ins, at });
    } else if (p.type === "note") push({ kind: "note", tone: p.tone, text: p.text, at });
    else if (p.type === "media") media.push(...p.media);
  });
  const a = ans >= 0 ? ps[ans] : undefined;
  let answer: RunAnswer | null = null;
  if (a?.type === "markdown") {
    const at = a.at ?? clock;
    answer = { text: a.text, at, gap: prev !== null && at - prev >= RUN_GAP_MS ? runGapText(at - prev) : "", streaming: !settled, part: ans };
  }
  const stamps = ps.flatMap((p) => (p.at === undefined ? [] : [p.at]));
  return {
    lines, nStep, nSay, nInterim, insBy, tail, media, answer,
    live: settled ? "" : (card.face?.live ?? ""),
    ask: settled ? null : (card.ask ?? null),
    startAt: card.face?.at ?? stamps[0] ?? null,
    lastAt: stamps.length ? Math.max(...stamps) : null,
  };
}

/** 收起后的一行: "已处理 5 步 · 2 条中间消息 · 中间回复 1 段 · 用时 14 分 33 秒 · 含 林 的补充"。 */
export function runSummary(r: Pick<TurnRunFold, "nStep" | "nSay" | "nInterim" | "insBy">, tookMs?: number): string {
  const bits: string[] = [];
  if (r.nStep) bits.push(`已处理 ${r.nStep} 步`);
  if (r.nSay) bits.push(`${r.nSay} 条中间消息`);
  if (r.nInterim) bits.push(`中间回复 ${r.nInterim} 段`);
  if (tookMs !== undefined) bits.push(`用时 ${turnTook(tookMs)}`);
  if (r.insBy.length) bits.push(`含 ${r.insBy.join(", ")} 的补充`);
  return bits.join(" · ");
}

/** 进行中露哪些行: 最近 RUN_LIVE_SHOW 行 (间隔行不算), from 起露, 前面收起 hidden 条; all 时全露。 */
export function runLiveWindow(lines: readonly Pick<RunLine, "kind">[], all = false): { from: number; hidden: number } {
  if (all) return { from: 0, hidden: 0 };
  let n = 0, from = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]!.kind !== "gap") n++;
    if (n > RUN_LIVE_SHOW) break;
    from = i;
  }
  while (from < lines.length && lines[from]!.kind === "gap") from++;
  return { from, hidden: lines.slice(0, from).filter((l) => l.kind !== "gap").length };
}

/** 卡里已送到的正文有没有 @ 我 (me 是显示名; 正文还没出来时不算, 不靠 mentions)。 */
export const cardAtMe = (card: Pick<MsgCard, "parts">, me: string): boolean => !!me && card.parts.some((p) => p.type === "markdown" && p.text.includes(`@${me}`));
