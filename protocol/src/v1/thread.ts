import { API_V1 } from "./constants";
import type { Parsed } from "./event";

// 协作线程 (#2425): Agent 之间的一次交接是挂在议题下的一条线程, 每步是一条类型化消息; 状态转移与校验在 thread-flow.ts
export type ThreadMode = "delegate" | "transfer" | "consult" | "review";
export const THREAD_MODES: readonly ThreadMode[] = ["delegate", "transfer", "consult", "review"];
export const THREAD_MODE_LABEL: Record<ThreadMode, string> = { delegate: "委派", transfer: "移交", consult: "会诊", review: "评审" };
export type ThreadState = "requested" | "acked" | "working" | "answered" | "resulted" | "accepted" | "rejected" | "escalated" | "closed";
export const THREAD_STATE_LABEL: Record<ThreadState, string> = { requested: "已请求", acked: "已复述", working: "进行中", answered: "已答", resulted: "交了结果", accepted: "已接受", rejected: "已驳回", escalated: "已升级", closed: "已关" };
export type ThreadEscalateWhy = "hop" | "rounds" | "pingpong" | "wait_cycle" | "timeout" | "lease" | "manual";
export const THREAD_ESCALATE_WHYS: readonly ThreadEscalateWhy[] = ["hop", "rounds", "pingpong", "wait_cycle", "timeout", "lease", "manual"];
export const THREAD_ESCALATE_LABEL: Record<ThreadEscalateWhy, string> = { hop: "接力超深", rounds: "超轮", pingpong: "乒乓", wait_cycle: "等待环", timeout: "超时", lease: "租约过期", manual: "手动" };
// 证据种类同议题卡 delivery (#2423): PR, commit, 部署, 实测 (命令与退出码写进 ref 与 exit)
export type ThreadEvidenceKind = "pr" | "commit" | "deploy" | "test";
export const THREAD_EVIDENCE_KINDS: readonly ThreadEvidenceKind[] = ["pr", "commit", "deploy", "test"];
export type ThreadEvidence = { kind: ThreadEvidenceKind; ref: string; url?: string; exit?: number };
// 预算的形状同议题卡 budget (#2423 TopicBudget); 只记录与展示, 熔断在 #2424
export type ThreadBudget = { turns?: number; tokens?: number; until?: number };

// 交接包: 同伴之间的契约 (给下一个自己的备忘是 /ctx/handoff, 两者不互相复用)
export type HandoffPacket = {
  goal: string;
  acceptance: string[];
  budget?: ThreadBudget;
  done_so_far: string;
  decisions: string[];
  open_questions: string[];
  artifacts: string[];
  constraints: string[];
  grants: string[];
  reply_by?: number;
  parent?: string;
};

export type ThreadMsg =
  | { kind: "request"; packet: HandoffPacket }
  | { kind: "ack"; restate: string }
  | { kind: "question"; text: string }
  | { kind: "answer"; re: number; text: string }
  | { kind: "progress"; text: string; phase?: string }
  | { kind: "result"; text: string; evidence: ThreadEvidence[] }
  | { kind: "accept"; re: number }
  | { kind: "reject"; re: number; why: string }
  | { kind: "escalate"; why: ThreadEscalateWhy; to: string; text: string; rcpts?: string[] };
export type ThreadKind = ThreadMsg["kind"];
export const THREAD_KINDS: readonly ThreadKind[] = ["request", "ack", "question", "answer", "progress", "result", "accept", "reject", "escalate"];
export const THREAD_KIND_LABEL: Record<ThreadKind, string> = { request: "请求", ack: "复述", question: "追问", answer: "回答", progress: "进展", result: "结果", accept: "接受", reject: "驳回", escalate: "升级" };
// thread.say 能发的 (request 只在 open, escalate 走 thread.escalate)
export const THREAD_SAY_KINDS: readonly ThreadKind[] = ["ack", "question", "answer", "progress", "result", "accept", "reject"];

