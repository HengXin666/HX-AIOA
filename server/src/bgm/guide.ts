import type { BgmStatus, PluginView, ViewNode } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { calendarNodes, searchNodes } from "./browse";
import { LIVE, PAGE_CALL, TOKEN_PAGE } from "./constants";
import { DETAIL_CALL } from "./detail";
import { NO_FILTER, type SearchFilter } from "./filter";
import type { BgmService } from "./service";

// 未连接的独立引导页 (#1069): ① 打开令牌页 ② 粘贴令牌连接 ③ 进追番主页; 逛逛与 OAuth 都是折叠的次级入口
export type GuideErr = { title: string; text: string };
export type GuideOpt = { err?: GuideErr; q?: string; f?: SearchFilter; now?: number; find?: BgmService };

const hint = (text: string) => ui.text(text, { tone: "muted", size: "s" });

function stepOpen(): ViewNode {
  return ui.section("① 打开 Bangumi 令牌页", [hint("登录 bgm.tv 后创建一个个人 Access Token (名称随意, 有效期选最长), 创建好把那串令牌复制下来。"), ui.link("打开 Bangumi 令牌页", TOKEN_PAGE)]);
}

/** 令牌框从不预填; 出错的提示条就在框上面, 改了直接再点连接。 */
function stepPaste(err?: GuideErr): ViewNode {
  const form = ui.form("pat", [{ name: "token", label: "Access Token", type: "textarea", placeholder: "把复制的令牌粘贴到这里" }], [ui.action(PAGE_CALL.pat, "连接并验证", { tone: "primary" })]);
  const bad = err ? [ui.banner("danger", err.text, { title: err.title })] : [];
  return ui.section("② 粘贴令牌并连接", [...bad, form, hint("令牌加密存在服务端, 界面不会再显示。")]);
}

function stepGo(): ViewNode {
  return ui.section("③ 开始追番", [hint("连上后直接进追番主页: 今日更新与在看一屏看到, 每张卡下 \"看完下一集\" 一点就记进度。")]);
}

function oauthNodes(st: BgmStatus): ViewNode[] {
  if (!st.oauth) return [];
  return [ui.section("也可以跳转 bgm.tv 授权", [hint("这个部署配了 bgm.tv 应用, 也能跳过去同意授权。"), ui.actions([ui.action(PAGE_CALL.oauth, "跳转 bgm.tv 授权")])], { fold: true, summary: "不想复制令牌时用" })];
}

/** 先逛逛: 搜索与每日放送, 不连接也能用; 有搜索词时展开, 结果直接看得到。 */
async function exploreNodes(svc: BgmService, q: string, f: SearchFilter, now: number, find: BgmService): Promise<ViewNode> {
  const [search, cal] = await Promise.all([searchNodes(find, q, f, now), calendarNodes(svc, now)]);
  return ui.section("先逛逛", [...search, ...cal], { fold: !q, summary: "不连接也能搜番, 看每日放送" });
}

export async function guideView(svc: BgmService, st: BgmStatus, opt: GuideOpt = {}): Promise<PluginView> {
  const explore = await exploreNodes(svc, opt.q ?? "", opt.f ?? NO_FILTER, opt.now ?? svc.now(), opt.find ?? svc);
  // 带错误条的那次回包不订阅数据变化, 免得别处一写就把提示冲掉
  return ui.view([stepOpen(), stepPaste(opt.err), stepGo(), ...oauthNodes(st), explore], opt.err ? {} : { refresh: LIVE });
}

/** 已连接时更换令牌: 同样两步, 框不预填旧令牌; 换不上旧连接不动; 是动作回包的子页, 不订阅刷新。 */
export function repatView(err?: GuideErr): PluginView {
  return ui.view([stepOpen(), stepPaste(err), ui.actions([ui.action(DETAIL_CALL.home, "返回番剧记录")])]);
}
