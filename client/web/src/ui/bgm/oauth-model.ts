// bgm 授权回调页 (#931) 的纯规则: 与安卓 BgmOAuthLink 同输入同结果; 自测 node --import tsx client/web/src/ui/bgm/oauth-model.check.ts
import { BGM_CODE_BAD_STATE, BGM_CODE_BAD_TOKEN, BGM_CODE_OAUTH_OFF, BGM_CODE_UNAVAILABLE, BGM_PLUGIN } from "@hx-aioa/protocol";

// 部署把 BGM_REDIRECT_URI 填成 Web 根地址加这个参数 (如 https://aioa.example/?bgm=callback); bgm 跳回时追加 code 与 state
export const BGM_CB_KEY = "bgm";
export const BGM_CB_VALUE = "callback";
// 安卓 App 的深链: 交给 App 用它自己的登录态完成连接, 再打开番剧记录
export const BGM_APP_LINK = "hxaioa://bgm/callback";
// 跳 App 后等这么久页面还在前台, 就认为没跳回去, 给浏览器里完成的兜底
export const APP_WAIT_MS = 1500;

export type BgmCallback = { code: string; state: string } | { error: string };

/** 地址查询串里的回调: 不是 bgm 回调给 null; 用户在 bgm 拒绝授权时 bgm 带 error 回来。 */
export function callbackOf(search: string): BgmCallback | null {
  const q = new URLSearchParams(search);
  if (q.get(BGM_CB_KEY) !== BGM_CB_VALUE) return null;
  const code = q.get("code")?.trim() ?? "";
  const state = q.get("state")?.trim() ?? "";
  if (code && state) return { code, state };
  const why = q.get("error_description") || q.get("error");
  return { error: why ? `bgm.tv 没有给授权: ${why}` : "跳回的地址里没有授权码, 请回番剧记录重新授权" };
}

/** 交给 App 的深链 (code 与 state 原样带过去, 只用一次)。 */
export const appLinkOf = (cb: { code: string; state: string }): string => `${BGM_APP_LINK}?${new URLSearchParams({ code: cb.code, state: cb.state })}`;

/** 回调页用完把 code 与 state 从地址去掉, 刷新也不会再交一次 (state 一次性, 再交必失败)。 */
export function cleanSearch(search: string): string {
  const q = new URLSearchParams(search);
  for (const k of [BGM_CB_KEY, "code", "state", "error", "error_description"]) q.delete(k);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** 番剧记录在 Web 的地址 (插件页路由 #/plugins/<插件>)。 */
export const pluginHash = `#/plugins/${encodeURIComponent(BGM_PLUGIN)}`;

export type CallbackFail = { title: string; reason: string; again: boolean };

/** 失败的说法: again 为 true 表示要回番剧记录重新授权 (这次的 code / state 已经不能用了)。 */
export function failOf(status: number, code: string | undefined, text: string): CallbackFail {
  if (code === BGM_CODE_BAD_STATE) return { title: "授权已过期或不是这个账号发起的", reason: "授权链接 10 分钟内有效, 且要用发起授权的 AIOA 账号完成。回番剧记录重新授权。", again: true };
  if (code === BGM_CODE_BAD_TOKEN) return { title: "bgm.tv 没有接受这次授权", reason: text, again: true };
  if (code === BGM_CODE_OAUTH_OFF) return { title: "这个部署没配 bgm.tv 应用", reason: "回番剧记录用个人令牌连接。", again: true };
  if (code === BGM_CODE_UNAVAILABLE || status === 0) return { title: "连不上 bgm.tv", reason: text, again: true };
  if (status === 401) return { title: "AIOA 登录已失效", reason: "重新登录后回番剧记录重新授权。", again: true };
  return { title: "连接没有完成", reason: text, again: true };
}
