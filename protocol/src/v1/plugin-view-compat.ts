import { MAX_VIEW_FACTS, type PluginView, type ViewAction, type ViewCell, type ViewNode, type ViewReply } from "./plugin-view";
import { MAX_VIEW_MENU, MAX_VIEW_STARS, VIEW_OPTIMISTIC, type ViewChip, type ViewPatch } from "./plugin-view-ext";
import { VIEW_RATING_MAX, type ViewHeroNode, type ViewPoster, type ViewRatingBody, type ViewSheetNode } from "./plugin-view-media";

// 新节点与新字段的能力标记 (#2351): 客户端在界面, 动作与插槽请求上带 ?vf=hero,rating,..., 列出自己画得了的;
// 宿主下发前按它降级 (downgradeView), 没带 vf 的旧端一律拿到只含老节点的界面, 插件不用分端, 也不用自己写 fallback。
export const VIEW_FEATS = ["hero", "rating", "sheet", "rail", "rows", "aux", "chip", "cover", "stars", "block", "optimistic"] as const;
export type ViewFeat = (typeof VIEW_FEATS)[number];
export const QUERY_VIEW_FEATS = "vf";
const SEP = ",";
const NONE: ReadonlySet<ViewFeat> = new Set();
const RATING_LABEL = "评分";
const HERO_POSTER = "hero";
const SECTION = "section" as const;

/** 客户端拼查询串用。 */
export const viewFeatsQuery = (feats: readonly ViewFeat[]): string => feats.join(SEP);

/** 读 ?vf=; 不认识的名字丢掉 (新端对旧宿主), 没带就是空集 (旧端)。 */
export function parseViewFeats(raw: string | null | undefined): ReadonlySet<ViewFeat> {
  if (!raw) return NONE;
  return new Set(raw.split(SEP).filter((x): x is ViewFeat => (VIEW_FEATS as readonly string[]).includes(x)));
}

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const keyed = (n: O): { key?: string } => (typeof n.key === "string" ? { key: n.key } : {});

/** 评分换成几格小事实: 评分, 人数, 排名, 我的评分。 */
export function ratingCells(r: ViewRatingBody): ViewCell[] {
  const max = r.max ?? VIEW_RATING_MAX;
  const out: ViewCell[] = [{ label: r.label ?? RATING_LABEL, value: max === VIEW_RATING_MAX ? String(r.score) : `${r.score} / ${max}` }];
  if (r.count !== undefined) out.push({ label: "人数", value: String(r.count) });
  if (r.rank !== undefined) out.push({ label: "排名", value: `#${r.rank}` });
  if (r.mine) out.push({ label: "我的评分", value: String(r.mine) });
  return out;
}

// hero 退成一段: 单张海报 (封面, 标题, 次行) + 元信息与评分的小事实 + 按钮
function heroSection(n: ViewHeroNode & O): ViewNode {
  const poster: ViewPoster = { id: HERO_POSTER, title: n.title, ...(n.cover ? { cover: n.cover } : {}), ...(n.sub ? { sub: n.sub } : {}), ...(n.badges?.length ? { badge: n.badges[0] } : {}) };
  const cells = [...(n.facts ?? []), ...(n.rating ? ratingCells(n.rating) : [])];
  const nodes: ViewNode[] = [{ t: "posters", items: [poster] }];
  if (cells.length) nodes.push({ t: "kv", items: cells });
  const acts = [...(n.actions ?? []), ...(n.rating?.action ? [n.rating.action] : [])];
  if (acts.length) nodes.push({ t: "actions", items: acts });
  return { t: SECTION, ...keyed(n), nodes };
}

