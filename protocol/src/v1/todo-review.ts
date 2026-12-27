// 评审件 (#2025, 决策包 #1818): 待办行上服务端维护的 review 字段; 状态表, 关键词与等级口径, 完整性门禁, 服务端与两端界面同一份
export const REVIEW_STATES = ["draft", "pending", "approved", "rejected"] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];
export const REVIEW_STATE_LABEL: Record<ReviewState, string> = { draft: "待出图", pending: "待评审", approved: "已点头", rejected: "已驳回" };
export const REVIEW_LEVELS = [1, 2, 3] as const;
export type ReviewLevel = (typeof REVIEW_LEVELS)[number];
// 等级口径 (决策包 5/5 草拟版, 主人 2026-12-27 点头时未改, 作已批准默认); 话里写了 L 几就照写
export const REVIEW_LEVEL_LABEL: Record<ReviewLevel, string> = { 1: "L1 文案样式", 2: "L2 单端一个界面", 3: "L3 跨端·新机制·动数据" };
export const REVIEW_DEFAULT_LEVEL: ReviewLevel = 2;
// 关键词表 (同上口径): 只认主人本人的话
export const REVIEW_KEYWORDS = ["评审", "给我看", "图例", "效果图", "定版", "截图再定", "先出图"] as const;
export const REVIEW_ART_REAL = "实截对齐真实 UI";
export const REVIEW_ART_SKETCH = "简易示意·非权威";
// 验收规矩 (补充 v2): 实现与批准图同视口 1:1 截图对照, 示意图不能当成品验收
export const REVIEW_RULE = "点头的是图: 实现合入后按同一视口截线上图, 与批准图 1:1 并排对照验收; 简易示意·非权威的图不能当成品样子验收";
export const REVIEW_NO_OWNER = "待指派";
export const MAX_REVIEW_ART = 8;
export const MAX_REVIEW_OPTS = 6;
export const MAX_REVIEW_FROM = 10;
export const MAX_REVIEW_LOG = 40;
export const MAX_REVIEW_TEXT = 500;

/** 一张图或提案本体: real 为真是对齐真实 UI 的实截, 为假是简易示意 (非权威)。 */
export type ReviewArt = { url: string; real: boolean; note?: string };
/** 一句原话: 所在群与 seq (点回原消息), 原文节选。 */
export type ReviewQuote = { room: string; seq: number; text: string; at: number };
export const REVIEW_CALLS = ["register", "quote", "submit", "resubmit", "approve", "reject", "retract", "assign"] as const;
export type ReviewCall = (typeof REVIEW_CALLS)[number];
/** 流转记录一行: 谁, 做了什么, 到哪个状态, 第几版; 驳回带理由, 重提带 diff。 */
export type ReviewLog = { at: number; by: string; call: ReviewCall; to: ReviewState; ver: number; why?: string; diff?: string };
/** 上一版 (重提时留着对比)。 */
export type ReviewPrev = { ver: number; art: ReviewArt[]; link?: string };
export type TodoReview = {
  st: ReviewState;
  lv: ReviewLevel;
  owner?: string;
  ver: number;
  art: ReviewArt[];
  opts: string[];
  link?: string;
  from: ReviewQuote[];
  log: ReviewLog[];
  prev?: ReviewPrev;
  // 给主人看的一句提醒 (如 "先合后审: PR 没等点头已合入, 去留待拍板"), 不影响流转
  flag?: string;
};
/** 交上来的内容: 只写要改的项; owner 换负责人。 */
export type ReviewPatch = { art?: ReviewArt[]; opts?: string[]; link?: string; owner?: string; flag?: string | null };

