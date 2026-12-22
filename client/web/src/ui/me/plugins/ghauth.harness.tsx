import { PATH_GH, PATH_GH_REPOS, type GhStatus } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_NOW, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import { GhAuth } from "./GhAuth";

// ?mock=ghauth: GitHub 授权插件在详情页里的那几组 (#925 收尾), 默认已授权; &auth=none 没授权 (设备码 / 粘贴令牌)
const q = new URLSearchParams(location.search);
const DAY = 86_400_000;
const STATUS: GhStatus = {
  ...(q.get("auth") === "none" ? {} : { auth: { login: "HengXin666", kind: "oauth", since: MOCK_NOW - 30 * DAY, expires: MOCK_NOW + 150 * DAY, renewable: true } }),
  rules: { pushedDays: 90, public: true, private: false, repos: ["HengXin666/HX-AIOA"], deny: [] },
  device: true,
  agents: [
    { keyId: "k1", name: "待办助手", channel: "1105", allowed: true, dep: true },
    { keyId: "k2", name: "周报整理", channel: "1107", allowed: false, dep: false },
  ],
  ops: [
    { ts: MOCK_NOW - 3_600_000, by: "待办助手", op: "评论", repo: "HengXin666/HX-AIOA", issue: 925, ok: true },
    { ts: MOCK_NOW - 7_200_000, by: "待办助手", op: "开 issue", repo: "HengXin666/hxoa", ok: false, note: "403" },
  ],
};
const REPOS = [
  { repo: "HengXin666/HX-AIOA", private: false, pushed: MOCK_NOW - DAY, allowed: true },
  { repo: "HengXin666/hxoa", private: false, pushed: MOCK_NOW - 3 * DAY, allowed: true },
  { repo: "HengXin666/aioa-private-plugins", private: true, pushed: MOCK_NOW - 40 * DAY, allowed: false },
];

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === PATH_GH) return STATUS;
  if (path === PATH_GH_REPOS) return { repos: REPOS };
  return undefined;
});

export default function GhAuthHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  return <div className="min-h-screen w-full bg-background">{ready && <div className="mx-auto flex w-full max-w-[380px] flex-col gap-5 p-3 pb-6"><GhAuth /></div>}</div>;
}
