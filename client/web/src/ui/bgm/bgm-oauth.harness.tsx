import { BGM_CODE_BAD_STATE, BGM_CODE_UNAVAILABLE, PATH_BGM_OAUTH_CALLBACK } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockSignIn } from "../dev/harness";
import { BgmOAuthCallback } from "./OAuthCallback";

// ?mock=bgm-oauth&case=ok|state|down|denied|choose: bgm 授权回调页 (#931) 的成功, state 不符, bgm 连不上, 用户拒绝, 手机没跳回 App 的兜底
const CASE = new URLSearchParams(location.search).get("case") ?? "ok";
const fail = (status: number, code: string, error: string) => Response.json({ error, code }, { status });

mockApi(MOCK_USERS[0]!, (path) => {
  if (path !== PATH_BGM_OAUTH_CALLBACK) return undefined;
  if (CASE === "state") return fail(400, BGM_CODE_BAD_STATE, "授权已过期或不是这个账号发起的, 请重新授权");
  if (CASE === "down") return fail(502, BGM_CODE_UNAVAILABLE, "连不上 bgm.tv: ECONNRESET");
  return { linked: true, via: "oauth", user: "loli", oauth: true };
});

export default function BgmOAuthHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(() => setReady(true)), []);
  if (!ready) return null;
  const cb = CASE === "denied" ? { error: "bgm.tv 没有给授权: access_denied" } : { code: "mock-code", state: "mock-state" };
  // choose: 手机端跳 App 没回来的兜底 (harness 不真跳深链, 直接看这一步)
  return <BgmOAuthCallback cb={cb} phone={CASE === "choose"} tryApp={false} />;
}
