import { BGM_CODE_BAD_TOKEN, BGM_COLLECTION_LABEL, type BgmCollectionType, type BgmMine, type BgmReply, type BgmStatus, type BgmSubjectDetail, type PluginView, type ViewAction, type ViewCell, type ViewNode, type ViewPatch, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { castNodes } from "./cast";
import { clipSummary } from "./model";
import { relatedNodes } from "./related";
import { reviewNodes } from "./review";
import type { BgmService } from "./service";
import { wbNote } from "./outbox";

// 详情与加入想看 / 在看 (#939); 搜索与放送的海报点开到这里, 在看卡点按仍是看完下一集 (#927)
export const DETAIL_CALL = { detail: "detail", collect: "collect", home: "home", oauth: "oauth", status: "status", uncollect: "uncollect" } as const;
// 状态下拉 (#2204, 学 Animeko): 想看 / 在看 / 看过 / 搁置 / 抛弃, 最后是取消收藏
const WATCHING: BgmCollectionType = 3;
const WATCHED: BgmCollectionType = 2;
const MENU_TYPES: readonly BgmCollectionType[] = [1, WATCHING, WATCHED, 4, 5];
const subjectPage = (id: number) => `https://bgm.tv/subject/${id}`;
// 局部替换的键: 点集数, 看完下一话, 改状态只换 track, eps 与评价 (键 rate, 在 review.ts) 三块; status, progress 在 track 里
export const DETAIL_KEY = { track: "track", status: "status", progress: "progress", eps: "eps" } as const;
const COVER_H = 140;
const SUMMARY_PEEK = 40;

const failText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const back = () => ui.action(DETAIL_CALL.home, "返回番剧记录");

/** 海报的点开动作: 看详情。 */
export const detailAction = (id: number) => ui.action(DETAIL_CALL.detail, "看详情", { args: { subject: id } });

function facts(d: BgmSubjectDetail): ViewCell[] {
  const out: ViewCell[] = [];
  if (d.score) out.push(ui.cell("评分", `★ ${d.score.toFixed(1)}${d.votes ? ` (${d.votes} 人)` : ""}`, "primary"));
  if (d.rank) out.push(ui.cell("排名", `#${d.rank}`));
  if (d.eps) out.push(ui.cell("集数", `${d.eps} 集`));
  if (d.date) out.push(ui.cell("放送", d.date));
  return out;
}

/** 我的状态 (键 track): 没连接引导连接; 连上了给状态下拉, 看完下一话与进度一行; 本地有没写回的状态给提示与重试。 */
function mineNodes(svc: BgmService, uid: string, st: BgmStatus, d: BgmSubjectDetail, mine: BgmMine): ViewNode {
  if (!st.linked) {
    // 令牌为主 (#1069): 回主页的引导页连接, 不直跳授权
    return ui.section("我的", [ui.empty("连接 Bangumi 后可以把这部番加入想看或在看, 还能打分和写短评。"), ui.actions([ui.action(DETAIL_CALL.home, "去连接", { tone: "primary" })])], { key: DETAIL_KEY.track });
  }
  const want = svc.store.wants(uid).find((w) => w.subject === d.id);
  // 本地待写的状态与进度叠上去 (#927); 在看且没看完给 "✓ 看完第 n 话" 一键
  const cur = want ? (want.type as BgmCollectionType) : mine?.type;
  const pend = svc.store.pending(uid).some((p) => p.subject === d.id);
  const ep = mineNow(svc, uid, d.id, mine)?.ep ?? 0;
  const progress = mine || pend ? [ui.text(`看到第 ${ep}${d.eps ? ` / ${d.eps}` : ""} 话${pend ? " (待写回)" : ""}`, { key: DETAIL_KEY.progress })] : [];
  const next = cur === WATCHING && (!d.eps || ep < d.eps) ? [ui.action("next", `✓ 看完第 ${ep + 1} 话`, { args: { subject: d.id, ep: ep + 1, from: DETAIL_CALL.detail } })] : [];
  const head = want ? [ui.banner("warning", `"${BGM_COLLECTION_LABEL[want.type as BgmCollectionType] ?? "收藏"}" 先记在本地, 还没写回 bgm.tv。${wbNote(svc, uid, "w", d.id, want.error)}`, { title: "待写回", action: ui.action(DETAIL_CALL.collect, "重试写回", { args: { subject: d.id, type: want.type } }) })] : [];
  return ui.section("我的", [...head, { ...ui.actions([statusMenu(d, cur, d.eps ? d.eps - ep : 0), ...next]), key: DETAIL_KEY.status }, ...progress], { key: DETAIL_KEY.track });
}

/** 我的收藏叠上本地待写 (状态与进度): 详情 "我的" 段与前端接口 (#2624) 同一套; 没收藏也没待写是 null。 */
export function mineNow(svc: BgmService, uid: string, id: number, mine: BgmMine): BgmMine {
  const want = svc.store.wants(uid).find((w) => w.subject === id);
  const pend = svc.store.pending(uid).find((p) => p.subject === id);
  if (!mine && !want && !pend) return null;
  const type = want ? (want.type as BgmCollectionType) : mine?.type;
  const base = mine ?? { type: type ?? WATCHING, ep: 0, rate: 0, comment: "", tags: [] };
  return { ...base, type: type ?? base.type, ep: Math.max(base.ep, pend?.ep ?? 0) };
}

/**
 * 状态下拉 (#2204): 按钮写 "● 在看 ▾" (没收藏写 "＋ 收藏 ▾"), 点开列五种状态与取消收藏, 当前这项前面打 ✓;
 * 改成看过且还有 left 集没看时先确认: "全部标看过" 连集数一起标满, "只改状态" 只改收藏状态。
 * bgm.tv 开放接口没有删除收藏, 取消收藏打开条目页让用户在那里删。
 */
export function statusMenu(d: Pick<BgmSubjectDetail, "id">, cur: BgmCollectionType | undefined, left: number): ViewAction {
  const items: ViewAction[] = MENU_TYPES.map((t) => {
    const label = `${t === cur ? "✓ " : ""}${BGM_COLLECTION_LABEL[t]}`;
    const args = { subject: d.id, type: t };
    if (t !== WATCHED || left <= 0 || t === cur) return ui.action(DETAIL_CALL.collect, label, { args });
    const ask = `改成看过? 还有 ${left} 话没标看过。选「全部标看过」连集数一起标满, 选「只改状态」只改收藏状态。`;
    return { ...ui.action(DETAIL_CALL.collect, label, { args: { ...args, all: true }, confirm: ask }), yes: "全部标看过", alt: ui.action(DETAIL_CALL.collect, "只改状态", { args }) };
  });
  if (cur) items.push(ui.action(DETAIL_CALL.uncollect, "取消收藏", { tone: "danger", args: { subject: d.id } }));
  return { ...ui.action(DETAIL_CALL.status, cur ? `● ${BGM_COLLECTION_LABEL[cur]} ▾` : "＋ 收藏 ▾", { tone: "primary" }), menu: items };
}

type Track = { d: BgmReply<BgmSubjectDetail>; nodes: ViewNode[]; patch: ViewPatch[] | null };

/** 追番首屏 (#2204): 我的状态与进度, 集数格, 我的评价; 详情, 收藏与集数格并行读。读不到我的收藏只给错误条, 没有局部替换。 */
async function track(svc: BgmService, uid: string, id: number): Promise<Track> {
  const st = svc.status(uid);
  const mineP = svc.mine(uid, id).then((r) => ({ ok: true as const, data: r.data }), (e: unknown) => ({ ok: false as const, e }));
  const [d, mine, eps] = await Promise.all([svc.detail(id), mineP, svc.eps && st.linked ? svc.eps.nodes(uid, id) : null]);
  if (!mine.ok) return { d, nodes: mineFail(mine.e, id), patch: null };
  // 集数格子 (#942): 连上且读得到我的状态才给
  const parts = [mineNodes(svc, uid, st, d.data, mine.data), eps ? ui.section("集数", eps, { key: DETAIL_KEY.eps }) : null, reviewNodes(svc, uid, st, id, mine.data)].filter((n): n is ViewNode => n !== null);
  return { d, nodes: parts, patch: parts.map((n) => ui.patch(n.key!, n)) };
}

/** 简介收起时露的一行。 */
const peek = (s: string) => {
  const one = [...s.replace(/\s+/g, " ").trim()];
  return one.length > SUMMARY_PEEK ? `${one.slice(0, SUMMARY_PEEK).join("")}…` : one.join("");
};

/** 详情: 首屏是小封面与标题, 我的状态与进度, 集数格, 评分; 简介, 角色与声优, 关联作品, 关系图谱收起在下面。 */
export async function detailView(svc: BgmService, uid: string, id: number): Promise<PluginView> {
  try {
    // 角色与关联是公开资料, 与首屏并行读, 自己兜错 (#960, #963)
    const cast = castNodes(svc, id);
    const rel = relatedNodes(svc, id);
    const t = await track(svc, uid, id);
    const info = t.d.data;
    const title = info.nameCn && info.name && info.nameCn !== info.name ? `${info.nameCn} · ${info.name}` : info.nameCn || info.name || `#${id}`;
    const top: ViewNode[] = [...(info.cover ? [{ ...ui.image(info.cover, info.nameCn || info.name), height: COVER_H }] : []), ui.kv(facts(info))];
    const head = t.d.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的资料。${t.d.error ?? ""}`, { action: ui.action(DETAIL_CALL.detail, "重试", { args: { subject: id } }) })] : [];
    const intro = info.summary ? ui.section("简介", [ui.text(clipSummary(info.summary))], { fold: true, summary: peek(info.summary) }) : ui.section("简介", [ui.empty("bgm.tv 上还没有简介。")], { fold: true, summary: "还没有简介" });
    return ui.view([...head, ui.section(title, top), ...t.nodes, intro, ...(await cast), ...(await rel), ui.actions([back()])]);
  } catch (e) {
    return ui.view([ui.banner("danger", `读不到这部番的资料: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(DETAIL_CALL.detail, "重试", { args: { subject: id } }) }), ui.actions([back()])]);
  }
}