/** 一步怎么走: 从哪些状态, 到哪, 只能主人本人点, 要过完整性门禁, 要理由, 要 diff。 */
type Move = { from: readonly ReviewState[]; to: ReviewState | null; main?: boolean; gate?: boolean; why?: boolean; diff?: boolean };
export const REVIEW_MOVES: Record<Exclude<ReviewCall, "register">, Move> = {
  quote: { from: REVIEW_STATES, to: null },
  submit: { from: ["draft"], to: "pending", gate: true },
  resubmit: { from: ["rejected"], to: "pending", gate: true, diff: true },
  approve: { from: ["pending"], to: "approved", main: true },
  reject: { from: ["pending"], to: "rejected", main: true, why: true },
  retract: { from: ["pending"], to: "draft", why: true },
  assign: { from: ["draft", "pending", "rejected"], to: null },
};
export const REVIEW_CALL_LABEL: Record<ReviewCall, string> = { register: "登记", quote: "追加原话", submit: "提交评审", resubmit: "重新提交", approve: "点头", reject: "驳回", retract: "撤下", assign: "换负责人" };

const LEVEL_RE = /(?:^|[^A-Za-z0-9])[Ll]([123])(?![0-9])/;
const ISSUE_RE = /#(\d{2,6})\b/;

/** 主人的一句话命中评审关键词: 命中的词, 等级 (话里写了 L 几照写), 话里提到的 issue 号。 */
export function reviewHit(text: string): { kw: string; lv: ReviewLevel; issue?: number } | null {
  const kw = REVIEW_KEYWORDS.find((k) => text.includes(k));
  if (!kw) return null;
  const lv = Number(LEVEL_RE.exec(text)?.[1] ?? REVIEW_DEFAULT_LEVEL) as ReviewLevel;
  const issue = Number(ISSUE_RE.exec(text)?.[1] ?? 0);
  return { kw, lv, ...(issue ? { issue } : {}) };
}

const isUrl = (u: unknown): u is string => typeof u === "string" && /^https?:\/\/\S+$/.test(u) && u.length <= MAX_REVIEW_TEXT;

/** 完整性门禁: 进待评审前要有的东西, 缺哪项原样列出 (空数组 = 齐了)。 */
export function reviewMissing(r: TodoReview): string[] {
  const out: string[] = [];
  if (!r.art.length) out.push("图或提案本体");
  if (r.art.some((a) => !isUrl(a.url))) out.push("图要是能打开的 http(s) 链接");
  if (r.art.some((a) => typeof a.real !== "boolean")) out.push(`每张图标明 ${REVIEW_ART_REAL} 或 ${REVIEW_ART_SKETCH}`);
  if (!isUrl(r.link)) out.push("直接链接 (issue / PR / 评论)");
  if (!r.owner || r.owner === REVIEW_NO_OWNER) out.push("负责人");
  if (!r.opts.length) out.push("决策选项 (点头 / 驳回各会怎样)");
  return out;
}

/** 新登记的评审件: 待出图, 第 0 版, 绑第一句原话。 */
export function reviewNew(q: ReviewQuote, lv: ReviewLevel, by: string, owner?: string): TodoReview {
  return { st: "draft", lv, ...(owner ? { owner } : {}), ver: 0, art: [], opts: [], from: [q], log: [{ at: q.at, by, call: "register", to: "draft", ver: 0 }] };
}

/** 交上来的内容合进去 (不动状态); 取值不合法返回错误文字。 */
export function reviewPatch(r: TodoReview, p: ReviewPatch): TodoReview | string {
  const out: TodoReview = { ...r };
  if (p.art) {
    if (p.art.length > MAX_REVIEW_ART) return `图最多 ${MAX_REVIEW_ART} 张`;
    out.art = p.art.map((a) => ({ url: a.url, real: a.real, ...(a.note ? { note: a.note.slice(0, MAX_REVIEW_TEXT) } : {}) }));
  }
  if (p.opts) {
    if (p.opts.length > MAX_REVIEW_OPTS) return `决策选项最多 ${MAX_REVIEW_OPTS} 条`;
    out.opts = p.opts.map((o) => o.trim().slice(0, MAX_REVIEW_TEXT)).filter(Boolean);
  }
  if (p.link !== undefined) out.link = p.link;
  if (p.owner !== undefined) out.owner = p.owner.trim() || undefined;
  if (p.flag === null) delete out.flag;
  else if (p.flag !== undefined) out.flag = p.flag.slice(0, MAX_REVIEW_TEXT);
  return out;
}

