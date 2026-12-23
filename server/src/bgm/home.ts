import { BGM_CODE_BAD_TOKEN, type BgmCollection, type BgmDay, type BgmStatus, type PluginView, type ViewNode, type ViewPoster } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import { ui } from "../plugins/sdk/view";
import { calendarNodes, searchNodes, weekdayCn } from "./browse";
import { LIVE, PAGE_CALL, PAGE_MAX, VIA_OAUTH } from "./constants";
import { detailAction } from "./detail";
import { NO_FILTER, type SearchFilter } from "./filter";
import { outboxOf, outboxText, outboxTotal } from "./outbox";
import { itemRow, todayOf, unwatched, type BgmTodayItem } from "./remind";
import { BgmPending, loadingNodes } from "./lazy";
import type { BgmService } from "./service";
import { shelfNodes } from "./shelf";
import type { Pending } from "./store";

// 已连接主页 (#1069): 第一页签 "追番" 首屏是今日更新 / 待看与在看墙, 卡下常显 "看完下一集"; 收藏, 放送, 发现, 我的收进后面的页签
const WATCHING = 3;
const WISH = 1;
const failText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// find: 画搜索结果用的服务 (不会直连的客户端搜索要等结果, 重取会丢搜索词)
export type HomeOpt = { q?: string; f?: SearchFilter; now?: number; find?: BgmService };

/** 一部番一张海报: 中文名优先, 次行评分 (没有评分写放送日), 看到 ep / 总集数, 今日更新或看完了角标。 */
export function posterOf(c: BgmCollection, today: ReadonlySet<number>): ViewPoster {
  const s = c.subject;
  const p: ViewPoster = { id: String(s.id), title: s.nameCn || s.name || `#${s.id}`, progress: { i: c.ep, label: "看到", ...(s.eps ? { n: s.eps } : {}) } };
  if (s.cover) p.cover = s.cover;
  const sub = s.score ? `★ ${s.score.toFixed(1)}` : s.date;
  if (sub) p.sub = sub;
  if (today.has(s.id)) p.badge = ui.badge("今日更新", "primary");
  else if (s.eps && c.ep >= s.eps) p.badge = ui.badge("看完了", "success");
  return p;
}

async function calendarOf(svc: BgmService): Promise<BgmDay[]> {
  const r = await svc.calendar().catch(() => null);
  return r?.data ?? [];
}

/**
 * 在看卡 (#927): 本地待写的进度先叠上去 (bgm 已经追上的待写顺手清掉); 点卡进详情,
 * 没看完的卡下常显 "看完第 n 集" (quick), 一点写回, 不用进详情。
 */
function watchingPoster(svc: BgmService, uid: string, c: BgmCollection, today: ReadonlySet<number>, pend: ReadonlyMap<number, Pending>): ViewPoster {
  const p = pend.get(c.subject.id);
  if (p && p.ep <= c.ep) svc.store.dropPending(uid, p.subject, p.ep);
  const ep = p && p.ep > c.ep ? p.ep : c.ep;
  const poster = posterOf({ ...c, ep }, today);
  if (ep > c.ep) poster.badge = ui.badge("待写回", "warning");
  poster.action = detailAction(c.subject.id);
  if (!c.subject.eps || ep < c.subject.eps) poster.quick = ui.action(PAGE_CALL.next, `看完第 ${ep + 1} 集`, { tone: "primary", args: { subject: c.subject.id, ep: ep + 1 } });
  return poster;
}

/** 今日更新 / 待看: 只列待看的, 行尾常显看完下一集; 放送表取不到就不出这块, 在看墙照常。 */
function todayNodes(items: BgmTodayItem[]): ViewNode[] {
  const todo = items.filter(unwatched);
  const count = `${items.length} 部更新 · ${todo.length} 部待看`;
  // 没有待看时只给一行淡字, 不占首屏, 在看墙往上提
  const body = todo.length ? ui.list(todo.map((x) => itemRow(x, PAGE_CALL.next))) : ui.text(items.length ? "今天更新的都看到最新了。" : "在看的番今天都没有更新。", { tone: "muted", size: "s" });
  return [ui.group("今日更新", [body], { count })];
}

