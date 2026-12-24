// 统一推送卡片: 推送源只给结构化条目, 由各端原生画, 跟随主题; 不再各写一份 HTML。
// 放在事件 data.feed 里; text / title 仍是一句摘要, 给通知和列表用 (不写则由服务端按条目生成)。

import { DEFAULT_FEED_TAGS, FEED_TAG_ID, tagLabel, type FeedTag } from "./feed-tags";
import { parseFeedHeads, parseFeedRel, type FeedHead, type FeedRel } from "./feed-rel";
import { checkPluginView, MAX_VIEW_SPARK, VIEW_TONES, VIEW_VERSION, type ViewNode, type ViewTone } from "./plugin-view";

// kind 是群里声明过的标签 id (见 feed-tags.ts); 格式在这里查, 是否属于本群由服务端按群查
export type FeedKind = string;
// ok 有效, go 进行中, doubt 存疑, dead 失效
export const FEED_STATUSES = ["ok", "go", "doubt", "dead"] as const;
export type FeedStatus = (typeof FEED_STATUSES)[number];
export const FEED_STATUS_LABEL: Record<FeedStatus, string> = { ok: "有效", go: "进行中", doubt: "存疑", dead: "失效" };

export type FeedLink = { label: string; url: string };
/** 参考线: 如 90 天低点, 目标价。 */
export type FeedRef = { value: number; label?: string };
/**
 * 一条走势: values 按时间先后, FEED_SERIES_MIN 到 MAX_VIEW_SPARK 个 (#1151 少于下限的接口拒收, 两端也不画); 时刻二选一: at 逐点 (毫秒, 递增), 或 from / to 首末点 (中间等距), 都不给就只画形状;
 * currency 是 ISO 4217 代码 (CNY 显示成 ¥), 否则 unit 写在数字后; low / high 画成参考线。
 */
export type FeedSeries = { values: number[]; at?: number[]; from?: number; to?: number; label?: string; unit?: string; currency?: string; low?: FeedRef; high?: FeedRef };
/** 判词: text 是一个结论 (如 "等" "现在买"), tone 给语气色, note 是一句理由。 */
export type FeedVerdict = { text: string; tone?: ViewTone; note?: string };
/** 封面 (#874): 只收 https 图片; w / h 是原图像素, 各端按它留出比例, 不写按 4:3。 */
export type FeedCover = { url: string; w?: number; h?: number; alt?: string };
/**
 * 形态 (#896): brief 短讯 (封面墙上一张卡, 点开详情), article 文章 (完整图文, 进 文章 频道, 点开阅读页); 不写按 brief。
 * 不复用 kind: kind 已是群里声明的标签 id。
 */
export const FEED_FORMS = ["brief", "article"] as const;
export type FeedForm = (typeof FEED_FORMS)[number];
/** 金句 (#663): 原帖或回复里最有用的一句原话, where 是出处位置 (如 "12 楼" "README")。 */
export type FeedQuote = { text: string; where?: string };
// 注意力分层 (#663): interrupt 打断 (少用, 要主人现在处理), glance 一眼, deep 深读 (有依据可点开)
export const FEED_ATTENTIONS = ["interrupt", "glance", "deep"] as const;
export type FeedAttention = (typeof FEED_ATTENTIONS)[number];
/**
 * 一条: title 必填; id 用于跨批次去重 (不写用 url); site 为来源站点域名 (不写取 url 的域名, 用来显示网站图标);
 * todo 是 "要做什么才能拿到"; until 是截止日期 (如 2026-11-30); heat 是热度 (站点给的综合热度或浏览数);
 * likes 点赞数, replies 评论 / 回复数, 拿不到就不写, 各端没有就不显示;
 * at 是原帖发布时间 (毫秒, 也收 ISO 字符串), 不写时各端用消息时间;
 * series 是一条数值走势 (价格, 指标), verdict 是一句判词, detail 是点开后的只读插件界面节点 (形状与上限见下面);
 * why 是 "为什么和你有关" 一句, quote 是金句与出处, attention 是注意力分层 (#663, 不写按内容推断, 见 feedShape);
 * rel 是挂在主人哪件事上与依据 (#732, 见 feed-rel.ts), 有 rel 时界面画关联胶囊, 不再画 why。
 * form 是形态 (#896); body_md 是文章正文 (只在 form: article 收, Markdown 子集, 见 feedArticleIssues); reading_minutes 由服务端按正文算好写回 (推送方写了也不算);
 * more 是短讯指向同一件事的文章 id, 详情里出一行 "长文: 标题"。
 */
