import { BGM_CODE_BAD_TOKEN, BGM_COLLECTION_LABEL, MAX_POSTER_TAGS, type BgmCollection, type BgmCollectionType, type BgmDay, type BgmStatus, type BgmSubject, type PluginView, type ViewAction, type ViewNode, type ViewPatch, type ViewPoster } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import { ui } from "../plugins/sdk/view";
import { calendarNodes, searchNodes, weekdayCn } from "./browse";
import { LIVE, PAGE_CALL, VIA_OAUTH } from "./constants";
import { DETAIL_CALL, detailAction } from "./detail";
import { NO_FILTER, type SearchFilter } from "./filter";
import { outboxNodes } from "./outbox";
import { itemRow, todayOf, unwatched, type BgmTodayItem } from "./remind";
import { BgmPending, loadingNodes } from "./lazy";
import { detailKey, type BgmService } from "./service";
import { arrange, loadShelves, localOverlay, STATUS_TABS, WATCHED, WATCHING, WISH, type Got, type Overlay, type Shelf, type Shelves } from "./tabs";

// 已连接主页 (#1069, 第二轮对齐 Animeko): 按收藏状态分页签, 在看在前, 首屏是今日更新 / 待看与在看墙;
// 插件是标记看过和追番的, 卡下常显 "看完下一话", 长按改状态, 点击只换受影响的卡 (patch), 不整页刷新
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

// 局部替换的键 (#bgm2): 一类收藏一个分组, 今日更新一块 (协议的 patch 只换节点, 海报在分组的海报墙里)
export const groupKey = (t: BgmCollectionType) => `grp:${t}`;
export const TODAY_KEY = "today";
export const HOME_CALL = { mark: "mark" } as const;
// 长按 / 右键菜单的顺序 (主人: 标看过 / 搁置 / 抛弃 / 想看 / 取消收藏), 不在看的再给 "在看"
const MENU: readonly [BgmCollectionType, string][] = [[WATCHED, "标看过"], [WATCHING, "在看"], [4, "搁置"], [5, "抛弃"], [WISH, "想看"]];

/**
 * 海报菜单: 改到别的状态 (当前这类不列), 最后取消收藏; 标看过且还有没看的集先确认 (同详情的状态下拉),
 * "全部标看过" 连集数一起标满, "只改状态" 只改收藏状态。tag 是在看墙当前筛的标签, 局部替换时保留筛选。
 */
export function posterMenu(c: BgmCollection, tag = ""): ViewAction[] {
  const id = c.subject.id;
  const extra: Record<string, string> = tag ? { tag } : {};
  const left = c.subject.eps ? c.subject.eps - c.ep : 0;
  const items = MENU.filter(([t]) => t !== c.type).map(([t, label]) => {
    const args = { subject: id, type: t, ...extra };
    if (t !== WATCHED || left <= 0) return ui.action(HOME_CALL.mark, label, { args });
    const ask = `标成看过? 还有 ${left} 话没标看过。选「全部标看过」连集数一起标满, 选「只改状态」只改收藏状态。`;
    return { ...ui.action(HOME_CALL.mark, label, { args: { ...args, all: true }, confirm: ask }), yes: "全部标看过", alt: ui.action(HOME_CALL.mark, "只改状态", { args }) };
  });
  return [...items, ui.action(DETAIL_CALL.uncollect, "取消收藏", { tone: "danger", args: { subject: id } })];
}

/**
 * 一张收藏海报: 点卡进详情, 长按菜单改状态; 在看且没看完的常显 "看完第 n 话" (quick), 一点先乐观换上新卡再写回。
 * 本地还没写回 bgm 的 (进度或状态) 提示待写回。
 */
export function cardOf(c: BgmCollection, air: AirCtx, local: boolean, tag = ""): ViewPoster {
  const p = posterOf(c, air);
  if (local) p.hint = ui.badge("待写回", "warning");
  p.action = detailAction(c.subject.id);
  p.menu = posterMenu(c, tag);
  if (c.type === WATCHING && (!c.subject.eps || c.ep < c.subject.eps)) {
    p.quick = { ...ui.action(PAGE_CALL.next, `✓ 看完第 ${c.ep + 1} 话`, { tone: "primary", args: { subject: c.subject.id, ep: c.ep + 1, ...(tag ? { tag } : {}) } }), pending: "记下了" };
  }
  return p;
}

// 追番列表 (#2351): 一部一行横卡, 各自带 key, "看完第 n 话" 乐观只换这一行
export const cardKey = (id: number) => `card:${id}`;
const RAIL_MAX = 10;
const EPS_ARG = "eps";

