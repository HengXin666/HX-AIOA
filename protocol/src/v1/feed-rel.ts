// 关联与依据 (#732, #731 方向 A): 一条挂在主人的哪件事上, 凭什么; 推送方给, 服务端只校验, 界面只画
// 强 / 弱不由推送方写, 由依据推出: 至少一条来自主人自己 (仓库, issue, 反馈) 是强, 只有原站是弱

/** 关联的事: project 是现有项目, idea 是 "点子待办" 群里记的点子。 */
export const FEED_REL_KINDS = ["project", "idea"] as const;
export type FeedRelKind = (typeof FEED_REL_KINDS)[number];
export const FEED_REL_KIND_TEXT: Record<FeedRelKind, string> = { project: "项目", idea: "点子" };

/** 依据出处: repo 你的仓库, issue 你的 issue, signal 你的反馈, src 原站。 */
export const FEED_BASIS_KINDS = ["repo", "issue", "signal", "src"] as const;
export type FeedBasisKind = (typeof FEED_BASIS_KINDS)[number];
export const FEED_BASIS_TEXT: Record<FeedBasisKind, string> = { repo: "你的仓库", issue: "你的 issue", signal: "你的反馈", src: "原站" };

export type FeedBasis = { kind: FeedBasisKind; label: string; text?: string; url?: string };
/** goal 是事的名字 (项目名或点子原话), area 是事里的子域, because 是一句为什么 (取代 why)。 */
export type FeedRel = { goal: string; kind: FeedRelKind; area?: string; because: string; basis: FeedBasis[] };
/** 父 Agent 给某件事的一句结论 (#704 总览), 同一件事取最新一条; 没有时组头用规则句。 */
export type FeedHead = { goal: string; text: string };

export const FEED_REL_STRENGTHS = ["strong", "weak"] as const;
export type FeedRelStrength = (typeof FEED_REL_STRENGTHS)[number];
export const FEED_REL_STRENGTH_TEXT: Record<FeedRelStrength, string> = { strong: "强", weak: "可能相关" };

export const MAX_FEED_BASIS = 4;
export const MAX_FEED_HEADS = 20;
const MAX_GOAL = 40;
const MAX_LABEL = 80;
const MAX_TEXT = 200;
const MAX_HEAD = 120;
const MAX_URL = 2000;
const URL_RE = /^https?:\/\//i;

/** 至少一条依据来自主人自己是强, 只有原站是弱。 */
export const feedRelStrength = (rel: Pick<FeedRel, "basis">): FeedRelStrength => (rel.basis.some((b) => b.kind !== "src") ? "strong" : "weak");

/** 胶囊上的 "依据 N"。 */
export const feedRelBasisLabel = (rel: Pick<FeedRel, "basis">): string => `依据 ${rel.basis.length}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const optOk = (v: unknown, max: number) => v === undefined || (typeof v === "string" && v.length <= max);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

function parseBasis(v: unknown, at: string): FeedBasis | string {
  if (!isObj(v) || !oneOf(FEED_BASIS_KINDS, v.kind)) return `${at}.kind 只能是 ${FEED_BASIS_KINDS.join(" / ")}`;
  const label = str(v.label, MAX_LABEL);
  if (!label) return `${at}.label 必填 (不超过 ${MAX_LABEL} 字)`;
  if (!optOk(v.text, MAX_TEXT)) return `${at}.text 不超过 ${MAX_TEXT} 字`;
  if (v.url !== undefined && !(typeof v.url === "string" && v.url.length <= MAX_URL && URL_RE.test(v.url))) return `${at}.url 需要 http(s) 链接`;
  const out: FeedBasis = { kind: v.kind, label };
  if (typeof v.text === "string" && v.text.trim()) out.text = v.text.trim();
  if (typeof v.url === "string") out.url = v.url;
  return out;
}

/** 条目的 rel: { goal, kind, area?, because, basis: 1 到 MAX_FEED_BASIS 条 }。 */
export function parseFeedRel(v: unknown, at: string): FeedRel | string {
  if (!isObj(v)) return `${at} 需要是对象`;
  const goal = str(v.goal, MAX_GOAL);
  if (!goal) return `${at}.goal 必填 (项目名或点子, 不超过 ${MAX_GOAL} 字)`;
  if (!oneOf(FEED_REL_KINDS, v.kind)) return `${at}.kind 只能是 ${FEED_REL_KINDS.join(" / ")}`;
  if (!optOk(v.area, MAX_GOAL)) return `${at}.area 不超过 ${MAX_GOAL} 字`;
  const because = str(v.because, MAX_TEXT);
  if (!because) return `${at}.because 必填 (一句为什么, 不超过 ${MAX_TEXT} 字)`;
  if (!Array.isArray(v.basis) || !v.basis.length || v.basis.length > MAX_FEED_BASIS) return `${at}.basis 需要 1 到 ${MAX_FEED_BASIS} 条依据`;
  const basis: FeedBasis[] = [];
  for (const [i, b] of v.basis.entries()) {
    const r = parseBasis(b, `${at}.basis[${i}]`);
    if (typeof r === "string") return r;
    basis.push(r);
  }
  const out: FeedRel = { goal, kind: v.kind, because, basis };
  if (typeof v.area === "string" && v.area.trim()) out.area = v.area.trim();
  return out;
}

/** feed.heads: 每件事一句结论, 最多 MAX_FEED_HEADS 条。 */
export function parseFeedHeads(v: unknown): FeedHead[] | string {
  if (!Array.isArray(v) || v.length > MAX_FEED_HEADS) return `feed.heads 最多 ${MAX_FEED_HEADS} 条`;
  const out: FeedHead[] = [];
  for (const [i, h] of v.entries()) {
    const goal = isObj(h) ? str(h.goal, MAX_GOAL) : null;
    const text = isObj(h) ? str(h.text, MAX_HEAD) : null;
    if (!goal || !text) return `feed.heads[${i}] 需要 {goal: ${MAX_GOAL} 字内, text: ${MAX_HEAD} 字内}`;
    out.push({ goal, text });
  }
  return out;
}
