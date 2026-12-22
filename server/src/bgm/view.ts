import { BGM_CODE_BAD_TOKEN, type BgmCollection, type BgmStatus, type PluginView, type ViewNode, type ViewPoster, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { PAGE_MAX, VIA_OAUTH } from "./constants";
import { BROWSE_CALL, calendarNodes, cleanQuery, searchNodes, weekdayCn } from "./browse";
import { actDetail, DETAIL_CALL, detailAction, detailView } from "./detail";
import { actReview, REVIEW_CALL } from "./review";
import { EP_CALL } from "./episodes";
import { filterOf, NO_FILTER, type SearchFilter } from "./filter";
import { actPerson, PERSON_CALL } from "./person";
import { actShelf, SHELF_CALL, shelfEntry } from "./shelf";
import type { BgmService } from "./service";
import type { Pending } from "./store";

// 在看 (#917); 搜索与每日放送 (#932) 在 browse.ts
const WATCHING = 3;
const CALL = { oauth: "oauth", back: "back", pat: "pat", unlink: "unlink", retry: "retry", next: "next", sync: "sync" } as const;

export { weekdayCn };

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

const failText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function unlinked(st: BgmStatus): ViewNode[] {
  const pat = ui.form("pat", [{ name: "token", label: "个人令牌", type: "text", placeholder: "在 bgm.tv 开发者页生成, 只存服务端" }], [ui.action(CALL.pat, "用令牌连接", { tone: st.oauth ? "default" : "primary" })]);
  if (!st.oauth) return [ui.section("连接 Bangumi", [ui.text("这个部署还没配 bgm.tv 应用, 先粘贴个人令牌连接。令牌加密存在服务端, 界面不会再显示。", { tone: "muted", size: "s" }), pat])];
  return [
    ui.section("连接 Bangumi", [ui.text("跳到 bgm.tv 授权后, 这里显示你在看的番。", { tone: "muted", size: "s" }), ui.actions([ui.action(CALL.oauth, "跳转 bgm.tv 授权", { tone: "primary" })])]),
    ui.section("用个人令牌连接", [pat], { fold: true, summary: "授权用不了时的兜底" }),
  ];
}

function account(st: BgmStatus): ViewNode {
  const cells = [ui.cell("账号", st.user || "-"), ui.cell("方式", st.via === VIA_OAUTH ? "跳转授权" : "个人令牌")];
  const facts = st.expiresAt ? [...cells, { label: "到期", time: ui.time(st.expiresAt, "in") }] : cells;
  return ui.section("Bangumi 账号", [ui.kv(facts), ui.actions([ui.action(CALL.unlink, "断开", { tone: "danger", confirm: "断开 Bangumi?" })])], { fold: true, summary: st.user || "已连接" });
}

async function todayIds(svc: BgmService, now: number): Promise<Set<number>> {
  const r = await svc.calendar().catch(() => null);
  const day = r?.data.find((d) => d.weekday === weekdayCn(now));
  return new Set(day?.items.map((s) => s.id) ?? []);
}

/**
 * 在看卡带写入 (#927): 本地待写的进度先叠上去 (bgm 已经追上的待写顺手清掉), 没看完的卡点按 = 看完下一集;
 * 只有已连接的在看墙走这里, 未连接与搜索结果的卡不带写入动作。
 */
function watchingPoster(svc: BgmService, uid: string, c: BgmCollection, today: ReadonlySet<number>, pend: ReadonlyMap<number, Pending>): ViewPoster {
  const p = pend.get(c.subject.id);
  if (p && p.ep <= c.ep) svc.store.dropPending(uid, p.subject, p.ep);
  const ep = p && p.ep > c.ep ? p.ep : c.ep;
  const poster = posterOf({ ...c, ep }, today);
  if (ep > c.ep) poster.badge = ui.badge("待写回", "warning");
  // 收尾 (#8710): 点卡进详情 (与搜索, 放送, 收藏, 关联的卡一致), 看完下一集在详情 "我的" 段与今日更新卡
  poster.action = detailAction(c.subject.id);
  return poster;
}

async function watching(svc: BgmService, uid: string, now: number): Promise<ViewNode[]> {
  try {
    const [r, today] = await Promise.all([svc.collections(uid, WATCHING, PAGE_MAX, 0), todayIds(svc, now)]);
    const pend = new Map(svc.store.pending(uid).map((p) => [p.subject, p]));
    const wall = ui.posters(r.data.items.map((c) => watchingPoster(svc, uid, c, today, pend)), "还没有在看的番。在 bgm.tv 把番标成在看, 这里就会出现。");
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次取到的数据。${r.error ?? ""}`, { action: ui.action(CALL.retry, "重试") })] : [];
    const left = svc.store.pending(uid);
    const why = left.find((p) => p.error)?.error;
    if (left.length) head.push(ui.banner("warning", `${left.length} 部的进度先记在本地, 还没写回 bgm.tv。${why ?? ""}`, { title: "待写回", action: ui.action(CALL.sync, "重试写回") }));
    return [...head, ui.group("在看", [wall, shelfEntry()], { count: `${r.data.total} 部` })];
  } catch (e) {
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return [ui.banner("danger", "Bangumi 授权失效了, 断开后重新连接。", { title: "需要重新连接", action: ui.action(CALL.unlink, "断开") })];
    return [ui.banner("danger", `读不到在看列表: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(CALL.retry, "重试") })];
  }
}