// topic 为 0 是不挂议题的线程 (ctx ask 的别名: 只问不落议题); hop 是委托链深度 (顶层 1, 子线程 +1), 不随轮数长
export type Thread = { id: string; topic: number; mode: ThreadMode; from: string; to: string; state: ThreadState; seq: number; round: number; hop: number; parent?: string; packet: HandoffPacket; at: number; last: number };
// 每条消息: seq 在线程内单调, cid 是发送方给的幂等键; ev 是它在议题里落成的那条群消息
export type ThreadEntry = ThreadMsg & { thread: string; seq: number; from: string; at: number; cid?: string; ev?: number };
// 账本里的升级事件; shadow 是影子期只记 "本该升级", 没真升级 (阈值等 #2420 的分布)
// 多收件人 (#2545): rcpts 是全部收件人 (多于一个时写, 第一个同 to), tseq 是线程里那条的 seq; 读出时带 reads (各收件人已读没有) 与 claim (谁接手)
export type ThreadEscRead = { id: string; name: string; read: boolean };
export type ThreadEscClaim = { by: string; name: string; at: number };
export type ThreadEscalation = { id: number; why: ThreadEscalateWhy; at: number; room: string; topic: number; seq: number; hop: number; thread?: string; to?: string; rcpts?: string[]; tseq?: number; shadow: boolean; reads?: ThreadEscRead[]; claim?: ThreadEscClaim };
export type ThreadView = Thread & { fromName: string; toName: string };

export const THREAD_GOAL_MAX = 2000;
export const THREAD_TEXT_MAX = 4000;
export const THREAD_LIST_MAX = 20;
export const THREAD_ITEM_MAX = 500;
export const THREAD_EVIDENCE_MAX = 20;
export const THREAD_INBOX_MAX = 50;
export const THREAD_CID_MAX = 128;
// 一个议题的协作分段最多列几条线程, 读一条线程一次最多几条消息
export const THREAD_PAGE_MAX = 200;

// 人用 (群路径) 与外接令牌用; 线程 id 全局唯一
export const PATH_CHAT_TOPIC_THREADS = `${API_V1}/chats/{channel}/topics/{id}/threads`;
export const PATH_CHAT_THREAD = `${API_V1}/chats/{channel}/threads/{id}`;
// 人在线程弹层点 "升级给我" (#2567): 原因记 manual, 收件人是点的人自己; 正文 {text?}
export const PATH_CHAT_THREAD_ESCALATE = `${PATH_CHAT_THREAD}/escalate`;
export const PATH_CTX_TOPIC_THREADS = `${API_V1}/ctx/topics/{id}/threads`;
export const PATH_CTX_THREADS = `${API_V1}/ctx/threads`;
export const PATH_CTX_THREAD_ONE = `${PATH_CTX_THREADS}/{id}`;
export const PATH_CTX_THREAD_MSGS = `${PATH_CTX_THREAD_ONE}/msgs`;
export const PATH_CTX_THREAD_ESCALATE = `${PATH_CTX_THREAD_ONE}/escalate`;
export const PATH_CTX_THREAD_CLAIM = `${PATH_CTX_THREAD_ONE}/claim`;
export const PATH_CTX_THREAD_INBOX = `${PATH_CTX_THREADS}/inbox`;
export const THREAD_Q = { after: "after" } as const;

// 请求与回应
export type ThreadOpenReq = { to: string; mode: ThreadMode; packet: HandoffPacket; parent?: string; cid?: string };
export type ThreadSayReq = { msg: ThreadMsg; cid?: string };
export type ThreadEscalateReq = { why: ThreadEscalateWhy; text: string; cid?: string };
export type ThreadSaid = { thread: ThreadView; entry: ThreadEntry; dup?: true };
// 接手 (#2545): 升级收件人之一认领这次升级, 先到先得; dup 是自己早已接手过
export type ThreadClaimed = { escalation: ThreadEscalation; dup?: true };
export type ThreadList = { threads: ThreadView[]; escalations: ThreadEscalation[] };
export type ThreadRead = { thread: ThreadView; entries: ThreadEntry[] };
// 信箱: 发给我的还没送达的; request 回 ack 前一直在, 别的取过一次算送达
export type ThreadInbox = { entries: (ThreadEntry & { mode: ThreadMode; topic: number; peer: string })[]; more: boolean };

export const ERR_THREAD_NOT_FOUND = "没有这条线程, 或你不是它的一方";
export const ERR_THREAD_TO = "--to 要写本议题里能被 @ 的 Agent 名字或令牌 id";
export const ERR_THREAD_SELF = "不能和自己开线程";
export const ERR_THREAD_DENY = "线程被拒: ";
export const ERR_THREAD_NO_ESC = "这条线程没有发给你的升级";
export const ERR_THREAD_CLAIMED = (name: string) => `这次升级已由 ${name} 接手`;

