// bgm 授权回调页规则自测 (#931), 与安卓 BgmOAuthLinkTest 同输入同结果: node --import tsx client/web/src/ui/bgm/oauth-model.check.ts
import { BGM_CODE_BAD_STATE, BGM_CODE_UNAVAILABLE } from "@hx-aioa/protocol";
import { appLinkOf, callbackOf, cleanSearch, failOf, pluginHash } from "./oauth-model";

let n = 0;
const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: 得到 ${JSON.stringify(got)}, 应为 ${JSON.stringify(want)}`);
  n++;
};
eq(callbackOf("?bgm=callback&code=c1&state=s1"), { code: "c1", state: "s1" }, "回调带 code 与 state");
eq(callbackOf("?code=c1&state=s1"), null, "没有回调标记不是 bgm 回调 (别的 OAuth 不误认)");
eq(callbackOf(""), null, "普通打开");
eq(callbackOf("?bgm=callback&error=access_denied"), { error: "bgm.tv 没有给授权: access_denied" }, "用户拒绝授权");
eq(callbackOf("?bgm=callback&code=c1"), { error: "跳回的地址里没有授权码, 请回番剧记录重新授权" }, "缺 state");
eq(appLinkOf({ code: "a b", state: "s&1" }), "hxaioa://bgm/callback?code=a+b&state=s%261", "深链转义");
eq(cleanSearch("?bgm=callback&code=c1&state=s1"), "", "用完去掉回调参数");
eq(cleanSearch("?x=1&bgm=callback&code=c1&state=s1"), "?x=1", "别的参数留着");
eq(pluginHash, "#/plugins/hengxin666.bgm", "回番剧记录");
eq(failOf(400, BGM_CODE_BAD_STATE, "x").title, "授权已过期或不是这个账号发起的", "state 不符");
eq(failOf(502, BGM_CODE_UNAVAILABLE, "连不上 bgm.tv: ECONNRESET"), { title: "连不上 bgm.tv", reason: "连不上 bgm.tv: ECONNRESET", again: true }, "bgm 连不上");
eq(failOf(500, undefined, "服务端出错").title, "连接没有完成", "其它错误原样带原因");
console.log(`bgm oauth-model.check: ${n} 条通过`);
