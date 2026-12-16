// 信息流反馈信号 (#678): 每个账号 × 每条条目一行, 客户端写, 本群 Agent 按游标读增量 (#663 第 1 节)
import { API_V1, type Scope } from "./constants";

/** 现有三个标记: 收藏, 用过, 失效; 一条同时只有一个。 */
export const FEED_SIGNAL_STATES = ["fav", "used", "dead"] as const;
export type FeedSignalState = (typeof FEED_SIGNAL_STATES)[number];
/** 有用 / 噪音 (噪音即 #106 的 "不喜欢"), 可不填。 */
export const FEED_SIGNAL_LABELS = ["useful", "noise"] as const;
export type FeedSignalLabel = (typeof FEED_SIGNAL_LABELS)[number];
export const FEED_STATE_TEXT: Record<FeedSignalState, string> = { fav: "收藏", used: "用过", dead: "失效" };
export const FEED_LABEL_TEXT: Record<FeedSignalLabel, string> = { useful: "有用", noise: "噪音" };
/** 关联错了 (#732, 切点 feed.signal.rel): 条目可能有用, 只是挂错了事; 和有用 / 噪音互不影响。 */
export const FEED_SIGNAL_RELS = ["wrong"] as const;
export type FeedSignalRel = (typeof FEED_SIGNAL_RELS)[number];
export const FEED_REL_WRONG = "关联错了";

export const PATH_FEED_SIGNALS = `${API_V1}/feed/signals`;
export const QUERY_FEED_GROUP = "group";
// 读反馈与推送 (messages:send) 分开授权; 群里接入的 Agent 的密钥默认带
export const FEED_READ_SCOPE: Scope = "feedback:read";
export const MAX_FEED_SIGNAL_NOTE = 120;
export const MAX_FEED_SIGNAL_ITEM = 2000;
export const MAX_FEED_SIGNAL_BATCH = 200;
export const FEED_SIGNAL_PAGE = 200;

/** 一行信号; item 是条目 id (没有就是 url), cursor 只增, Agent 用它读增量; by 只在给 Agent 的回应里有 (谁的反馈)。 */
export type FeedSignal = {
  group: string;
  item: string;
  state?: FeedSignalState;
  label?: FeedSignalLabel;
  note?: string;
  rel?: FeedSignalRel;
  openedAt?: number;
  at: number;
  cursor: number;
  by?: string;
};
export type FeedSignalFacts = Pick<FeedSignal, "state" | "label" | "note" | "rel" | "openedAt">;
/** 一次改动: 不写的字段不变, null 清掉; opened 只在第一次记时间。 */
export type FeedSignalPatch = {
  group: string;
  item: string;
  state?: FeedSignalState | null;
  label?: FeedSignalLabel | null;
  note?: string | null;
  rel?: FeedSignalRel | null;
  opened?: true;
};
export type FeedSignalWrite = { patches: FeedSignalPatch[] };
export type FeedSignalWriteResult = { signals: FeedSignal[]; changed: number };
export type FeedSignalPage = { signals: FeedSignal[]; cursor: string; more: boolean };

/** 条目在信号里的 id: 推送时的 id, 没有用 url。 */
export const feedSignalItem = (it: { id?: string; url?: string }): string | undefined => it.id || it.url || undefined;

type Rule = (cur: FeedSignalFacts, p: FeedSignalPatch, next: FeedSignalFacts, now: number) => FeedSignalFacts[keyof FeedSignalFacts];
const pick = <T>(cur: T | undefined, v: T | null | undefined): T | undefined => (v === undefined ? cur : (v ?? undefined));

// 状态表: 每个字段一行, 按顺序算; 理由只跟着噪音走, 打开时间只记第一次
const RULES: [keyof FeedSignalFacts, Rule][] = [
  ["state", (cur, p) => pick(cur.state, p.state)],
  ["label", (cur, p) => pick(cur.label, p.label)],
  ["note", (cur, p, next) => (next.label === "noise" ? pick(cur.note, p.note) : undefined)],
  ["rel", (cur, p) => pick(cur.rel, p.rel)],
  ["openedAt", (cur, p, _next, now) => cur.openedAt ?? (p.opened ? now : undefined)],
];
const KEYS = RULES.map(([k]) => k);

/** 按状态表算改动后的值; 没有真正变化时返回 null (调用方不写库)。 */
export function applyFeedSignal(cur: FeedSignalFacts | null, p: FeedSignalPatch, now: number): FeedSignalFacts | null {
  const base = cur ?? {};
  const next: FeedSignalFacts = {};
  for (const [k, rule] of RULES) {
    const v = rule(base, p, next, now);
    if (v !== undefined) (next as Record<string, unknown>)[k] = v;
  }
  return KEYS.some((k) => next[k] !== base[k]) ? next : null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

function parsePatch(r: unknown, at: string): FeedSignalPatch | string {
  if (!isObj(r)) return `${at} 需要是对象`;
  if (typeof r.group !== "string" || !r.group) return `${at}.group 必填`;
  if (typeof r.item !== "string" || !r.item || r.item.length > MAX_FEED_SIGNAL_ITEM) return `${at}.item 必填 (条目 id 或 url, 不超过 ${MAX_FEED_SIGNAL_ITEM} 字)`;
  const p: FeedSignalPatch = { group: r.group, item: r.item };
  if (r.state !== undefined) {
    if (r.state !== null && !oneOf(FEED_SIGNAL_STATES, r.state)) return `${at}.state 只能是 ${FEED_SIGNAL_STATES.join(" / ")} 或 null`;
    p.state = r.state;
  }
  if (r.label !== undefined) {
    if (r.label !== null && !oneOf(FEED_SIGNAL_LABELS, r.label)) return `${at}.label 只能是 ${FEED_SIGNAL_LABELS.join(" / ")} 或 null`;
    p.label = r.label;
  }
  if (r.note !== undefined) {
    if (r.note !== null && typeof r.note !== "string") return `${at}.note 需要是一句话或 null`;
    const note = typeof r.note === "string" ? r.note.replace(/\s+/g, " ").trim() : "";
    if (note.length > MAX_FEED_SIGNAL_NOTE) return `${at}.note 不超过 ${MAX_FEED_SIGNAL_NOTE} 字`;
    p.note = note || null;
  }
  if (r.rel !== undefined) {
    if (r.rel !== null && !oneOf(FEED_SIGNAL_RELS, r.rel)) return `${at}.rel 只能是 ${FEED_SIGNAL_RELS.join(" / ")} 或 null`;
    p.rel = r.rel;
  }
  if (r.opened !== undefined) {
    if (r.opened !== true) return `${at}.opened 只能是 true`;
    p.opened = true;
  }
  return p;
}

/** 客户端写信号的请求体: { patches: [...] }, 1 到 MAX_FEED_SIGNAL_BATCH 条。 */
export function parseFeedSignalWrite(raw: unknown): FeedSignalWrite | string {
  if (!isObj(raw) || !Array.isArray(raw.patches) || !raw.patches.length) return "需要 { patches: [{ group, item, state?, label?, note?, rel?, opened? }] }";
  if (raw.patches.length > MAX_FEED_SIGNAL_BATCH) return `一次最多 ${MAX_FEED_SIGNAL_BATCH} 条`;
  const patches: FeedSignalPatch[] = [];
  for (const [i, r] of raw.patches.entries()) {
    const p = parsePatch(r, `patches[${i}]`);
    if (typeof p === "string") return p;
    patches.push(p);
  }
  return { patches };
}