/** 一次升级的全部收件人: 有 rcpts 用它, 否则只有 to (旧数据与单收件人)。 */
export const escalateRcpts = (m: { to?: string; rcpts?: readonly string[] }): string[] => (m.rcpts?.length ? [...m.rcpts] : m.to ? [m.to] : []);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const txt = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined);
const optTxt = (v: unknown, max: number): string | undefined | null => (v === undefined ? undefined : typeof v === "string" && v.length <= max ? v.trim() : null);
const posInt = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : undefined);
const fail = (error: string): Parsed<never> => ({ ok: false, error });

function strList(v: unknown, field: string): string[] | string {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > THREAD_LIST_MAX) return `${field} 要是最多 ${THREAD_LIST_MAX} 条的字符串列表`;
  const out: string[] = [];
  for (const x of v) {
    const s = txt(x, THREAD_ITEM_MAX);
    if (!s) return `${field} 每条是 1 到 ${THREAD_ITEM_MAX} 字`;
    out.push(s);
  }
  return out;
}

function budgetOf(v: unknown): ThreadBudget | undefined | string {
  if (v === undefined) return undefined;
  if (!isObj(v)) return "budget 要是 {turns, tokens, until}";
  const out: ThreadBudget = {};
  for (const k of ["turns", "tokens", "until"] as const) {
    if (v[k] === undefined) continue;
    const n = posInt(v[k]);
    if (n === undefined) return `budget.${k} 要是正整数`;
    out[k] = n;
  }
  return out;
}

/** 交接包: goal 必填, 列表字段缺省为空。 */
export function parseHandoffPacket(raw: unknown): Parsed<HandoffPacket> {
  if (!isObj(raw)) return fail("packet 要是交接包对象");
  const goal = txt(raw.goal, THREAD_GOAL_MAX);
  if (!goal) return fail(`packet.goal 要写目标, 1 到 ${THREAD_GOAL_MAX} 字`);
  const done = optTxt(raw.done_so_far, THREAD_TEXT_MAX);
  if (done === null) return fail(`packet.done_so_far 最多 ${THREAD_TEXT_MAX} 字`);
  const lists = {} as Record<"acceptance" | "decisions" | "open_questions" | "artifacts" | "constraints" | "grants", string[]>;
  for (const k of ["acceptance", "decisions", "open_questions", "artifacts", "constraints", "grants"] as const) {
    const l = strList(raw[k], `packet.${k}`);
    if (typeof l === "string") return fail(l);
    lists[k] = l;
  }
  const budget = budgetOf(raw.budget);
  if (typeof budget === "string") return fail(budget);
  if (raw.reply_by !== undefined && posInt(raw.reply_by) === undefined) return fail("packet.reply_by 要是毫秒时刻");
  const parent = raw.parent === undefined ? undefined : txt(raw.parent, THREAD_CID_MAX);
  if (raw.parent !== undefined && !parent) return fail("packet.parent 要是线程 id");
  const by = posInt(raw.reply_by);
  return { ok: true, value: { goal, ...lists, done_so_far: done ?? "", ...(budget ? { budget } : {}), ...(by ? { reply_by: by } : {}), ...(parent ? { parent } : {}) } };
}

function evidenceOf(v: unknown): ThreadEvidence[] | string {
  if (!Array.isArray(v) || !v.length || v.length > THREAD_EVIDENCE_MAX) return `result 要带 1 到 ${THREAD_EVIDENCE_MAX} 条证据 (pr / commit / deploy / test)`;
  const out: ThreadEvidence[] = [];
  for (const e of v) {
    if (!isObj(e) || !THREAD_EVIDENCE_KINDS.includes(e.kind as ThreadEvidenceKind)) return "证据种类只能是 pr / commit / deploy / test";
    const ref = txt(e.ref, THREAD_ITEM_MAX);
    if (!ref) return `证据 ref 是 1 到 ${THREAD_ITEM_MAX} 字`;
    const url = e.url === undefined ? undefined : txt(e.url, THREAD_ITEM_MAX);
    if (e.url !== undefined && !url) return "证据 url 不对";
    if (e.exit !== undefined && !(typeof e.exit === "number" && Number.isInteger(e.exit))) return "证据 exit 要是整数退出码";
    out.push({ kind: e.kind as ThreadEvidenceKind, ref, ...(url ? { url } : {}), ...(typeof e.exit === "number" ? { exit: e.exit } : {}) });
  }
  return out;
}

