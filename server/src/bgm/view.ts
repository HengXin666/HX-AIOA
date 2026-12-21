import { BGM_CODE_BAD_TOKEN, type BgmCollection, type BgmStatus, type PluginView, type ViewNode, type ViewPoster, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { PAGE_MAX, VIA_OAUTH } from "./constants";
import type { BgmService } from "./service";

// 在看 (#917); 搜索与今日放送 (下一片) 复用 posterOf 与 wall
const WATCHING = 3;
const CN_OFFSET = 8 * 3_600_000;
const CALL = { oauth: "oauth", back: "back", pat: "pat", unlink: "unlink", retry: "retry" } as const;

/** bgm 的放送日按东八区算: 1 周一 .. 7 周日。 */
export const weekdayCn = (now: number) => new Date(now + CN_OFFSET).getUTCDay() || 7;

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

async function watching(svc: BgmService, uid: string, now: number): Promise<ViewNode[]> {
  try {
    const [r, today] = await Promise.all([svc.collections(uid, WATCHING, PAGE_MAX, 0), todayIds(svc, now)]);
    const wall = ui.posters(r.data.items.map((c) => posterOf(c, today)), "还没有在看的番。在 bgm.tv 把番标成在看, 这里就会出现。");
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次取到的数据。${r.error ?? ""}`, { action: ui.action(CALL.retry, "重试") })] : [];
    return [...head, ui.group("在看", [wall], { count: `${r.data.total} 部` })];
  } catch (e) {
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return [ui.banner("danger", "Bangumi 授权失效了, 断开后重新连接。", { title: "需要重新连接", action: ui.action(CALL.unlink, "断开") })];
    return [ui.banner("danger", `读不到在看列表: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(CALL.retry, "重试") })];
  }
}

/** 番剧记录主界面: 未连接给授权入口与令牌兜底, 已连接给在看海报墙。 */
export async function renderPage(svc: BgmService, uid: string, now = Date.now()): Promise<PluginView> {
  const st = svc.status(uid);
  if (!st.linked) return ui.view(unlinked(st));
  return ui.view([...(await watching(svc, uid, now)), account(st)]);
}

/** 授权跳转后 bgm 回到回调页, 地址里带 code 与 state; 回调页还没做时由用户粘贴回来。 */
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
  return ui.view([ui.section("去 bgm.tv 授权", [ui.text("打开下面的链接同意授权, 10 分钟内有效。", { tone: "muted", size: "s" }), ui.link("打开 bgm.tv 授权页", url), back])]);
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export async function actPage(svc: BgmService, uid: string, call: string, args: ViewArgs): Promise<ViewReply | void> {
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
}
