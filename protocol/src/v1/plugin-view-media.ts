import type { ViewAction, ViewBadge, ViewCell, ViewNode } from "./plugin-view";

// 媒体类节点 (#909 海报, #2351 富节点): 海报三种排法与次按钮, 条目头 hero, 评分 rating, 底部弹层 sheet; 通用节点, 不点名哪种媒体
/** 进度: 已到第 i, 共 n (不知道总数不写 n, 不画条); label 前缀如 "看到"; at "cover" (#2204) 只在封面底边画 2px 主色细条, 进度字由调用方写进 sub。 */
export type ViewPosterProgress = { i: number; n?: number; label?: string; at?: "cover" };
/** 海报左上角的状态标签 (#2204): 统一深灰底白字, on 时字用主色 (如 "在看"), 不按状态分颜色。 */
export type ViewPosterTag = { text: string; on?: boolean };
export const MAX_POSTER_TAGS = 3; // 海报 #标签 至多几个, 两端同值
// 一张海报: 2:3 封面, 标题两行, 次行, 角标, 进度, dim 变淡; action 整张可点; quick (#1069) 常显的主按钮; tag / corner / tags / hint / menu 见 #2204
// aux (#2351): 次按钮 (如 "选集"), 只在 rows 排法里和 quick 并排画, 别的排法放进长按菜单
export type ViewPoster = { id: string; title: string; cover?: string; sub?: string; badge?: ViewBadge; progress?: ViewPosterProgress; dim?: boolean; action?: ViewAction; quick?: ViewAction; aux?: ViewAction; tag?: ViewPosterTag; corner?: string; tags?: string[]; hint?: ViewBadge; menu?: ViewAction[] };
// wall: 海报墙 (默认); rail: 一行横滑 (继续观看); rows: 左封面右文字的横卡, 一张一行, 右侧 aux 与 quick 两个按钮
export const VIEW_POSTER_LAYOUTS = ["wall", "rail", "rows"] as const;
export type ViewPosterLayout = (typeof VIEW_POSTER_LAYOUTS)[number];

/** 评分 (只读): score 是 0 到 max 的数 (可带一位小数), count 评分人数, rank 排名, mine 我的评分 (0 到 max 的整数, 0 是没打); action 给了点评分区执行 (如打开打分弹层)。 */
export type ViewRatingBody = { score: number; max?: number; count?: number; rank?: number; mine?: number; label?: string; action?: ViewAction };
export const VIEW_RATING_MAX = 10;
/** 条目头: 封面压在模糊背景 (backdrop, 不给用 cover) 上, 标题, 次行 (年月), 几行元信息 facts ("连载至 37 · 预定全 24 话"), 标签, 评分与至多 MAX_HERO_ACTIONS 个按钮 (如收藏状态 menu)。 */
export type ViewHeroNode = { t: "hero"; title: string; cover?: string; backdrop?: string; sub?: string; facts?: ViewCell[]; badges?: ViewBadge[]; rating?: ViewRatingBody; actions?: ViewAction[] };
export type ViewRatingNode = { t: "rating" } & ViewRatingBody;
/** 底部弹层: 页面上只画一个按钮 (label, icon), 点开从底部弹出 (Web 居中弹窗), 里面是任意节点 (集数格, 表单); 弹层里不能再有弹层。 */
export type ViewSheetNode = { t: "sheet"; label: string; icon?: string; title?: string; tone?: "default" | "primary"; nodes: ViewNode[] };
export const MAX_HERO_ACTIONS = 3;
export const MAX_HERO_FACTS = 4;

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const IMG_RE = /^https:\/\/[^\s]{1,2000}$/;
const img = (v: unknown) => v === undefined || (typeof v === "string" && IMG_RE.test(v));
const int0 = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
const opt = (v: unknown, ok: (x: unknown) => boolean) => v === undefined || ok(v);

type Checker = {
  text: (v: unknown, opt?: boolean) => boolean;
  tone: (v: unknown) => boolean;
  badge: (v: unknown) => boolean;
  fail: (at: string, msg: string) => void;
  action: (at: string, v: unknown) => void;
  cells: (at: string, v: unknown) => void;
  nodes: (at: string, v: unknown) => void;
  count: (n: number) => void;
};