/** 在看的一行: 次行 "看过 n · 全 m 话", aux 选集 (打开详情的选集), quick 带乐观补丁 (先把这一行换成看完后的样子, 回包再换成真值)。 */
export function rowCardOf(c: BgmCollection, air: AirCtx, local: boolean, tag = "", deep = true): ViewNode {
  const p = cardOf(c, air, local, tag);
  const s = c.subject;
  p.sub = `看过 ${c.ep}${s.eps ? ` · 全 ${s.eps} 话` : " 话"}`;
  p.aux = ui.action(DETAIL_CALL.detail, "选集", { args: { subject: s.id, open: EPS_ARG } });
  if (p.quick && deep) {
    const next = rowCardOf({ ...c, ep: c.ep + 1 }, air, local, tag, false);
    const { pending: _drop, ...quick } = p.quick;
    p.quick = { ...quick, optimistic: [{ key: cardKey(s.id), node: next }] };
  }
  return ui.posters([p], undefined, { layout: "rows", key: cardKey(s.id) });
}

/** 继续观看: 在看里没看完的, 最近动过的在前, 一行横滑; 点卡进详情。 */
export function continueRail(items: readonly BgmCollection[], air: AirCtx): ViewNode[] {
  const left = items.filter((c) => !c.subject.eps || c.ep < c.subject.eps).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RAIL_MAX);
  if (!left.length) return [];
  const cards = left.map((c) => ({ ...posterOf(c, air), sub: `看到第 ${c.ep} 话`, action: detailAction(c.subject.id) }));
  return [ui.text("继续观看", { size: "s", tone: "muted" }), ui.posters(cards, undefined, { layout: "rail" })];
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

/** 今日更新 / 待看: 只列待看的, 次行写播到第几话, 落后几话, 行尾常显看完下一话; 放送表取不到就不出这块。 */
function todayGroup(items: BgmTodayItem[], now: number, watching: readonly BgmCollection[]): ViewNode {
  const aired = new Map(watching.map((c) => [c.subject.id, airedOf(c.subject, now)]));
  const todo = items.filter(unwatched);
  const count = `${items.length} 部更新 · ${todo.length} 部待看`;
  const rows = todo.map((x) => ({ ...itemRow(x, PAGE_CALL.next), subtitle: behindText(x.ep, aired.get(x.id), x.eps) }));
  // 没有待看时只给一行淡字, 不占首屏, 在看墙往上提
  const body = todo.length ? ui.list(rows) : ui.text(items.length ? "今天更新的都看到最新了。" : "在看的番今天都没有更新。", { tone: "muted", size: "s" });
  return ui.group("今日更新", [body], { count, key: TODAY_KEY });
}

const EMPTY: Record<BgmCollectionType, string> = {
  3: "还没有在看的番。在 \"发现\" 或 \"放送\" 里点开一部番加入在看, 这里就会出现。",
  1: "还没有想看的番。长按在看的卡, 或在详情里选想看。",
  2: "还没有看过的番。看完最后一话会自动移到这里。",
  4: "没有搁置的番。",
  5: "没有抛弃的番。",
};

/** 一类收藏的分组 (局部替换的单位): 在看带 #标签 筛选, 别的只是海报墙。 */
function shelfGroup(t: BgmCollectionType, s: Shelf, air: AirCtx, local: ReadonlySet<number>, tag: string): ViewNode {
  const all = s.items.map((c) => cardOf(c, air, local.has(c.subject.id), t === WATCHING ? tag : ""));
  const label = BGM_COLLECTION_LABEL[t];
  if (t !== WATCHING) return ui.group(label, [ui.posters(all, EMPTY[t])], { count: `${s.total} 部`, key: groupKey(t) });
  const shown = s.items.filter((c, i) => !tag || all[i]!.tags?.includes(tag));
  const rows = shown.map((c) => rowCardOf(c, air, local.has(c.subject.id), tag));
  const list = rows.length ? rows : [ui.empty(tag ? `在看里没有带 #${tag} 的番。` : EMPTY[t])];
  return ui.group(label, [...continueRail(s.items, air), ...tagFilter(all, tag), ...list], { count: tag ? `#${tag} ${shown.length} / ${s.total} 部` : `${s.total} 部`, key: groupKey(t) });
}

function failNodes(t: BgmCollectionType, e: unknown): ViewNode[] {
  const label = BGM_COLLECTION_LABEL[t];
  if (e instanceof BgmPending) return loadingNodes(label);
  if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return [ui.banner("danger", "Bangumi 令牌失效或过期了, 到 \"我的\" 更换令牌重新连接。", { title: "需要重新连接", action: ui.action(PAGE_CALL.repat, "更换令牌") })];
  return [ui.banner("danger", `读不到${label}列表: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(PAGE_CALL.retry, "重试") })];
}

/** 放送情况: 今天放送的与本季在播的 (每日放送表里的)。 */
function airOf(days: readonly BgmDay[], now: number): AirCtx {
  const today = new Set(days.find((d) => d.weekday === weekdayCn(now))?.items.map((s) => s.id) ?? []);
  return { today, airing: new Set(days.flatMap((d) => d.items.map((s) => s.id))), now };
}

/** 一个状态页签: 在看页签首屏先今日更新与待写回条, 再是在看墙。 */
function statusTab(svc: BgmService, uid: string, t: BgmCollectionType, g: Got, days: readonly BgmDay[], o: Overlay, now: number, tag: string, name: (id: number) => string): ViewNode[] {
  if (!g.ok) return failNodes(t, g.e);
  const head: ViewNode[] = g.s.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次取到的数据。${g.s.error ?? ""}`, { action: ui.action(PAGE_CALL.retry, "重试") })] : [];
  if (t !== WATCHING) return [...head, shelfGroup(t, g.s, airOf(days, now), o.local, "")];
  head.push(...outboxNodes(svc, uid, name));
  const upd = days.length ? [todayGroup(todayOf(svc, uid, days, g.s.items, now), now, g.s.items)] : [];
  return [...head, ...upd, shelfGroup(t, g.s, airOf(days, now), o.local, tag)];
}