/** 详情里点了集数, 看完下一话或改状态: 只换我的状态, 集数格与评价三块; 读不到我的收藏就整页重画。 */
export async function detailPatch(svc: BgmService, uid: string, id: number): Promise<Pick<ViewReply, "view" | "patch">> {
  const t = await track(svc, uid, id).catch(() => null);
  return t?.patch ? { patch: t.patch } : { view: await detailView(svc, uid, id) };
}

function mineFail(e: unknown, id: number): ViewNode[] {
  if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return [ui.banner("danger", "Bangumi 授权失效了, 回到番剧记录断开后重新连接。", { title: "需要重新连接", action: back() })];
  return [ui.banner("warning", `读不到我的收藏状态: ${failText(e)}`, { action: ui.action(DETAIL_CALL.detail, "重试", { args: { subject: id } }) })];
}

const subjectArg = (args: ViewArgs): number => {
  const id = args.subject;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目");
  return id;
};

/** detail: 打开详情; collect: 改收藏状态 (all 时连集数标满; 没连接时引导连接, 写不上留待写可重试); uncollect: 打开 bgm 条目页去删。 */
export async function actDetail(svc: BgmService, uid: string, call: string, args: ViewArgs): Promise<ViewReply> {
  const id = subjectArg(args);
  if (call === DETAIL_CALL.detail) return { view: await detailView(svc, uid, id) };
  if (call === DETAIL_CALL.uncollect) return { go: subjectPage(id), toast: "bgm.tv 的开放接口不支持取消收藏, 已打开条目页, 在那里删除收藏" };
  const type = args.type;
  if (typeof type !== "number" || !(type in BGM_COLLECTION_LABEL)) throw new ApiFail(400, CODE_BAD_REQUEST, "收藏状态只能是 1 到 5");
  const label = BGM_COLLECTION_LABEL[type as BgmCollectionType];
  if (!svc.status(uid).linked) return { view: await detailView(svc, uid, id), toast: "先连接 Bangumi, 再加入" + label };
  try {
    // 全部标看过 (#2204): 先把集数标满再改状态; 集数没写上照样改状态, 待写的进度留着可重试
    const eps = args.all === true ? (await svc.detail(id)).data.eps : undefined;
    const p = eps ? await svc.progress(uid, id, eps) : null;
    const r = await svc.collect(uid, id, type);
    const done = p && !p.synced ? `, 集数先记在本地 (${p.error ?? ""})` : p ? `, ${eps} 话都标看过了` : "";
    return { ...(await detailPatch(svc, uid, id)), toast: r.synced ? `已改成${label}${done}` : `状态先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 可以重试写回${done}` };
  } catch (e) {
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { view: await detailView(svc, uid, id), toast: e.message };
    throw e;
  }
}
