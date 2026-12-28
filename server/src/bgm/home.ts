import { BGM_CODE_BAD_TOKEN, BGM_COLLECTION_LABEL, MAX_POSTER_TAGS, type BgmCollection, type BgmDay, type BgmStatus, type BgmSubject, type PluginView, type ViewNode, type ViewPoster } from "@hx-aioa/protocol";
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
const WATCHED = 2;
const WISH = 1;
const failText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// find: 画搜索结果用的服务 (不会直连的客户端搜索要等结果, 重取会丢搜索词)
// tag (#2204): 在看墙当前筛的 #标签, 空是全部
export type HomeOpt = { q?: string; f?: SearchFilter; now?: number; find?: BgmService; tag?: string };

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
// bgm 放送日按东八区
const CN_TZ = "+08:00";

/**
 * 估计已播到第几话 (#2204): 首播日起每周一话, 有总集数时封顶; 首播日没到是 0, 没有首播日给 undefined。
 * 收藏列表不带单集放送, 逐部取章节太贵, 所以首页的 "落后几话" 与 "有新话" 按这个估, 详情页的格子用真放送日。
 */
export function airedOf(s: BgmSubject, now: number): number | undefined {
  if (!s.date) return undefined;
  const start = Date.parse(`${s.date}T00:00:00${CN_TZ}`);
  if (!Number.isFinite(start)) return undefined;
  if (now < start) return 0;
  const n = Math.floor((now - start) / WEEK_MS) + 1;
  return s.eps ? Math.min(n, s.eps) : n;
}

/** 海报所需的放送情况: today 今天放送, airing 本季在播 (每日放送表里的), now 估算已播集数。 */
export type AirCtx = { today: ReadonlySet<number>; airing: ReadonlySet<number>; now: number };
const NO_AIR: AirCtx = { today: new Set(), airing: new Set(), now: 0 };

/**
 * 一部番一张海报 (#2204 对齐博客 PosterCard 第三版): 左上状态标签 (在看主色字, 其余灰底白字), 右上站内评分,
 * 卡下 "9 / 12 话 · 年份" 与 #标签 (我打的优先, 没有用 bgm 热门标签), 封面底边细进度条;
 * 提示: 集数看满还没标看过写 "看完了", 在播且估计已播超过看到的写 "有新话"。
 */
