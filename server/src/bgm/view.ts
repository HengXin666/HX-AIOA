import { BGM_CODE_BAD_TOKEN, type PluginView, type ViewFetched, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { PluginContext, ViewArgs, ViewClient } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { PAGE_CALL } from "./constants";
import { BROWSE_CALL, cleanQuery, weekdayCn } from "./browse";
import { actDetail, DETAIL_CALL, detailPatch, detailView } from "./detail";
import { actReview, REVIEW_CALL } from "./review";
import { EP_CALL } from "./episodes";
import { retryOutbox } from "./outbox";
import type { WbKind } from "./writeback";
import { filterOf, NO_FILTER, type SearchFilter } from "./filter";
import { guideView, repatView, type GuideErr } from "./guide";
import { HOME_CALL, homeView, WALL_CALL } from "./home";
import { markHome, nextHome } from "./mark";
import { changed } from "./live";
import { clearFails, Lazy, parseFetched, settle, takeIssued } from "./lazy";
import { actPerson, PERSON_CALL } from "./person";
import { actShelf, SHELF_CALL } from "./shelf";
import type { BgmService } from "./service";

// 主界面入口: 未连接是令牌引导页 (guide.ts), 已连接是追番主页 (home.ts); 这里只分派动作
const CALL = PAGE_CALL;

export { weekdayCn };
export { posterOf } from "./home";

/** 番剧记录主界面: 未连接给三步引导 (令牌为主), 已连接给追番主页; 两者都随数据变化实时重取, 不轮询。 */
export async function renderPage(svc: BgmService, uid: string, now = Date.now(), q = "", f: SearchFilter = NO_FILTER, tag = ""): Promise<PluginView> {
  const st = svc.status(uid);
  return st.linked ? homeView(svc, uid, st, { q, f, now, tag }) : guideView(svc, st, { q, f, now });
}

// tag (#2204): 在看墙筛的 #标签
type Draw = { q?: string; f?: SearchFilter; tag?: string };

/**
 * 打开界面 (#1097): 不等出网, 缓存没命中的块先画加载中; 会直连的客户端拿到 fetch 用自己的网络取,
 * 别的由服务端在回包之后取完推重取。搜索只对会直连的客户端延后 (别的端重取会丢搜索词)。
 */
export async function drawPage(svc: BgmService, uid: string, ctx?: PluginContext, client?: ViewClient, d: Draw = {}): Promise<PluginView> {
  const now = svc.now();
  const lazy = new Lazy(uid, now, d);
  const s = svc.lazily(lazy);
  const st = svc.status(uid);
  const opt = { q: d.q ?? "", f: d.f ?? NO_FILTER, now, find: client?.net ? s : svc, tag: d.tag ?? "" };
  const v = st.linked ? await homeView(s, uid, st, opt) : await guideView(s, st, opt);
  return settle(v, lazy, client, ctx, (n) => svc.run(uid, n));
}

/** 客户端交回直连的回包: 解析得了入缓存, 取失败或解析不了由服务端兜底再取一次, 然后按原参数重画。 */
export async function fetchedPage(svc: BgmService, uid: string, got: ViewFetched, ctx?: PluginContext, client?: ViewClient): Promise<ViewReply> {
  const it = takeIssued(uid, got.key);
  if (!it) return { view: await drawPage(svc, uid, ctx, client) };
  const data = parseFetched(it.n, got);
  if (data !== null) svc.feed(uid, it.n, data);
  else await svc.run(uid, it.n);
  return { view: await drawPage(svc, uid, ctx, client, it.draw as Draw) };
}

// 宿主给了 client (线上都给) 走不等出网的渲染; 单测直接调时照旧取完再画
const page = (svc: BgmService, uid: string, ctx: PluginContext | undefined, client: ViewClient | undefined, d: Draw = {}) => (client ? drawPage(svc, uid, ctx, client, d) : renderPage(svc, uid, svc.now(), d.q, d.f, d.tag));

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

/** 令牌连不上时的就地说法: 不带令牌原文, 都可以改了再点连接。 */
function patErr(e: unknown): GuideErr {
  if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { title: "令牌不对或已过期", text: "bgm.tv 不认这个令牌。回第 ① 步重新创建一个, 完整复制后粘贴, 可重试。" };
  const why = e instanceof Error ? e.message : String(e);
  return { title: "这次没连上", text: `bgm.tv 暂时连不上 (${why}), 令牌没有保存, 稍后可重试。` };
}

/** 粘贴令牌连接: 成功直接回追番主页 (第 ③ 步); 失败回原页面带提示条, 不抛错。 */
async function linkPat(svc: BgmService, uid: string, args: ViewArgs, ctx?: PluginContext, client?: ViewClient): Promise<ViewReply> {
  const was = svc.status(uid);
  const fail = async (err: GuideErr) => ({ view: was.linked ? repatView(err) : await guideView(svc, was, { err, now: svc.now() }), toast: err.title });
  const token = str(args.token).trim();
  if (!token) return fail({ title: "还没粘贴令牌", text: "先在第 ① 步复制令牌, 再粘贴到下面的框里。" });
  let st;
  try {
    st = await svc.putPat(uid, token);
  } catch (e) {
    return fail(patErr(e));
  }
  changed(ctx, uid);
  return { view: client ? await drawPage(svc, uid, ctx, client) : await homeView(svc, uid, st, { now: svc.now() }), toast: `已连接 ${st.user ?? "Bangumi"}` };
}

export async function actPage(svc: BgmService, uid: string, call: string, args: ViewArgs, ctx?: PluginContext, client?: ViewClient): Promise<ViewReply | void> {
  // 集数动作 (#942) 在详情页里点, 回包只换详情的状态, 集数格与评价, 不跳回主页
  if (svc.eps && call.startsWith(EP_CALL)) {
    const r = await svc.eps.act(uid, call, args);
    if (r?.go) return r;
    changed(ctx, uid);
    return typeof args.subject === "number" ? { ...r, ...(await detailPatch(svc, uid, args.subject)) } : r;
  }
  if (call === BROWSE_CALL.search) {
    clearFails(uid);
    return { view: await page(svc, uid, ctx, client, { q: cleanQuery(args.q), f: filterOf(args, svc.now()) }) };
  }
  if (call === WALL_CALL) return { view: await page(svc, uid, ctx, client, { tag: str(args.tag).trim() }) };
  if (call === BROWSE_CALL.calendar || call === DETAIL_CALL.home || call === CALL.retry) return void clearFails(uid);
  if (call === DETAIL_CALL.detail) return actDetail(svc, uid, call, args);
  if (call === DETAIL_CALL.collect) return written(ctx, uid, await actDetail(svc, uid, call, args));
  if (call === DETAIL_CALL.uncollect) return actDetail(svc, uid, call, args);
  if (call === PERSON_CALL) return actPerson(svc, args);
  if (call === SHELF_CALL) return actShelf(svc, uid, args);
  if (call === REVIEW_CALL.save || call === REVIEW_CALL.retry) return written(ctx, uid, await actReview(svc, uid, call, args, (id) => detailView(svc, uid, id)));
  if (call === CALL.oauth) return { view: authorize(svc.start(uid).url) };
  if (call === CALL.back) {
    const got = codeOf(str(args.back));
    if (!got) throw new ApiFail(400, CODE_BAD_REQUEST, "地址里没有 code 与 state, 请粘贴授权后跳回的整段地址");
    const st = await svc.callback(uid, got.code, got.state);
    changed(ctx, uid);
    return { toast: `已连接 ${st.user ?? "Bangumi"}` };
  }
  if (call === CALL.pat) return linkPat(svc, uid, args, ctx, client);
  if (call === CALL.repat) return { view: repatView() };
  if (call === CALL.unlink) {
    svc.unlink(uid);
    changed(ctx, uid);
    return;
  }
  if (call === CALL.next || call === CALL.sync || call === HOME_CALL.mark) return written(ctx, uid, await writeBack(svc, uid, call, args));
}

/** 写类动作走完 (写上或先记本地都算数据变了) 推一次, 别的端与卡片实时重取。 */
function written<T>(ctx: PluginContext | undefined, uid: string, r: T): T {
  changed(ctx, uid);
  return r;
}

const WB_KINDS: readonly WbKind[] = ["p", "w", "r", "e"];
/** 待写回列表里单条的重试带 kind 与 id; 不带是全部重试。 */
const onlyOf = (a: ViewArgs): { kind: WbKind; id: number } | undefined => (WB_KINDS.includes(a.kind as WbKind) && typeof a.id === "number" ? { kind: a.kind as WbKind, id: a.id } : undefined);

const RELINK = "Bangumi 授权失效了, 进度先记在本地; 到 \"我的\" 更换令牌后, 再点重试写回";

/** 看完下一集 / 改状态 / 重试写回: bgm 没写上不报错, 待写留着, 界面重取后卡上显示待写回并给重试条。 */
async function writeBack(svc: BgmService, uid: string, call: string, args: ViewArgs): Promise<ViewReply> {
  try {
    if (call === CALL.sync) {
      const r = await retryOutbox(svc, uid, onlyOf(args));
      return { toast: r.left ? `还有 ${r.left} 项没写上: ${r.error ?? ""}` : `已写回 ${r.done} 项` };
    }
    // 主页上的 (看完第 n 话, 长按改状态) 回包只带受影响分组的局部替换
    if (call === HOME_CALL.mark) return await markHome(svc, uid, args);
    if (args.from !== DETAIL_CALL.detail) return await nextHome(svc, uid, args);
    const subject = args.subject;
    const ep = args.ep;
    if (typeof subject !== "number" || typeof ep !== "number") throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目或集数");
    const r = await svc.progress(uid, subject, ep);
    const toast = r.synced ? `已记看完第 ${ep} 集` : `进度先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 可以重试写回`;
    // 从详情点的 (from: detail) 回包带回详情, 不跳回主页
    return { toast, ...(await detailPatch(svc, uid, subject)) };
  } catch (e) {
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { toast: RELINK };
    throw e;
  }
}
