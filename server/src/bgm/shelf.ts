import { BGM_CODE_BAD_TOKEN, BGM_COLLECTION_LABEL, BGM_COLLECTION_TYPES, type BgmCollection, type BgmCollectionType, type BgmStatus, type PluginView, type ViewNode, type ViewPoster, type ViewReply } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { detailAction } from "./detail";
import type { BgmService } from "./service";
import { BgmPending, loadingNodes } from "./lazy";

// 我的收藏 (#952): 五状态分类, 三种排序; 一类一次取至多 SHELF_MAX 部, 在服务端排
export const SHELF_CALL = "shelf";
export const SHELF_MAX = 100;
const WATCHING: BgmCollectionType = 3;
const DONE: BgmCollectionType = 2;
const SORTS = ["rate", "updated", "date"] as const;
type Sort = (typeof SORTS)[number];
const SORT_LABEL: Record<Sort, string> = { rate: "评分", updated: "更新时间", date: "放送日" };
const HOME = "home";
const DEFAULT = { type: WATCHING, sort: "updated" as Sort };

const desc = (a: string | number, b: string | number) => (a < b ? 1 : a > b ? -1 : 0);
// 评分: 我的评分优先, 没打分的排在打了分的后面, 再看站内评分
const rateKey = (c: BgmCollection) => c.rate * 100 + (c.subject.score ?? 0);
const ORDER: Record<Sort, (a: BgmCollection, b: BgmCollection) => number> = {
  rate: (a, b) => desc(rateKey(a), rateKey(b)),
  updated: (a, b) => desc(a.updatedAt, b.updatedAt),
  date: (a, b) => desc(a.subject.date ?? "", b.subject.date ?? ""),
};

/** 排序后的收藏; 不改入参。 */
export const sortShelf = (items: readonly BgmCollection[], sort: Sort): BgmCollection[] => [...items].sort(ORDER[sort]);

/** 次行随排序换: 评分排序看我的评分, 放送日排序看放送日, 更新时间排序看更新日。 */
function subOf(c: BgmCollection, sort: Sort): string | undefined {
  if (sort === "date") return c.subject.date;
  if (sort === "updated") return c.updatedAt ? `更新 ${c.updatedAt.slice(0, 10)}` : undefined;
  if (c.rate) return `我的 ★ ${c.rate}`;
  return c.subject.score ? `★ ${c.subject.score.toFixed(1)}` : undefined;
}

export function shelfPoster(c: BgmCollection, sort: Sort): ViewPoster {
  const s = c.subject;
  const p: ViewPoster = { id: String(s.id), title: s.nameCn || s.name || `#${s.id}`, action: detailAction(s.id) };
  if (s.cover) p.cover = s.cover;
  const sub = subOf(c, sort);
  if (sub) p.sub = sub;
  if (c.type === WATCHING || c.type === DONE) p.progress = { i: c.ep, label: "看到", ...(s.eps ? { n: s.eps } : {}) };
  return p;
}

const typeOf = (v: unknown): BgmCollectionType => {
  const n = Number(v);
  return (BGM_COLLECTION_TYPES as readonly number[]).includes(n) ? (n as BgmCollectionType) : DEFAULT.type;
};
const sortOf = (v: unknown): Sort => ((SORTS as readonly unknown[]).includes(v) ? (v as Sort) : DEFAULT.sort);
const back = () => ui.actions([ui.action(HOME, "返回番剧记录")]);
const failText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function picker(type: BgmCollectionType, sort: Sort): ViewNode {
  return ui.form(
    "shelf",
    [
      { name: "type", label: "分类", type: "select", value: String(type), options: BGM_COLLECTION_TYPES.map((t) => ({ value: String(t), label: BGM_COLLECTION_LABEL[t] })) },
      { name: "sort", label: "排序", type: "select", value: sort, options: SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] })) },
    ],
    [ui.action(SHELF_CALL, "看收藏")],
    true,
  );
}

/** 别人共享给我的片单 (#1192): 同一分类, 只读所有者已经取到的那份缓存, 不替他出网; 还没取过的说一句。 */
function friendNodes(svc: BgmService, uid: string, type: BgmCollectionType, sort: Sort): ViewNode[] {
  const label = BGM_COLLECTION_LABEL[type];
  return svc.friends(uid).map(({ owner, name }) => {
    const hit = svc.store.cached(`c:${owner}:${type}:${SHELF_MAX}:0`);
    const data = hit ? (JSON.parse(hit.body) as { items: BgmCollection[]; total: number }) : null;
    if (!data) return ui.group(`${name} 的${label}`, [ui.text(`${name} 还没打开过这一类收藏, 打开后这里就有`, { tone: "muted", size: "s" })]);
    return ui.group(`${name} 的${label}`, [ui.posters(sortShelf(data.items, sort).map((c) => shelfPoster(c, sort)), `${name} 还没有标成${label}的番`)], { count: `${data.total} 部` });
  });
}

/** 收藏内容 (已连接): 分类与排序下拉, 那一类的海报墙; 空分类与报错都有界面。主页 "收藏" 页签与收藏页共用。 */
export async function shelfNodes(svc: BgmService, uid: string, args: ViewArgs = {}): Promise<ViewNode[]> {
  const type = typeOf(args.type);
  const sort = sortOf(args.sort);
  const label = BGM_COLLECTION_LABEL[type];
  const retry = ui.action(SHELF_CALL, "重试", { args: { type, sort } });
  try {
    const r = await svc.collections(uid, type, SHELF_MAX, 0);
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次取到的收藏。${r.error ?? ""}`, { action: retry })] : [];
    const wall = ui.posters(sortShelf(r.data.items, sort).map((c) => shelfPoster(c, sort)), `还没有标成${label}的番。在搜索或放送里点开一部番就能加入。`);
    const more = r.data.total > r.data.items.length ? [ui.text(`只排了最近更新的 ${r.data.items.length} 部, 共 ${r.data.total} 部。`, { tone: "muted", size: "s" })] : [];
    return [picker(type, sort), ...head, ui.group(label, [wall, ...more], { count: `${r.data.total} 部` }), ...friendNodes(svc, uid, type, sort)];
  } catch (e) {
    if (e instanceof BgmPending) return [picker(type, sort), ...loadingNodes(label)];
    const relink = e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN;
    const bad = relink ? ui.banner("danger", "Bangumi 授权失效了, 到 \"我的\" 更换令牌后重新连接。", { title: "需要重新连接", action: ui.action(HOME, "返回番剧记录") }) : ui.banner("danger", `读不到${label}的收藏: ${failText(e)}`, { title: "bgm.tv 出错", action: retry });
    return [picker(type, sort), bad];
  }
}

/** 收藏页: 收藏内容加返回; 未连接引导回主页连接 (令牌为主, 不直跳授权)。 */
export async function shelfView(svc: BgmService, uid: string, st: BgmStatus, args: ViewArgs = {}): Promise<PluginView> {
  if (!st.linked) return ui.view([ui.section("我的收藏", [ui.empty("连接 Bangumi 后, 这里按想看, 在看, 看过, 搁置, 抛弃分类显示你的番。"), ui.actions([ui.action(HOME, "去连接", { tone: "primary" })])]), back()]);
  return ui.view([...(await shelfNodes(svc, uid, args)), back()]);
}


export async function actShelf(svc: BgmService, uid: string, args: ViewArgs): Promise<ViewReply> {
  return { view: await shelfView(svc, uid, svc.status(uid), args) };
}