export type FeedItem = {
  title: string;
  id?: string;
  url?: string;
  site?: string;
  kind?: FeedKind;
  status?: FeedStatus;
  summary?: string;
  todo?: string;
  until?: string;
  heat?: number;
  likes?: number;
  replies?: number;
  at?: number;
  links?: FeedLink[];
  series?: FeedSeries;
  verdict?: FeedVerdict;
  detail?: ViewNode[];
  why?: string;
  quote?: FeedQuote;
  attention?: FeedAttention;
  rel?: FeedRel;
  cover?: FeedCover;
  form?: FeedForm;
  body_md?: string;
  reading_minutes?: number;
  more?: string;
};
// source: 推送源名字 (LinuxDO, NodeLoc), 不写用发送方来源名; heads 是父 Agent 给每件事的一句结论 (#732, 首屏组头)
export type FeedData = { source?: string; items: FeedItem[]; heads?: FeedHead[] };

/**
 * 走势最少几个点 (#1151): 两三个点连成的线没有形状, 画出来是假图。口径: 推送规范要日价或周价不少于 20 个点 (近半年),
 * 这里是硬下限, 取一周的日价 7 个; 少于它 POST /messages 整批 400, 两端对库里的旧数据也不画图 (feedSeriesDrawable)。
 */
export const FEED_SERIES_MIN = 7;
/** 这条走势够不够画图: 点数不少于 FEED_SERIES_MIN; 不够的当没有走势 (封面写大字, 详情不出图)。 */
export const feedSeriesDrawable = (s: Pick<FeedSeries, "values"> | undefined | null): s is FeedSeries => (s?.values.length ?? 0) >= FEED_SERIES_MIN;
export const MAX_FEED_ITEMS = 50;
const MAX_FEED_TITLE = 200;
const MAX_FEED_SUMMARY = 400;
const MAX_FEED_TODO = 200;
const MAX_FEED_SHORT = 80;
const MAX_FEED_URL = 2000;
const MAX_FEED_LINKS = 4;
const URL_RE = /^https?:\/\//i;
const SECONDS_LIMIT = 1e11;
const MAX_FEED_VERDICT = 12;
const MAX_FEED_UNIT = 8;
const MAX_FEED_WHERE = 20;
// 文章正文上限 (#896): 按字数 (feedWordCount) 2 万, 再按字符兜一道, 防一条撑大单行存储
export const MAX_FEED_BODY_WORDS = 20_000;
const MAX_FEED_BODY_CHARS = 60_000;
// detail 每条与一条消息里 series + detail 合计的上限, 不让一批推送撑大单行存储
export const MAX_FEED_DETAIL_BYTES = 32_000;
export const MAX_FEED_EXTRA_BYTES = 128_000;
const CURRENCY_RE = /^[A-Z]{3}$/;
const CURRENCY_SIGN: Record<string, string> = { CNY: "¥", USD: "$", EUR: "€", JPY: "¥", GBP: "£", HKD: "HK$" };
// 详情只读: 信息流没有插件接住动作, 带这些键的节点拒收
const ACTION_KEYS = ["action", "actions", "toggle"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (v: unknown, max: number) => v === undefined || (typeof v === "string" && v.length <= max);
// 计数: heat 沿用原来的 "有限数字"; likes / replies 是新加的, 不收负数
const COUNTS = ["likes", "replies"] as const;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const HTTPS_RE = /^https:\/\//i;
const MAX_COVER_SIDE = 20_000;
const isSide = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_COVER_SIDE;
const isUrl = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_FEED_URL && URL_RE.test(v);

function parseItem(r: unknown, i: number): FeedItem | string {
  const at = `feed.items[${i}]`;
  if (!isObj(r)) return `${at} 需要是对象`;
  if (typeof r.title !== "string" || !r.title.trim() || r.title.length > MAX_FEED_TITLE) return `${at}.title 必填 (不超过 ${MAX_FEED_TITLE} 字)`;
  if (r.url !== undefined && !isUrl(r.url)) return `${at}.url 需要 http(s) 链接`;
  if (r.kind !== undefined && !(typeof r.kind === "string" && FEED_TAG_ID.test(r.kind))) return `${at}.kind 需要是本群标签的 id`;
  if (r.status !== undefined && !(FEED_STATUSES as readonly unknown[]).includes(r.status)) return `${at}.status 只能是 ${FEED_STATUSES.join(" / ")}`;
  if (!optStr(r.summary, MAX_FEED_SUMMARY) || !optStr(r.todo, MAX_FEED_TODO)) return `${at} summary / todo 过长`;
  if (!optStr(r.id, MAX_FEED_SHORT) || !optStr(r.site, MAX_FEED_SHORT) || !optStr(r.until, MAX_FEED_SHORT)) return `${at} id / site / until 过长`;
  if (r.heat !== undefined && (typeof r.heat !== "number" || !Number.isFinite(r.heat))) return `${at}.heat 需要数字`;
  for (const k of COUNTS) if (r[k] !== undefined && !isCount(r[k])) return `${at}.${k} 需要非负数字`;
  const posted = timeOf(r.at);
  if (posted === null) return `${at}.at 需要毫秒时间戳或 ISO 时间`;
  const out: FeedItem = { title: r.title.trim() };
  for (const k of ["id", "url", "summary", "todo", "until"] as const) if (typeof r[k] === "string" && r[k]) out[k] = r[k] as string;
  if (r.kind) out.kind = r.kind as string;
  if (r.status) out.status = r.status as FeedStatus;
  if (typeof r.heat === "number") out.heat = r.heat;
  for (const k of COUNTS) if (isCount(r[k])) out[k] = r[k];
  if (posted) out.at = posted;
  const site = typeof r.site === "string" && r.site ? r.site : out.url ? hostOf(out.url) : "";
  if (site) out.site = site.toLowerCase();
  if (r.links !== undefined) {
    if (!Array.isArray(r.links) || r.links.length > MAX_FEED_LINKS) return `${at}.links 最多 ${MAX_FEED_LINKS} 个`;
    const links: FeedLink[] = [];
    for (const l of r.links) {
      if (!isObj(l) || typeof l.label !== "string" || !l.label || l.label.length > MAX_FEED_SHORT || !isUrl(l.url)) return `${at}.links 每项需要 label 与 http(s) url`;
      links.push({ label: l.label, url: l.url });
    }
    if (links.length) out.links = links;
  }
  if (r.series !== undefined) {
    const v = parseSeries(r.series, `${at}.series`);
    if (typeof v === "string") return v;
    out.series = v;
  }
  if (r.verdict !== undefined) {
    const v = parseVerdict(r.verdict, `${at}.verdict`);
    if (typeof v === "string") return v;
    out.verdict = v;
  }
  if (r.detail !== undefined) {
    const v = parseDetail(r.detail, `${at}.detail`);
    if (typeof v === "string") return v;
    out.detail = v;
  }
  if (!optStr(r.why, MAX_FEED_TODO)) return `${at}.why 过长 (不超过 ${MAX_FEED_TODO} 字)`;
  if (typeof r.why === "string" && r.why.trim()) out.why = r.why.trim();
  if (r.quote !== undefined) {
    const q = r.quote;
    if (!isObj(q) || typeof q.text !== "string" || !q.text.trim() || q.text.length > MAX_FEED_TODO || !optStr(q.where, MAX_FEED_WHERE)) return `${at}.quote 需要 {text: ${MAX_FEED_TODO} 字内, where?: ${MAX_FEED_WHERE} 字内}`;
    out.quote = typeof q.where === "string" && q.where.trim() ? { text: q.text.trim(), where: q.where.trim() } : { text: q.text.trim() };
  }
  if (r.attention !== undefined) {
    if (!(FEED_ATTENTIONS as readonly unknown[]).includes(r.attention)) return `${at}.attention 只能是 ${FEED_ATTENTIONS.join(" / ")}`;
    out.attention = r.attention as FeedAttention;
  }
  if (r.rel !== undefined) {
    const v = parseFeedRel(r.rel, `${at}.rel`);
    if (typeof v === "string") return v;
    out.rel = v;
  }
  if (r.cover !== undefined) {
    const v = parseCover(r.cover, `${at}.cover`);
    if (typeof v === "string") return v;
    out.cover = v;
  }
  if (r.form !== undefined && !(FEED_FORMS as readonly unknown[]).includes(r.form)) return `${at}.form 只能是 ${FEED_FORMS.join(" / ")}`;
  if (r.form === "article") out.form = "article";
  if (r.body_md !== undefined) {
    if (out.form !== "article") return `${at}.body_md 只在 form: "article" 时收`;
    if (typeof r.body_md !== "string" || !r.body_md.trim() || r.body_md.length > MAX_FEED_BODY_CHARS || feedWordCount(r.body_md) > MAX_FEED_BODY_WORDS) return `${at}.body_md 需要 Markdown 正文 (不超过 ${MAX_FEED_BODY_WORDS} 字)`;
    out.body_md = r.body_md.trim();
    out.reading_minutes = feedReadingMinutes(out.body_md);
  }
  if (!optStr(r.more, MAX_FEED_SHORT)) return `${at}.more 需要文章的 id (不超过 ${MAX_FEED_SHORT} 字)`;
  if (typeof r.more === "string" && r.more.trim()) out.more = r.more.trim();
  return out;
}

function parseCover(v: unknown, at: string): FeedCover | string {
  if (!isObj(v) || !isUrl(v.url) || !HTTPS_RE.test(v.url)) return `${at} 需要 {url: https 图片链接 (${MAX_FEED_URL} 字内), w?, h?, alt?}`;
  if ((v.w !== undefined && !isSide(v.w)) || (v.h !== undefined && !isSide(v.h))) return `${at}.w / h 需要正整数像素`;
  if (!optStr(v.alt, MAX_FEED_SHORT)) return `${at}.alt 过长 (不超过 ${MAX_FEED_SHORT} 字)`;
  const out: FeedCover = { url: v.url };
  if (isSide(v.w) && isSide(v.h)) Object.assign(out, { w: v.w, h: v.h });
  if (typeof v.alt === "string" && v.alt.trim()) out.alt = v.alt.trim();
  return out;
}

// 缺图过渡期 (#874): 这之前缺图的条目照收只给警告, 之后拒收
export const FEED_VISUAL_UNTIL = Date.parse("2026-12-28T00:00:00+08:00");
export const FEED_VISUAL_UNTIL_TEXT = "2026-12-28 00:00 (UTC+8)";

/** 这一条有没有能当封面的视觉素材 (#874): 封面图或走势; 都没有的算缺图, 墙上只能画大字封面。 */
export const feedHasVisual = (it: Pick<FeedItem, "cover" | "series">): boolean => Boolean(it.cover || it.series);

// 卡片样子 (#663 按注意力分层): 打断 > 走势 > 判词 > 深读 > 一眼; 两端照它排版, 与样例 protocol/fixtures/feed/cards.json 的 shape 核对
// 打断卡叫 interrupt (同 attention), 不叫 alert: alert 是推送路由的动作名 (check-aop)
export const FEED_SHAPES = ["interrupt", "trend", "verdict", "deep", "brief"] as const;
export type FeedShape = (typeof FEED_SHAPES)[number];
export const FEED_SHAPE_LABEL: Record<FeedShape, string> = { interrupt: "要你处理", trend: "走势", verdict: "判断", deep: "深读", brief: "一眼" };
// 深读 (#663) 点开直接去原站, 不做二次总结; 推送方给的依据 (detail) 是次要的折叠
export const FEED_DEEP_OPEN = "读原文";
export const feedBasisLabel = (n: number): string => (n > 0 ? `依据 · ${n} 段` : "依据");

/** 一条该画成哪种卡: attention 写了 interrupt 是打断; 否则有走势是走势卡, 有判词是判断卡, 有详情或写了 deep 是深读卡, 其余是一眼看完的简讯。 */
export function feedShape(it: Pick<FeedItem, "attention" | "series" | "verdict" | "detail">): FeedShape {
  if (it.attention === "interrupt") return "interrupt";
  if (feedSeriesDrawable(it.series)) return "trend";
  if (it.verdict) return "verdict";
  if (it.detail?.length || it.attention === "deep") return "deep";
  return "brief";
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseRef(v: unknown, at: string): FeedRef | string {
  if (!isObj(v) || !isNum(v.value) || !optStr(v.label, MAX_FEED_SHORT)) return `${at} 需要 {value: 数字, label?: 字符串}`;
  return typeof v.label === "string" && v.label ? { value: v.value, label: v.label } : { value: v.value };
}

function parseSeries(v: unknown, at: string): FeedSeries | string {
  if (!isObj(v)) return `${at} 需要是对象`;
  const { values } = v;
  if (!Array.isArray(values) || values.length > MAX_VIEW_SPARK || !values.every(isNum)) return `${at}.values 需要 ${FEED_SERIES_MIN} 到 ${MAX_VIEW_SPARK} 个数字`;
  if (values.length < FEED_SERIES_MIN) return `${at}.values 只有 ${values.length} 个点, 走势至少 ${FEED_SERIES_MIN} 个 (日价或周价, 近半年不少于 20 个); 点不够就不写 series, 用 summary / verdict 说结论`;
  const out: FeedSeries = { values: values as number[] };
  if (v.at !== undefined) {
    const times = Array.isArray(v.at) ? v.at.map(timeOf) : [];
    if (times.length !== values.length || times.some((t, i) => !t || (i > 0 && t < times[i - 1]!))) return `${at}.at 需要与 values 一样多的递增时间`;
    out.at = times as number[];
  }
  const from = timeOf(v.from);
  const to = timeOf(v.to);
  if (from === null || to === null || (from && to && from >= to) || Boolean(from) !== Boolean(to)) return `${at}.from / to 需要成对的时间且 from 早于 to`;
  if (from && to) Object.assign(out, { from, to });
  if (!optStr(v.label, MAX_FEED_SHORT) || !optStr(v.unit, MAX_FEED_UNIT)) return `${at} label / unit 过长`;
  if (v.currency !== undefined && !(typeof v.currency === "string" && CURRENCY_RE.test(v.currency))) return `${at}.currency 需要 ISO 4217 代码, 如 CNY`;
  for (const k of ["label", "unit", "currency"] as const) if (typeof v[k] === "string" && v[k]) out[k] = v[k] as string;
  for (const k of ["low", "high"] as const) {
    if (v[k] === undefined) continue;
    const ref = parseRef(v[k], `${at}.${k}`);
    if (typeof ref === "string") return ref;
    out[k] = ref;
  }
  return out;
}

function parseVerdict(v: unknown, at: string): FeedVerdict | string {
  if (!isObj(v) || typeof v.text !== "string" || !v.text.trim() || v.text.length > MAX_FEED_VERDICT) return `${at}.text 必填 (不超过 ${MAX_FEED_VERDICT} 字)`;
  if (v.tone !== undefined && !(VIEW_TONES as readonly unknown[]).includes(v.tone)) return `${at}.tone 只能是 ${VIEW_TONES.join(" / ")}`;
  if (!optStr(v.note, MAX_FEED_TODO)) return `${at}.note 过长`;
  const out: FeedVerdict = { text: v.text.trim() };
  if (v.tone) out.tone = v.tone as ViewTone;
  if (typeof v.note === "string" && v.note) out.note = v.note;
  return out;
}

// 动作节点 (actions, form) 与带 action / actions / toggle 键的对象都算
function hasAction(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(hasAction);
  if (!isObj(v)) return false;
  if (v.t === "form" || v.t === "actions" || ACTION_KEYS.some((k) => v[k] !== undefined)) return true;
  return Object.values(v).some(hasAction);
}

function parseDetail(v: unknown, at: string): ViewNode[] | string {
  if (!Array.isArray(v) || !v.length) return `${at} 需要插件界面节点数组`;
  if (JSON.stringify(v).length > MAX_FEED_DETAIL_BYTES) return `${at} 超过 ${MAX_FEED_DETAIL_BYTES} 字节`;
  const errs = checkPluginView({ v: VIEW_VERSION, nodes: v });
  if (errs.length) return `${at}: ${errs.slice(0, 3).join("; ")}`;
  if (hasAction(v)) return `${at} 只读, 不能带 actions / form / toggle`;
  return v as ViewNode[];
}

// 发布时间: 不写给 0, 写错给 null
function timeOf(v: unknown): number | null {
  if (v === undefined) return 0;
  const n = typeof v === "number" ? v : typeof v === "string" && v.length <= MAX_FEED_SHORT ? Date.parse(v) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  // 秒级时间戳按秒算
  return Math.round(n < SECONDS_LIMIT ? n * 1000 : n);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function parseFeed(v: unknown): FeedData | string {
  if (!isObj(v) || !Array.isArray(v.items)) return "feed 需要 items 数组";
  if (!v.items.length || v.items.length > MAX_FEED_ITEMS) return `feed.items 需要 1 到 ${MAX_FEED_ITEMS} 条`;
  if (!optStr(v.source, MAX_FEED_SHORT)) return "feed.source 过长";
  const items: FeedItem[] = [];
  let extra = 0;
  for (let i = 0; i < v.items.length; i++) {
    const it = parseItem(v.items[i], i);
    if (typeof it === "string") return it;
    extra += (it.series ? JSON.stringify(it.series).length : 0) + (it.detail ? JSON.stringify(it.detail).length : 0) + (it.body_md?.length ?? 0);
    items.push(it);
  }
  if (extra > MAX_FEED_EXTRA_BYTES) return `feed 里 series, detail 与文章正文合计超过 ${MAX_FEED_EXTRA_BYTES} 字节`;
  const out: FeedData = { items };
  if (typeof v.source === "string" && v.source) out.source = v.source;
  if (v.heads !== undefined) {
    const heads = parseFeedHeads(v.heads);
    if (typeof heads === "string") return heads;
    if (heads.length) out.heads = heads;
  }
  return out;
}

/** 通知用的一句话: "新到 19 条: 福利 10 (有效 2) · 开源 2 | 第一条标题"; 标签名按群里的表。 */
export function feedText(f: FeedData, tags: FeedTag[] = DEFAULT_FEED_TAGS): string {
  const by = new Map<string, number>();
  for (const it of f.items) by.set(it.kind ?? "other", (by.get(it.kind ?? "other") ?? 0) + 1);
  const ok = (k: string) => f.items.filter((it) => it.kind === k && (it.status === "ok" || it.status === "go")).length;
  const parts = [...by.keys()].map((k) => `${tagLabel(tags, k)} ${by.get(k)}${ok(k) ? ` (有效 ${ok(k)})` : ""}`);
  const head = `${f.source ? `${f.source} ` : ""}新到 ${f.items.length} 条: ${parts.join(" · ")}`;
  return `${head}\n${f.items.slice(0, 2).map((it) => it.title).join(", ")}`;
}

/** 走势里的一个数按单位写出: 有 currency 写成 "¥1,241", 否则 "1,241 GB" (unit 跟在后面)。 */
export function feedValueText(s: Pick<FeedSeries, "unit" | "currency">, v: number): string {
  const n = v.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  if (s.currency) return `${CURRENCY_SIGN[s.currency] ?? `${s.currency} `}${n}`;
  return s.unit ? `${n} ${s.unit}` : n;
}

/** 每个点的时刻: 逐点 at, 或 from / to 等距插值; 都没给是 null (只画形状)。 */
export function feedSeriesTimes(s: FeedSeries): number[] | null {
  if (s.at) return s.at;
  if (s.from === undefined || s.to === undefined) return null;
  const { from, to } = s;
  const last = s.values.length - 1;
  return s.values.map((_, i) => Math.round(from + ((to - from) * i) / last));
}

/** 第 i 个点叫什么 (#710 读数): 有时刻写时刻 (各端按本机时区排好的 stamp), 没有就按离最新几次写 ("最新" "最早" "3 次前"), 不写 "第 N 个点"。 */
export function feedPointName(n: number, i: number, stamp?: string): string {
  if (stamp) return stamp;
  if (i === n - 1) return "最新";
  if (i === 0) return "最早";
  return `${n - 1 - i} 次前`;
}

/** 第 i 个点比前一个点 (环比): 0.03 = +3%, 第一个点或前一个是 0 时为 null。 */
export function feedStepChange(s: Pick<FeedSeries, "values">, i: number): number | null {
  const prev = i > 0 ? s.values[i - 1] : undefined;
  return prev ? s.values[i]! / prev - 1 : null;
}

/** 0.09 -> "+9%", -0.031 -> "-3%"; 两端读数与卡片上的 "变化" 同一种写法。 */
export const feedPct = (x: number): string => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;

/** 环比的写法 (#727): 10% 以内保留一位小数 ("+0.6%" "-3.2%"), 以上取整 ("+12%"), 舍入后为 0 写 "持平"; 日更的相邻两点多在 ±1% 以内, 取整看不出差别。 */
export function feedStepPct(x: number): string {
  const tenth = Math.round(x * 1000);
  if (tenth === 0) return "持平";
  const sign = tenth > 0 ? "+" : "-";
  return Math.abs(tenth) < 100 ? `${sign}${(Math.abs(tenth) / 10).toFixed(1)}%` : `${sign}${Math.round(Math.abs(x) * 100)}%`;
}

/** 读数一行 (两端同一句): "12-03 · 到手价 ¥989 · 环比 -6.8%"; 第一个点没有环比。 */
export function feedPointTip(s: FeedSeries, i: number, stamp?: string): string {
  return [feedPointName(s.values.length, i, stamp), `${s.label ?? "数值"} ${feedValueText(s, s.values[i]!)}`, ...feedStepText(s, i)].join(" · ");
}

/** 读数里的环比一段 ("环比 +0.6%"), 第一个点没有; 卡片气泡与展开后的大图共用。 */
export function feedStepText(s: Pick<FeedSeries, "values">, i: number): string[] {
  const step = feedStepChange(s, i);
  return step === null ? [] : [`环比 ${feedStepPct(step)}`];
}

/** 走势标记的语气 (#727): 近段 (最后四分之一的点) 回落是 success; 否则跟判词语气 (持仓上涨配 "持有" 就不是警示色), 没有判词是 muted。 */
export function feedTrendTone(s: Pick<FeedSeries, "values">, verdict?: Pick<FeedVerdict, "tone">): ViewTone {
  const dir = feedRecentChange(s);
  if (dir < 0) return "success";
  return verdict?.tone && verdict.tone !== "default" ? verdict.tone : "muted";
}

/** 近段变化: 最后一个点比四分之一长度之前的点 (至少前一个点); 0.03 = +3%。 */
export function feedRecentChange(s: Pick<FeedSeries, "values">): number {
  const v = s.values;
  const last = v.length - 1;
  const from = v[Math.max(0, last - Math.max(1, Math.ceil(last / 4)))]!;
  return from ? v[last]! / from - 1 : 0;
}

export type FeedSeriesStats = { first: number; last: number; min: number; minAt: number; max: number; maxAt: number; change: number };

/** 卡片上的几个数: 现价 (最后一个), 区间低点 / 高点与下标, 相对第一个点的变化 (0.09 = +9%)。 */
export function feedSeriesStats(s: FeedSeries): FeedSeriesStats {
  const v = s.values;
  const first = v[0]!;
  const last = v[v.length - 1]!;
  const min = Math.min(...v);
  const max = Math.max(...v);
  return { first, last, min, minAt: v.indexOf(min), max, maxAt: v.lastIndexOf(max), change: first ? last / first - 1 : 0 };
}

// 回复正文里的信息流 (#705): 整段 JSON 或一个代码块; 开头那行的语言与属性 (如 ```json title="x") 不看
const FENCED = /```[^\n`]*\n([\s\S]*?)\n?```/g;
const feedOfJson = (raw: string): FeedData | null => {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  const f = parseFeed(isObj(v) && v.feed !== undefined ? v.feed : v);
  return typeof f === "string" ? null : f;
};

/** 桥接回复 (Agent 回到群里的正文) 里的一段信息流: 整段是, 或某个代码块是 {feed: FeedData} / FeedData 且过 parseFeed 时拆出来, rest 是去掉它后的正文; 都不是返回 null, 正文照旧当文字发。 */
export function feedOfReply(text: string): { feed: FeedData; rest: string } | null {
  const whole = feedOfJson(text.trim());
  if (whole) return { feed: whole, rest: "" };
  for (const m of text.matchAll(FENCED)) {
    const f = feedOfJson(m[1] ?? "");
    if (f) return { feed: f, rest: (text.slice(0, m.index) + text.slice((m.index ?? 0) + m[0].length)).replace(/\n{3,}/g, "\n\n").trim() };
  }
  return null;
}

// ---- 文章 (#896) ----

/** 这一条是文章 (有正文): 进 文章 频道, 点开阅读页; 其余都是短讯。 */
export const feedIsArticle = (it: Pick<FeedItem, "form" | "body_md">): boolean => it.form === "article" && Boolean(it.body_md);

// 字数: 汉字 (含日韩) 与全角标点一个算一字, 其余按连续的字母数字算一词; 代码块与链接地址不算 (同常见字数统计)
const CJK_RE = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af\uff00-\uffef]/gu;
const WORD_RE = /[A-Za-z0-9][A-Za-z0-9'._-]*/g;
const FENCE_BLOCK_RE = /^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm;
const LINK_URL_RE = /\]\([^)]*\)/g;
const READ_PER_MIN = 400;

/** 正文字数 (#896): 中文按字 (含全角标点), 英文按词; 去掉代码与图表围栏, 链接地址。 */
export function feedWordCount(md: string): number {
  const text = md.replace(FENCE_BLOCK_RE, "").replace(LINK_URL_RE, "]");
  const cjk = text.match(CJK_RE)?.length ?? 0;
  const words = text.replace(CJK_RE, " ").match(WORD_RE)?.length ?? 0;
  return cjk + words;
}

/** 读完要几分钟: 每分钟 400 字, 至少 1 分钟。 */
export const feedReadingMinutes = (md: string): number => Math.max(1, Math.round(feedWordCount(md) / READ_PER_MIN));

// 文章校验过渡期 (#896): 这之前不合格的文章照收只给警告, 之后拒收
export const FEED_ARTICLE_UNTIL = Date.parse("2026-12-28T16:00:00Z");
export const FEED_ARTICLE_UNTIL_TEXT = "2026-12-29 00:00 (UTC+8)";

// 文章规则 (#853 供给要求): 数字两端与提示词共用
export const ARTICLE_TITLE = { min: 14, max: 30, hard: 40 } as const;
export const ARTICLE_SUMMARY = { min: 60, max: 160 } as const;
export const ARTICLE_MIN_WORDS = 1200;
export const ARTICLE_MIN_H2 = 2;
export const CHART_TYPES = ["area", "bar", "gauge"] as const;
const MAX_CHART_SERIES = 5;
const MAX_CHART_POINTS = 2000;
const H1_RE = /^#\s/m;
const H2_RE = /^##\s+(.+)$/gm;
const HTML_RE = /<\/?[a-zA-Z][^>\n]*>/;
const IMG_RE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)/g;
const CHART_FENCE_RE = /^```chart[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
const CODE_FENCE_RE = /^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm;

/** 一个 chart 围栏的 JSON 对不对: 对了给 null, 错了给一句原因 (形状同 HX-UI parseChartFence)。 */
export function feedChartIssue(raw: string): string | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return "JSON 解析不了";
  }
  if (!isObj(v) || !(CHART_TYPES as readonly unknown[]).includes(v.type)) return `type 只能是 ${CHART_TYPES.join(" / ")}`;
  if (v.type === "gauge") return isNum(v.value) ? null : "gauge 需要数字 value";
  if (typeof v.x !== "string" || !v.x) return "需要 x (横轴字段名)";
  const series = v.series;
  if (!Array.isArray(series) || !series.length || series.length > MAX_CHART_SERIES || !series.every((s) => isObj(s) && typeof s.key === "string" && s.key)) return `series 需要 1 到 ${MAX_CHART_SERIES} 个 {key, label?}`;
  if (!Array.isArray(v.data) || !v.data.length || v.data.length > MAX_CHART_POINTS || !v.data.every(isObj)) return `data 需要 1 到 ${MAX_CHART_POINTS} 行对象`;
  return null;
}

/** 正文里的 H2 (阅读页目录与校验共用)。 */
export const feedArticleHeadings = (md: string): string[] => [...md.replace(CODE_FENCE_RE, "").matchAll(H2_RE)].map((m) => m[1]!.trim());

/**
 * 文章不合格的地方 (#896, 切点 feed.guard.article 的 core: 规则), 一条一句; 空数组是合格。
 * 只看 form: article 的条目: 标题 14 到 30 字, 摘要 60 到 160 字, 正文 1200 字以上, 至少 2 个 H2, 至少 1 张图或 1 个 chart 围栏, 要有封面, 图片只收 https, 不收 H1 与 HTML, chart 围栏要能解析。
 */
export function feedArticleIssues(it: FeedItem): string[] {
  if (it.form !== "article") return [];
  const out: string[] = [];
  const t = [...it.title].length;
  if (t < ARTICLE_TITLE.min || t > ARTICLE_TITLE.max) out.push(`标题 ${t} 字, 要 ${ARTICLE_TITLE.min} 到 ${ARTICLE_TITLE.max} 字`);
  const sum = it.summary ? [...it.summary].length : 0;
  if (sum < ARTICLE_SUMMARY.min || sum > ARTICLE_SUMMARY.max) out.push(sum ? `摘要 ${sum} 字, 要 ${ARTICLE_SUMMARY.min} 到 ${ARTICLE_SUMMARY.max} 字` : `缺摘要 (summary, ${ARTICLE_SUMMARY.min} 到 ${ARTICLE_SUMMARY.max} 字)`);
  if (!it.cover) out.push("缺封面 (cover)");
  const md = it.body_md ?? "";
  if (!md) return [...out, `缺正文 (body_md, ${ARTICLE_MIN_WORDS} 字以上)`];
  const words = feedWordCount(md);
  if (words < ARTICLE_MIN_WORDS) out.push(`正文 ${words} 字, 要 ${ARTICLE_MIN_WORDS} 字以上`);
  const prose = md.replace(CODE_FENCE_RE, "");
  const h2 = feedArticleHeadings(md).length;
  if (h2 < ARTICLE_MIN_H2) out.push(`正文只有 ${h2} 个二级标题 (## ), 至少 ${ARTICLE_MIN_H2} 个`);
  if (H1_RE.test(prose)) out.push("正文不收一级标题 (# ), 标题写在 title");
  if (HTML_RE.test(prose)) out.push("正文不收 HTML 标签");
  const imgs = [...prose.matchAll(IMG_RE)].map((m) => m[1]!);
  const charts = [...md.matchAll(CHART_FENCE_RE)].map((m) => m[1]!);
  if (!imgs.length && !charts.length) out.push("正文至少要 1 张图或 1 个 ```chart 图表");
  const http = imgs.filter((u) => !HTTPS_RE.test(u));
  if (http.length) out.push(`图片只收 https 链接: ${http.slice(0, 2).join(", ")}`);
  charts.forEach((c, i) => {
    const bad = feedChartIssue(c);
    if (bad) out.push(`第 ${i + 1} 个 chart 围栏: ${bad}`);
  });
  return out;
}

const EMOJI_RE = /\p{Extended_Pictographic}/u;
const ARROW_RE = /[↑↓→←⬆⬇↗↘]/;
const BANGS_RE = /[!！]{2,}/;
const YOURS_RE = /^(你的|你在等的)/;

/** 标题文案 (#896, 只警告不拒收): emoji, 箭头, 连用感叹号, "你的" / "你在等的" 开头; 空数组是没问题。 */
export function feedTitleStyle(title: string): string[] {
  const out: string[] = [];
  if (EMOJI_RE.test(title)) out.push("emoji");
  if (ARROW_RE.test(title)) out.push("箭头");
  if (BANGS_RE.test(title)) out.push("连用感叹号");
  if (YOURS_RE.test(title)) out.push(`"你的" / "你在等的" 开头`);
  return out;
}