async function chaseNodes(svc: BgmService, uid: string, now: number): Promise<ViewNode[]> {
  try {
    const [r, days] = await Promise.all([svc.collections(uid, WATCHING, PAGE_MAX, 0), calendarOf(svc)]);
    // 先拼今日更新 (读待写叠加), 再拼海报 (顺手清掉 bgm 已追上的待写)
    const upd = days.length ? todayNodes(todayOf(svc, uid, days, r.data.items, now)) : [];
    const today = new Set(days.find((d) => d.weekday === weekdayCn(now))?.items.map((s) => s.id) ?? []);
    const pend = new Map(svc.store.pending(uid).map((p) => [p.subject, p]));
    const wall = ui.posters(r.data.items.map((c) => watchingPoster(svc, uid, c, today, pend)), "还没有在看的番。在 \"发现\" 或 \"放送\" 里点开一部番加入在看, 这里就会出现。");
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次取到的数据。${r.error ?? ""}`, { action: ui.action(PAGE_CALL.retry, "重试") })] : [];
    const box = outboxOf(svc, uid);
    if (outboxTotal(box)) head.push(ui.banner("warning", outboxText(box), { title: "待写回", action: ui.action(PAGE_CALL.sync, "重试写回") }));
    return [...head, ...upd, ui.group("在看", [wall], { count: `${r.data.total} 部` })];
  } catch (e) {
    if (e instanceof BgmPending) return loadingNodes("在看");
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return [ui.banner("danger", "Bangumi 令牌失效或过期了, 到 \"我的\" 更换令牌重新连接。", { title: "需要重新连接", action: ui.action(PAGE_CALL.repat, "更换令牌") })];
    return [ui.banner("danger", `读不到在看列表: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(PAGE_CALL.retry, "重试") })];
  }
}

/** 我的: 账号, 方式, 到期; 更换令牌 (框不预填) 与断开。令牌本身任何时候都不出现。 */
function mineNodes(st: BgmStatus): ViewNode[] {
  const cells = [ui.cell("账号", st.user || "-"), ui.cell("方式", st.via === VIA_OAUTH ? "跳转授权" : "个人令牌")];
  const facts = st.expiresAt ? [...cells, { label: "到期", time: ui.time(st.expiresAt, "in") }] : cells;
  const acts = [ui.action(PAGE_CALL.repat, "更换令牌"), ui.action(PAGE_CALL.unlink, "断开", { tone: "danger", confirm: "断开 Bangumi? 令牌会从服务端删掉, 没写上 bgm 的进度仍留在本地。" })];
  return [ui.section("Bangumi 账号", [ui.kv(facts), ui.actions(acts)])];
}

/** 已连接主页: 五个页签, 追番在前; 搜索结果画在 "发现" 页签 (客户端按页签 id 记着当前页)。 */
export async function homeView(svc: BgmService, uid: string, st: BgmStatus, opt: HomeOpt = {}): Promise<PluginView> {
  const now = opt.now ?? svc.now();
  const [chase, shelf, cal, find] = await Promise.all([chaseNodes(svc, uid, now), shelfNodes(svc, uid, { type: WISH }), calendarNodes(svc, now), searchNodes(opt.find ?? svc, opt.q ?? "", opt.f ?? NO_FILTER, now)]);
  const tabs = ui.tabs([ui.tab("chase", "追番", chase), ui.tab("shelf", "收藏", shelf), ui.tab("air", "放送", cal), ui.tab("find", "发现", find), ui.tab("me", "我的", mineNodes(st))]);
  return ui.view([tabs], { refresh: LIVE });
}