export function posterOf(c: BgmCollection, air: AirCtx = NO_AIR): ViewPoster {
  const s = c.subject;
  const p: ViewPoster = { id: String(s.id), title: s.nameCn || s.name || `#${s.id}`, tag: { text: BGM_COLLECTION_LABEL[c.type], ...(c.type === WATCHING ? { on: true } : {}) } };
  if (s.cover) p.cover = s.cover;
  if (s.score) p.corner = `★ ${s.score.toFixed(1)}`;
  const year = s.date?.slice(0, 4);
  const count = s.eps ? `${c.ep} / ${s.eps} 话` : `看到 ${c.ep} 话`;
  p.sub = year ? `${count} · ${year}` : count;
  const tags = (c.tags?.length ? c.tags : (s.tags ?? [])).slice(0, MAX_POSTER_TAGS);
  if (tags.length) p.tags = tags;
  if (s.eps) p.progress = { i: c.ep, n: s.eps, label: "看到", at: "cover" };
  const aired = airedOf(s, air.now);
  if (s.eps && c.ep >= s.eps && c.type !== WATCHED) p.hint = ui.badge("看完了", "success");
  else if (air.airing.has(s.id) && aired !== undefined && aired > c.ep) p.hint = ui.badge("有新话", "primary", air.today.has(s.id));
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
function watchingPoster(svc: BgmService, uid: string, c: BgmCollection, air: AirCtx, pend: ReadonlyMap<number, Pending>): ViewPoster {
  const p = pend.get(c.subject.id);
  if (p && p.ep <= c.ep) svc.store.dropPending(uid, p.subject, p.ep);
  const ep = p && p.ep > c.ep ? p.ep : c.ep;
  const poster = posterOf({ ...c, ep }, air);
  if (ep > c.ep) poster.hint = ui.badge("待写回", "warning");
  poster.action = detailAction(c.subject.id);
  if (!c.subject.eps || ep < c.subject.eps) poster.quick = ui.action(PAGE_CALL.next, `✓ 看完第 ${ep + 1} 话`, { tone: "primary", args: { subject: c.subject.id, ep: ep + 1 } });
  return poster;
}

/** 在看墙按 #标签 筛 (#2204): 墙上出现过的标签按部数多到少列, 至多 TAG_FILTERS 个; 选中的再点回到全部。 */
const TAG_FILTERS = 8;
export const WALL_CALL = "wall.tag";
export function tagFilter(posters: readonly ViewPoster[], cur: string): ViewNode[] {
  const n = new Map<string, number>();
  for (const p of posters) for (const t of p.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1);
  const top = [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TAG_FILTERS).map(([t]) => t);
  if (top.length < 2) return [];
  const all = ui.action(WALL_CALL, "全部", { tone: cur ? "default" : "primary", args: { tag: "" } });
  return [ui.actions([all, ...top.map((t) => ui.action(WALL_CALL, `#${t}`, { tone: t === cur ? "primary" : "default", args: { tag: t === cur ? "" : t } }))])];
}

/** 今日更新一行的次行 (#2204): "播到第 9 话 · 落后 2 话", 估不出已播时退回 "看到 x/y 话"。 */
export function behindText(ep: number, aired: number | undefined, eps?: number): string {
  if (aired === undefined) return `看到 ${ep}${eps ? `/${eps}` : ""} 话`;
  const lag = Math.max(0, aired - ep);
  return `播到第 ${aired} 话 · ${lag ? `落后 ${lag} 话` : "已追上"}`;
}

/** 今日更新 / 待看: 只列待看的, 次行写播到第几话, 落后几话, 行尾常显看完下一话; 放送表取不到就不出这块, 在看墙照常。 */
function todayNodes(items: BgmTodayItem[], aired: ReadonlyMap<number, number | undefined>): ViewNode[] {
  const todo = items.filter(unwatched);
  const count = `${items.length} 部更新 · ${todo.length} 部待看`;
  const rows = todo.map((x) => ({ ...itemRow(x, PAGE_CALL.next), subtitle: behindText(x.ep, aired.get(x.id), x.eps) }));
  // 没有待看时只给一行淡字, 不占首屏, 在看墙往上提
  const body = todo.length ? ui.list(rows) : ui.text(items.length ? "今天更新的都看到最新了。" : "在看的番今天都没有更新。", { tone: "muted", size: "s" });
  return [ui.group("今日更新", [body], { count })];
}

async function chaseNodes(svc: BgmService, uid: string, now: number, tag = ""): Promise<ViewNode[]> {
  try {
    const [r, days] = await Promise.all([svc.collections(uid, WATCHING, PAGE_MAX, 0), calendarOf(svc)]);
    // 先拼今日更新 (读待写叠加), 再拼海报 (顺手清掉 bgm 已追上的待写)
    const aired = new Map(r.data.items.map((c) => [c.subject.id, airedOf(c.subject, now)]));
    const upd = days.length ? todayNodes(todayOf(svc, uid, days, r.data.items, now), aired) : [];
    const today = new Set(days.find((d) => d.weekday === weekdayCn(now))?.items.map((s) => s.id) ?? []);
    const airing = new Set(days.flatMap((d) => d.items.map((s) => s.id)));
    const pend = new Map(svc.store.pending(uid).map((p) => [p.subject, p]));
    const all = r.data.items.map((c) => watchingPoster(svc, uid, c, { today, airing, now }, pend));
    const shown = tag ? all.filter((p) => p.tags?.includes(tag)) : all;
    const wall = ui.posters(shown, tag ? `在看里没有带 #${tag} 的番。` : "还没有在看的番。在 \"发现\" 或 \"放送\" 里点开一部番加入在看, 这里就会出现。");
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次取到的数据。${r.error ?? ""}`, { action: ui.action(PAGE_CALL.retry, "重试") })] : [];
    const box = outboxOf(svc, uid);
    if (outboxTotal(box)) head.push(ui.banner("warning", outboxText(box), { title: "待写回", action: ui.action(PAGE_CALL.sync, "重试写回") }));
    return [...head, ...upd, ui.group("在看", [...tagFilter(all, tag), wall], { count: tag ? `#${tag} ${shown.length} / ${r.data.total} 部` : `${r.data.total} 部` })];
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
  const [chase, shelf, cal, find] = await Promise.all([chaseNodes(svc, uid, now, opt.tag ?? ""), shelfNodes(svc, uid, { type: WISH }), calendarNodes(svc, now), searchNodes(opt.find ?? svc, opt.q ?? "", opt.f ?? NO_FILTER, now)]);
  const tabs = ui.tabs([ui.tab("chase", "追番", chase), ui.tab("shelf", "收藏", shelf), ui.tab("air", "放送", cal), ui.tab("find", "发现", find), ui.tab("me", "我的", mineNodes(st))]);
  return ui.view([tabs], { refresh: LIVE });
}