/**
 * 动作的局部替换 (#bgm2): 按快照与叠加重拼受影响的几类分组 (在看动了连今日更新一起); 有一类没读到给 null,
 * 宿主找不到要换的就整页重取。
 */
export async function homePatch(svc: BgmService, uid: string, got: Shelves, o: Overlay, types: ReadonlySet<BgmCollectionType>, tag = ""): Promise<ViewPatch[] | null> {
  const now = svc.now();
  const arranged = arrange(got, o);
  const days = types.has(WATCHING) ? await calendarOf(svc) : [];
  const out: ViewPatch[] = [];
  for (const t of types) {
    const g = arranged.get(t);
    if (!g?.ok) return null;
    out.push({ key: groupKey(t), node: shelfGroup(t, g.s, airOf(days, now), o.local, t === WATCHING ? tag : "") });
    if (t === WATCHING && days.length) out.push({ key: TODAY_KEY, node: todayGroup(todayOf(svc, uid, days, g.s.items, now), now, g.s.items) });
  }
  return out;
}

/** 我的: 账号, 方式, 到期; 改用跳转授权 (配了应用且是令牌连的), 更换令牌 (框不预填) 与断开。令牌本身任何时候都不出现。 */
function mineNodes(st: BgmStatus): ViewNode[] {
  const cells = [ui.cell("账号", st.user || "-"), ui.cell("方式", st.via === VIA_OAUTH ? "跳转授权" : "个人令牌")];
  const facts = st.expiresAt ? [...cells, { label: "到期", time: ui.time(st.expiresAt, "in") }] : cells;
  // 部署配了 bgm 应用时, 用令牌连着的也能直接改用跳转授权 (#2047): 授权成功就换掉令牌连接, 不用先断开
  const oauth = st.oauth && st.via !== VIA_OAUTH ? [ui.action(PAGE_CALL.oauth, "改用跳转授权", { tone: "primary" })] : [];
  const acts = [...oauth, ui.action(PAGE_CALL.repat, "更换令牌"), ui.action(PAGE_CALL.unlink, "断开", { tone: "danger", confirm: "断开 Bangumi? 令牌会从服务端删掉, 没写上 bgm 的进度仍留在本地。" })];
  return [ui.section("Bangumi 账号", [ui.kv(facts), ui.actions(acts)])];
}

/** 不在收藏列表里的番 (如刚取消收藏) 从详情缓存找名字。 */
function cachedName(svc: BgmService, id: number): string | undefined {
  const hit = svc.store.cached(detailKey(id));
  const d = hit ? (JSON.parse(hit.body) as BgmSubject) : undefined;
  return d ? d.nameCn || d.name : undefined;
}

/** 已连接主页: 先按收藏状态分页签 (在看默认, 想看, 看过, 搁置, 抛弃), 再是放送, 发现, 我的; 搜索结果画在 "发现" 页签。 */
export async function homeView(svc: BgmService, uid: string, st: BgmStatus, opt: HomeOpt = {}): Promise<PluginView> {
  const now = opt.now ?? svc.now();
  const [got, days, cal, find] = await Promise.all([loadShelves(svc, uid), calendarOf(svc), calendarNodes(svc, now), searchNodes(opt.find ?? svc, opt.q ?? "", opt.f ?? NO_FILTER, now)]);
  const o = localOverlay(svc, uid, got);
  const arranged = arrange(got, o);
  const names = new Map<number, string>();
  for (const g of got.values()) if (g.ok) for (const c of g.s.items) names.set(c.subject.id, c.subject.nameCn || c.subject.name);
  const name = (id: number) => names.get(id) ?? cachedName(svc, id) ?? `条目 ${id}`;
  const shelf = STATUS_TABS.map((t) => ui.tab(`s${t}`, BGM_COLLECTION_LABEL[t], statusTab(svc, uid, t, arranged.get(t)!, days, o, now, opt.tag ?? "", name)));
  const tabs = ui.tabs([...shelf, ui.tab("air", "放送", cal), ui.tab("find", "发现", find), ui.tab("me", "我的", mineNodes(st))]);
  return ui.view([tabs], { refresh: LIVE });
}