/** 番剧记录主界面: 搜索置顶, 未连接给授权入口与令牌兜底, 已连接给在看海报墙; 每日放送在下面, 未连接也能看。 */
export async function renderPage(svc: BgmService, uid: string, now = Date.now(), q = "", f: SearchFilter = NO_FILTER): Promise<PluginView> {
  const st = svc.status(uid);
  const [search, cal, mine] = await Promise.all([searchNodes(svc, q, f, now), calendarNodes(svc, now), st.linked ? watching(svc, uid, now) : unlinked(st)]);
  return ui.view([...search, ...mine, ...cal, ...(st.linked ? [account(st)] : [])]);
}

/** 授权跳转后 bgm 回到回调页 (#931 自动完成), 地址里带 code 与 state; 回调页没接上时由用户粘贴回来。 */
export function codeOf(back: string): { code: string; state: string } | null {
  try {
    const u = new URL(back.trim());
    const q = new URLSearchParams(u.search || u.hash.slice(u.hash.indexOf("?") + 1));
    const code = q.get("code") ?? "";
    const state = q.get("state") ?? "";
    return code && state ? { code, state } : null;
  } catch {
    return null;
  }
}

function authorize(url: string): PluginView {
  const back = ui.form("back", [{ name: "back", label: "授权后跳回的地址", type: "text", placeholder: "粘贴浏览器地址栏里的整段地址" }], [ui.action(CALL.back, "完成连接", { tone: "primary" })]);
  // 回调页 (#931) 会自动完成连接; 粘贴跳回地址收进折叠段, 回调页打不开时兜底
  return ui.view([
    ui.section("去 bgm.tv 授权", [ui.text("打开下面的链接同意授权, 10 分钟内有效。同意后会自动回到 AIOA 完成连接。", { tone: "muted", size: "s" }), ui.link("打开 bgm.tv 授权页", url)]),
    ui.section("没有自动回来", [back], { fold: true, summary: "粘贴跳回的地址完成连接" }),
  ]);
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export async function actPage(svc: BgmService, uid: string, call: string, args: ViewArgs): Promise<ViewReply | void> {
  // 集数动作 (#942) 在详情页里点, 回包带回详情页, 不跳回主页
  if (svc.eps && call.startsWith(EP_CALL)) {
    const r = await svc.eps.act(uid, call, args);
    return typeof args.subject === "number" ? { ...r, view: await detailView(svc, uid, args.subject) } : r;
  }
  if (call === BROWSE_CALL.search) {
    const now = Date.now();
    return { view: await renderPage(svc, uid, now, cleanQuery(args.q), filterOf(args, now)) };
  }
  if (call === BROWSE_CALL.calendar || call === DETAIL_CALL.home) return;
  if (call === DETAIL_CALL.detail || call === DETAIL_CALL.collect) return actDetail(svc, uid, call, args);
  if (call === PERSON_CALL) return actPerson(svc, args);
  if (call === SHELF_CALL) return actShelf(svc, uid, args);
  if (call === REVIEW_CALL.save || call === REVIEW_CALL.retry) return actReview(svc, uid, call, args, (id) => detailView(svc, uid, id));
  if (call === CALL.oauth) return { view: authorize(svc.start(uid).url) };
  if (call === CALL.back) {
    const got = codeOf(str(args.back));
    if (!got) throw new ApiFail(400, CODE_BAD_REQUEST, "地址里没有 code 与 state, 请粘贴授权后跳回的整段地址");
    const st = await svc.callback(uid, got.code, got.state);
    return { toast: `已连接 ${st.user ?? "Bangumi"}` };
  }
  if (call === CALL.pat) {
    const token = str(args.token).trim();
    if (!token) throw new ApiFail(400, CODE_BAD_REQUEST, "先粘贴个人令牌");
    const st = await svc.putPat(uid, token);
    return { toast: `已连接 ${st.user ?? "Bangumi"}` };
  }
  if (call === CALL.unlink) return void svc.unlink(uid);
  if (call === CALL.next || call === CALL.sync) return writeBack(svc, uid, call, args);
}

const RELINK = "Bangumi 授权失效了, 进度先记在本地; 断开后重新连接, 再点重试写回";

/** 看完下一集 / 重试写回: bgm 没写上不报错, 待写留着, 界面重取后卡上显示待写回并给重试条。 */
async function writeBack(svc: BgmService, uid: string, call: string, args: ViewArgs): Promise<ViewReply> {
  try {
    if (call === CALL.sync) {
      const r = await svc.retryAll(uid);
      const bad = r.filter((p) => !p.synced);
      return { toast: bad.length ? `还有 ${bad.length} 部没写上: ${bad[0]?.error ?? ""}` : `已写回 ${r.length} 部` };
    }
    const subject = args.subject;
    const ep = args.ep;
    if (typeof subject !== "number" || typeof ep !== "number") throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目或集数");
    const r = await svc.progress(uid, subject, ep);
    const toast = r.synced ? `已记看完第 ${ep} 集` : `进度先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 可以重试写回`;
    // 从详情点的 (from: detail) 回包带回详情, 不跳回主页
    return args.from === DETAIL_CALL.detail ? { toast, view: await detailView(svc, uid, subject) } : { toast };
  } catch (e) {
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { toast: RELINK };
    throw e;
  }
}