function node(n: O, has: ReadonlySet<ViewFeat>): O {
  switch (n.t) {
    case "hero":
      return has.has("hero") ? n : (heroSection(n as ViewHeroNode & O) as O);
    case "rating": {
      if (has.has("rating")) return n;
      const kv: O = { t: "kv", items: ratingCells(n as unknown as ViewRatingBody) };
      return n.action ? { t: SECTION, ...keyed(n), nodes: [kv, { t: "actions", items: [n.action] }] } : { ...kv, ...keyed(n) };
    }
    case "sheet": {
      if (has.has("sheet")) return n;
      const s = n as unknown as ViewSheetNode;
      return { t: SECTION, ...keyed(n), title: s.title ?? s.label, fold: true, nodes: s.nodes };
    }
    case "posters": {
      const { layout, ...rest } = n;
      const keep = (layout === "rail" && has.has("rail")) || (layout === "rows" && has.has("rows"));
      const items = has.has("aux") ? rest.items : (rest.items as O[]).map(auxToMenu);
      return { ...rest, items, ...(keep ? { layout } : {}) };
    }
    case "chips":
      return has.has("chip") ? n : { ...n, items: (n.items as (string | ViewChip)[]).map((c) => (typeof c === "string" ? c : c.count === undefined ? c.text : `${c.text} ${c.count}`)) };
    case "actions": {
      if (has.has("block")) return n;
      const { block: _, ...rest } = n;
      return rest;
    }
    default:
      return n;
  }
}

// 旧端不画次按钮: 放进长按菜单 (菜单满了就丢)
function auxToMenu(p: O): O {
  if (!p.aux) return p;
  const { aux, ...rest } = p;
  const menu = (rest.menu as ViewAction[] | undefined) ?? [];
  return menu.length < MAX_VIEW_MENU ? { ...rest, menu: [...menu, aux as ViewAction] } : rest;
}

// 不是节点的对象: 动作去掉 optimistic, 行去掉 cover, stars 换成一格小事实
function plain(o: O, has: ReadonlySet<ViewFeat>): O {
  let out = o;
  if (typeof o.call === "string" && o[VIEW_OPTIMISTIC] !== undefined && !has.has("optimistic")) {
    const { [VIEW_OPTIMISTIC]: _, ...rest } = out;
    out = rest;
  }
  if (isObj(o.cover) && !has.has("cover")) {
    const { cover: _, ...rest } = out;
    out = rest;
  }
  if (isObj(o.stars) && !has.has("stars")) {
    const { stars, ...rest } = out as O & { stars: { value: number; max?: number } };
    const facts = (rest.facts as ViewCell[] | undefined) ?? [];
    const cell: ViewCell = { label: RATING_LABEL, value: `${stars.value} / ${stars.max ?? MAX_VIEW_STARS}` };
    out = facts.length < MAX_VIEW_FACTS ? { ...rest, facts: [...facts, cell] } : rest;
  }
  return out;
}

function down(v: unknown, has: ReadonlySet<ViewFeat>): unknown {
  if (Array.isArray(v)) return v.map((x) => down(x, has));
  if (!isObj(v)) return v;
  const kids: O = {};
  for (const [k, x] of Object.entries(v)) kids[k] = typeof x === "object" && x !== null ? down(x, has) : x;
  return typeof kids.t === "string" ? node(kids, has) : plain(kids, has);
}

/** 按客户端能力降级一棵界面: 不认识的节点换成老节点 (hero 退成海报加小事实的一段, rating 退成小事实, sheet 退成收起的一段, rows / rail 退成海报墙), 新字段换成老写法或去掉; key 保留, 局部替换照常。 */
export function downgradeView(v: PluginView, has: ReadonlySet<ViewFeat>): PluginView {
  return down(v, has) as PluginView;
}

/** 动作回包同样降级 (整份界面与 patch 里的节点)。 */
export function downgradeReply(r: ViewReply, has: ReadonlySet<ViewFeat>): ViewReply {
  return { ...r, ...(r.view ? { view: downgradeView(r.view, has) } : {}), ...(r.patch ? { patch: down(r.patch, has) as ViewPatch[] } : {}) };
}

/** 界面内容的弱 ETag (FNV-1a, 36 进制): 宿主据它回 304, 客户端缓存秒开后校对用。 */
export function viewEtag(body: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) h = Math.imul(h ^ body.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** 本机界面缓存的键 (切点 ui.pview.cache): 账号, 插件, 界面, 插槽与 ctx (按键排序); 两端同算法, 切账号不串。 */
export function viewCacheKey(acct: string, plugin: string, view: string, slot?: string, ctx?: Record<string, string>): string {
  const c = Object.entries(ctx ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([acct, plugin, view, slot ?? "", c]);
}