/** 一张海报, 由 checkPluginView 调。 */
export function checkPoster(k: Checker, at: string, v: unknown): void {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !k.text(v.id) || !k.text(v.title)) return k.fail(at, "海报要有 id 与 title");
  if (!img(v.cover)) k.fail(at, "cover 只能是 https 地址");
  if (!k.text(v.sub, true) || (v.badge !== undefined && !k.badge(v.badge)) || !opt(v.dim, (x) => typeof x === "boolean")) k.fail(at, "sub / badge / dim 不合法");
  const p = v.progress;
  if (p !== undefined && !(isObj(p) && int0(p.i) && opt(p.n, int0) && k.text(p.label, true) && (p.at === undefined || p.at === "cover"))) k.fail(`${at}.progress`, "progress 要有非负整数 i, n 不写或非负整数, label 太长, at 只能是 cover");
  if (v.tag !== undefined && !(isObj(v.tag) && typeof v.tag.text === "string" && v.tag.text && k.text(v.tag.text) && opt(v.tag.on, (x) => typeof x === "boolean"))) k.fail(`${at}.tag`, "tag 要有 text, on 只能是布尔");
  if (!k.text(v.corner, true) || (v.hint !== undefined && !k.badge(v.hint))) k.fail(at, "corner / hint 不合法");
  if (v.tags !== undefined && !(Array.isArray(v.tags) && v.tags.length <= MAX_POSTER_TAGS && v.tags.every((x) => typeof x === "string" && x && k.text(x)))) k.fail(`${at}.tags`, `tags 至多 ${MAX_POSTER_TAGS} 个非空字符串`);
  for (const a of ["action", "quick", "aux"] as const) if (v[a] !== undefined) k.action(`${at}.${a}`, v[a]);
  if (v.menu !== undefined) k.action(`${at}.menu`, { call: "menu", label: "海报菜单", menu: v.menu });
}

/** posters 节点的排法。 */
export const posterLayoutOk = (v: unknown) => v === undefined || (VIEW_POSTER_LAYOUTS as readonly unknown[]).includes(v);

function rating(k: Checker, at: string, r: O): void {
  const max = r.max === undefined ? VIEW_RATING_MAX : r.max;
  if (!(Number.isInteger(max) && (max as number) >= 1 && (max as number) <= VIEW_RATING_MAX)) return k.fail(at, `max 是 1 到 ${VIEW_RATING_MAX} 的整数`);
  if (!(typeof r.score === "number" && Number.isFinite(r.score) && r.score >= 0 && r.score <= (max as number))) k.fail(at, `score 是 0 到 max (${String(max)}) 的数`);
  if (!opt(r.mine, (x) => int0(x) && (x as number) <= (max as number))) k.fail(at, `mine 是 0 到 max (${String(max)}) 的整数`);
  if (!opt(r.count, int0) || !opt(r.rank, (x) => int0(x) && (x as number) > 0) || !k.text(r.label, true)) k.fail(at, "count 是非负整数, rank 是正整数, label 太长");
  if (r.action !== undefined) k.action(`${at}.action`, r.action);
}

/** hero / rating / sheet 节点, 由 checkPluginView 调; inSheet: 是否已在一个弹层里。 */
export function checkMediaNode(k: Checker, at: string, n: O, inSheet: boolean): void {
  switch (n.t) {
    case "rating":
      return rating(k, at, n);
    case "hero":
      if (!k.text(n.title) || !k.text(n.sub, true) || !img(n.cover) || !img(n.backdrop)) k.fail(at, "hero 要有 title, cover / backdrop 只能是 https 地址, sub 太长");
      if (n.facts !== undefined) (Array.isArray(n.facts) && n.facts.length > MAX_HERO_FACTS ? k.fail(at, `facts 最多 ${MAX_HERO_FACTS} 格`) : k.cells(`${at}.facts`, n.facts));
      if (n.badges !== undefined && !(Array.isArray(n.badges) && n.badges.length <= MAX_HERO_FACTS && n.badges.every(k.badge))) k.fail(at, `badges 至多 ${MAX_HERO_FACTS} 个`);
      if (n.rating !== undefined) (isObj(n.rating) ? rating(k, `${at}.rating`, n.rating) : k.fail(at, "rating 要是对象"));
      if (n.actions === undefined) return;
      if (!Array.isArray(n.actions) || n.actions.length > MAX_HERO_ACTIONS) return k.fail(at, `actions 至多 ${MAX_HERO_ACTIONS} 个`);
      return n.actions.forEach((a, i) => k.action(`${at}.actions[${i}]`, a));
    case "sheet":
      if (inSheet) k.fail(at, "弹层里不能再放 sheet");
      if (!k.text(n.label) || !n.label || !k.text(n.title, true) || !k.text(n.icon, true) || !(n.tone === undefined || n.tone === "default" || n.tone === "primary")) k.fail(at, "sheet 要有 label (按钮文字), title / icon 太长, tone 只能是 default / primary");
      return k.nodes(`${at}.nodes`, n.nodes);
  }
}