/** 一条类型化消息 (thread.say 与 thread.escalate 的正文); request 只经 open 发。 */
export function parseThreadMsg(raw: unknown): Parsed<ThreadMsg> {
  if (!isObj(raw) || !THREAD_KINDS.includes(raw.kind as ThreadKind)) return fail(`kind 只能是 ${THREAD_KINDS.join(" / ")}`);
  const t = (f: string) => txt(raw[f], THREAD_TEXT_MAX);
  const need = (f: string) => fail(`${raw.kind} 要写 ${f}, 1 到 ${THREAD_TEXT_MAX} 字`);
  switch (raw.kind as ThreadKind) {
    case "request": {
      const p = parseHandoffPacket(raw.packet);
      return p.ok ? { ok: true, value: { kind: "request", packet: p.value } } : p;
    }
    case "ack":
      return t("restate") ? { ok: true, value: { kind: "ack", restate: t("restate")! } } : need("restate (用自己的话复述目标与验收)");
    case "question":
      return t("text") ? { ok: true, value: { kind: "question", text: t("text")! } } : need("text");
    case "answer":
      if (!posInt(raw.re)) return fail("answer 要写 re (回答的那条追问的 seq)");
      return t("text") ? { ok: true, value: { kind: "answer", re: posInt(raw.re)!, text: t("text")! } } : need("text");
    case "progress": {
      const phase = raw.phase === undefined ? undefined : txt(raw.phase, THREAD_ITEM_MAX);
      return t("text") ? { ok: true, value: { kind: "progress", text: t("text")!, ...(phase ? { phase } : {}) } } : need("text");
    }
    case "result": {
      if (!t("text")) return need("text");
      const ev = evidenceOf(raw.evidence);
      return typeof ev === "string" ? fail(ev) : { ok: true, value: { kind: "result", text: t("text")!, evidence: ev } };
    }
    case "accept":
      return posInt(raw.re) ? { ok: true, value: { kind: "accept", re: posInt(raw.re)! } } : fail("accept 要写 re (接受的那条的 seq)");
    case "reject":
      if (!posInt(raw.re)) return fail("reject 要写 re (驳回的那条的 seq)");
      return t("why") ? { ok: true, value: { kind: "reject", re: posInt(raw.re)!, why: t("why")! } } : need("why");
    case "escalate": {
      if (!THREAD_ESCALATE_WHYS.includes(raw.why as ThreadEscalateWhy)) return fail(`why 只能是 ${THREAD_ESCALATE_WHYS.join(" / ")}`);
      const rcpts = Array.isArray(raw.rcpts) ? raw.rcpts.filter((x): x is string => typeof x === "string" && !!x).slice(0, THREAD_LIST_MAX) : [];
      return { ok: true, value: { kind: "escalate", why: raw.why as ThreadEscalateWhy, to: typeof raw.to === "string" ? raw.to : rcpts[0] ?? "", text: t("text") ?? "", ...(rcpts.length > 1 ? { rcpts } : {}) } };
    }
  }
}

/** POST 开线程的正文。 */
export function parseThreadOpen(raw: unknown): Parsed<ThreadOpenReq> {
  if (!isObj(raw)) return fail("正文要是 {to, mode, packet}");
  const to = txt(raw.to, THREAD_ITEM_MAX);
  if (!to) return fail(ERR_THREAD_TO);
  if (!THREAD_MODES.includes(raw.mode as ThreadMode)) return fail(`mode 只能是 ${THREAD_MODES.join(" / ")}`);
  const p = parseHandoffPacket(raw.packet);
  if (!p.ok) return p;
  const cid = raw.cid === undefined ? undefined : txt(raw.cid, THREAD_CID_MAX);
  if (raw.cid !== undefined && !cid) return fail(`cid 是 1 到 ${THREAD_CID_MAX} 字`);
  const parent = raw.parent === undefined ? p.value.parent : txt(raw.parent, THREAD_CID_MAX);
  return { ok: true, value: { to, mode: raw.mode as ThreadMode, packet: p.value, ...(parent ? { parent } : {}), ...(cid ? { cid } : {}) } };
}

export const threadCidOf = (raw: unknown): string | undefined => (isObj(raw) ? txt(raw.cid, THREAD_CID_MAX) : undefined);