export type ReviewStepIn = { review: TodoReview; call: Exclude<ReviewCall, "register">; by: string; main: boolean; now: number; why?: string; diff?: string; quote?: ReviewQuote; missing: string[] };

/** 状态表上走一步 (切点 review.transition 的 core:); 走不了返回原因。 */
export function reviewStep(x: ReviewStepIn): TodoReview | string {
  const m = REVIEW_MOVES[x.call];
  const r = x.review;
  if (!m.from.includes(r.st)) return `${REVIEW_STATE_LABEL[r.st]} 的评审件不能${REVIEW_CALL_LABEL[x.call]}`;
  if (m.main && !x.main) return `${REVIEW_CALL_LABEL[x.call]}只能主人本人在界面上点`;
  const why = x.why?.trim().slice(0, MAX_REVIEW_TEXT);
  const diff = x.diff?.trim().slice(0, MAX_REVIEW_TEXT);
  if (m.why && !why) return `${REVIEW_CALL_LABEL[x.call]}要写理由`;
  if (m.diff && !diff) return "重新提交要写这一版改了什么 (diff)";
  if (m.gate && x.missing.length) return `空壳不进待评审, 还缺: ${x.missing.join(", ")}`;
  const to = m.to ?? r.st;
  const ver = m.gate ? r.ver + 1 : r.ver;
  const log: ReviewLog = { at: x.now, by: x.by, call: x.call, to, ver, ...(why ? { why } : {}), ...(diff ? { diff } : {}) };
  const out: TodoReview = { ...r, st: to, ver, log: [...r.log, log].slice(-MAX_REVIEW_LOG) };
  if (x.call === "quote" && x.quote) out.from = [...r.from.filter((q) => q.seq !== x.quote!.seq), x.quote].slice(-MAX_REVIEW_FROM);
  return out;
}

/** 评审件的待办状态跟着走: 点头算完成, 其余都是没完成 (读过不消失)。 */
export const reviewTodoState = (st: ReviewState): "open" | "done" => (st === "approved" ? "done" : "open");
/** 驳回了几次。 */
export const reviewRejects = (r: TodoReview): number => r.log.filter((l) => l.call === "reject").length;
/** 最近一次驳回 (理由与版本)。 */
export const reviewLastReject = (r: TodoReview): ReviewLog | undefined => [...r.log].reverse().find((l) => l.call === "reject");

/** 存下来的 review 读回: 形状不对返回 null (当没有)。 */
export function reviewOf(raw: unknown): TodoReview | null {
  const r = raw as Partial<TodoReview> | null | undefined;
  if (!r || typeof r !== "object" || !(REVIEW_STATES as readonly unknown[]).includes(r.st) || !(REVIEW_LEVELS as readonly unknown[]).includes(r.lv)) return null;
  return { ...r, ver: Number(r.ver) || 0, art: Array.isArray(r.art) ? r.art : [], opts: Array.isArray(r.opts) ? r.opts : [], from: Array.isArray(r.from) ? r.from : [], log: Array.isArray(r.log) ? r.log : [] } as TodoReview;
}

/** 解析交上来的图: "url" 或 "url|实截" / "url|示意", 也收 {url, real}。 */
export function reviewArtOf(v: unknown): ReviewArt | null {
  if (v && typeof v === "object") {
    const a = v as Partial<ReviewArt>;
    return isUrl(a.url) && typeof a.real === "boolean" ? { url: a.url, real: a.real, ...(typeof a.note === "string" && a.note ? { note: a.note } : {}) } : null;
  }
  if (typeof v !== "string") return null;
  const [url, kind] = v.split("|").map((s) => s.trim());
  if (!isUrl(url)) return null;
  const real = kind === "实截" || kind === "real" ? true : kind === "示意" || kind === "sketch" ? false : undefined;
  return real === undefined ? ({ url } as ReviewArt) : { url, real };
}
