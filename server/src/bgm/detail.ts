import { BGM_CODE_BAD_TOKEN, BGM_COLLECTION_LABEL, type BgmCollectionType, type BgmMine, type BgmStatus, type BgmSubjectDetail, type PluginView, type ViewAction, type ViewCell, type ViewNode, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { castNodes } from "./cast";
import { clipSummary } from "./model";
import { relatedNodes } from "./related";
import { reviewNodes } from "./review";
import type { BgmService } from "./service";

// 详情与加入想看 / 在看 (#939); 搜索与放送的海报点开到这里, 在看卡点按仍是看完下一集 (#927)
export const DETAIL_CALL = { detail: "detail", collect: "collect", home: "home", oauth: "oauth", status: "status", uncollect: "uncollect" } as const;
// 状态下拉 (#2204, 学 Animeko): 想看 / 在看 / 看过 / 搁置 / 抛弃, 最后是取消收藏
const WATCHING: BgmCollectionType = 3;
const WATCHED: BgmCollectionType = 2;
const MENU_TYPES: readonly BgmCollectionType[] = [1, WATCHING, WATCHED, 4, 5];
const subjectPage = (id: number) => `https://bgm.tv/subject/${id}`;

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

/** 我的状态: 没连接引导连接; 连上了给当前状态, 进度与加入按钮; 本地有没写回的状态给提示与重试。 */
function mineNodes(svc: BgmService, uid: string, st: BgmStatus, d: BgmSubjectDetail, mine: BgmMine): ViewNode[] {
  if (!st.linked) {
    // 令牌为主 (#1069): 回主页的引导页连接, 不直跳授权
    return [ui.section("我的", [ui.empty("连接 Bangumi 后可以把这部番加入想看或在看, 还能打分和写短评。"), ui.actions([ui.action(DETAIL_CALL.home, "去连接", { tone: "primary" })])])];
  }
  const want = svc.store.wants(uid).find((w) => w.subject === d.id);
  const cur = want ? (want.type as BgmCollectionType) : mine?.type;
  // 本地待写的进度叠上去 (#927); 在看且没看完给 "✓ 看完第 n 话" 一键 (收尾 #8710: 在看墙点卡改进详情)
  const pend = svc.store.pending(uid).find((p) => p.subject === d.id);
  const ep = Math.max(mine?.ep ?? 0, pend?.ep ?? 0);
  const cells = mine || pend ? [ui.cell("进度", `看到 ${ep}${d.eps ? ` / ${d.eps}` : ""} 话${pend ? " (待写回)" : ""}`)] : [];
  const next = cur === WATCHING && (!d.eps || ep < d.eps) ? [ui.action("next", `✓ 看完第 ${ep + 1} 话`, { args: { subject: d.id, ep: ep + 1, from: DETAIL_CALL.detail } })] : [];
  const head = want ? [ui.banner("warning", `"${BGM_COLLECTION_LABEL[want.type as BgmCollectionType] ?? "收藏"}" 先记在本地, 还没写回 bgm.tv。${want.error}`, { title: "待写回", action: ui.action(DETAIL_CALL.collect, "重试写回", { args: { subject: d.id, type: want.type } }) })] : [];
  return [...head, ui.section("我的", [ui.actions([statusMenu(d, cur, d.eps ? d.eps - ep : 0), ...next]), ...(cells.length ? [ui.kv(cells)] : [])])];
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

/** 详情: 大封面, 中文名与原名, 评分, 集数, 放送日, 简介, 我的状态与进度。 */
export async function detailView(svc: BgmService, uid: string, id: number): Promise<PluginView> {
  try {
    const st = svc.status(uid);
    const cast = castNodes(svc, id); // 与详情并行读, 自己兜错 (#960)
    const [d, mine] = await Promise.all([svc.detail(id), svc.mine(uid, id).then((r) => ({ ok: true as const, data: r.data }), (e: unknown) => ({ ok: false as const, e }))]);
    const info = d.data;
    const top: ViewNode[] = [...(info.cover ? [ui.image(info.cover, info.nameCn || info.name)] : []), ui.kv(facts(info)), ...(info.summary ? [ui.text(clipSummary(info.summary))] : [ui.empty("bgm.tv 上还没有简介。")])];
    const head = d.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的资料。${d.error ?? ""}`, { action: ui.action(DETAIL_CALL.detail, "重试", { args: { subject: id } }) })] : [];
    const my = mine.ok ? [...mineNodes(svc, uid, st, info, mine.data), ...reviewNodes(svc, uid, st, id, mine.data)] : mineFail(mine.e, id);
    // 集数格子 (#942): 连上且读得到我的状态才给 (没连接由 "我的" 段引导, 授权失效由 mineFail 提示)
    const eps = svc.eps && st.linked && mine.ok ? [ui.section("集数", await svc.eps.nodes(uid, id))] : [];
    const title = info.nameCn && info.name && info.nameCn !== info.name ? `${info.nameCn} · ${info.name}` : info.nameCn || info.name || `#${id}`;
    // 关联作品 (#963): 公开资料, 未连接也给
    const rel = await relatedNodes(svc, id);
    return ui.view([...head, ui.section(title, top), ...my, ...eps, ...(await cast), ...rel, ui.actions([back()])]);
  } catch (e) {
    return ui.view([ui.banner("danger", `读不到这部番的资料: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(DETAIL_CALL.detail, "重试", { args: { subject: id } }) }), ui.actions([back()])]);
  }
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
    return { view: await detailView(svc, uid, id), toast: r.synced ? `已改成${label}${done}` : `状态先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 可以重试写回${done}` };
  } catch (e) {
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { view: await detailView(svc, uid, id), toast: e.message };
    throw e;
  }
}
