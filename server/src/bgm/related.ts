import type { BgmSubject, ViewNode, ViewPoster } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { BgmError } from "./client";
import { API, TTL } from "./constants";
import { graphNodes } from "./graph";
import { subjectOf } from "./model";
import type { BgmService } from "./service";

// 详情关联作品段 (#963): 读 bgm 公开接口 /v0/subjects/{id}/subjects, 走本插件 cache 表 (一天);
// 海报卡 + 关系角标, 点开进对应详情; 没有关联说清; 取不到有旧的照常给并提示, 没有就一行提示带重试, 不挡详情其它段
const KEY = "rel:";
const TITLE = "关联作品";
const MAX = 12;
const ANIME = 2;
const TYPE_LABEL: Record<number, string> = { 1: "书籍", 2: "动画", 3: "音乐", 4: "游戏", 6: "三次元" };
// 剧情相关的关系排前面
const PLOT = ["续集", "前传", "主线故事", "总集篇", "番外篇", "全集", "不同演绎", "衍生"];

export type BgmRelated = BgmSubject & { type?: number; relation: string };

/** 回包按白名单读: 坏条目丢掉。 */
export function relatedOf(v: unknown): BgmRelated[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const s = subjectOf(x);
    if (!s || typeof x !== "object" || x === null) return [];
    const o = x as Record<string, unknown>;
    const type = typeof o.type === "number" ? o.type : undefined;
    return [{ ...s, ...(type !== undefined ? { type } : {}), relation: typeof o.relation === "string" ? o.relation : "" }];
  });
}

const rank = (r: BgmRelated) => (r.type === ANIME ? 0 : 1) * 100 + (PLOT.includes(r.relation) ? PLOT.indexOf(r.relation) : PLOT.length);

/** 排序: 先动画, 同类里剧情相关在前, 其余保持 bgm 回包顺序。 */
export const sortRelated = (list: BgmRelated[]) => list.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);

function poster(r: BgmRelated): ViewPoster {
  const p: ViewPoster = { id: String(r.id), title: r.nameCn || r.name || `#${r.id}`, action: ui.action("detail", "看详情", { args: { subject: r.id } }) };
  if (r.cover) p.cover = r.cover;
  const kind = r.type !== undefined ? TYPE_LABEL[r.type] : undefined;
  if (kind) p.sub = kind;
  if (r.relation) p.badge = ui.badge(r.relation, PLOT.includes(r.relation) ? "primary" : "default");
  return p;
}

/** 读穿 cache 表: 新鲜不出网; 取不到有旧的回旧的并带原因; 都没有抛出。 */
async function load(svc: BgmService, id: number, now: number): Promise<{ list: BgmRelated[]; stale?: string }> {
  const key = `${KEY}${id}`;
  const hit = svc.store.cached(key);
  if (hit && now - hit.at < TTL.detail) return { list: JSON.parse(hit.body) as BgmRelated[] };
  try {
    const list = relatedOf(await svc.bgm.call(`${API}/v0/subjects/${id}/subjects`));
    svc.store.putCache(key, "", now, JSON.stringify(list));
    return { list };
  } catch (e) {
    if (!(e instanceof BgmError)) throw e;
    if (hit) return { list: JSON.parse(hit.body) as BgmRelated[], stale: e.message };
    throw e;
  }
}

/** 详情里的 "关联作品" 段, 默认收起; 未连接也能看。 */
export async function relatedNodes(svc: BgmService, id: number, now = Date.now()): Promise<ViewNode[]> {
  try {
    const r = await load(svc, id, now);
    const all = sortRelated(r.list);
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的关联作品。${r.stale}`)] : [];
    const more = all.length > MAX ? [ui.text(`还有 ${all.length - MAX} 部在 bgm.tv`, { tone: "muted", size: "s" })] : [];
    // 关系图谱 (#978): 同一份数据按关系分组, 同样收起
    return [ui.section(TITLE, [...head, ui.posters(all.slice(0, MAX).map(poster), "bgm.tv 上这部没有关联作品。"), ...more], { fold: true, summary: `${all.length} 部` }), ...graphNodes(all)];
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return [ui.section(TITLE, [ui.banner("warning", `关联作品暂时取不到: ${why}`, { action: ui.action("detail", "重试", { args: { subject: id } }) })], { fold: true, summary: "暂时取不到" })];
  }
}
