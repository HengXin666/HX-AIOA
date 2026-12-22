import { PATH_PLUGIN_ALLOW_LIST, type PluginAllow, type PluginDetail, type PluginInstall, type PluginManifest, type PluginSettingsView } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_NOW, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import { Detail } from "./Detail";

// ?mock=plugindetail: 插件详情页截图自检 (#925 第二片), 主人视角; &state=installed (默认, 已安装 + 始终信任 + 设置) | enable (无 Agent 的插件, 启用开关)
// | pending (待放行) | dev (开发中); &fail=1 详情取不到, &readme=empty 作者没写介绍
const q = new URLSearchParams(location.search);
const state = q.get("state") ?? "installed";
const DAY = 86_400_000;
const ID = "hengxin666.todo";
const README = `## 待办

群里的 Agent 帮你记待办, 到点提醒, 在 App 里勾选完成。

- 在群里说 "明天 10 点提醒我交周报", Agent 记下并到点提醒
- 工作台面板按分区列出今天要做的事
- 周期待办 (每周五, 每月 1 号) 完成后自动排下一期
`;

const manifest = {
  id: ID,
  name: "待办",
  summary: "群里的 Agent 帮你记待办, 到点提醒, 在 App 里勾选完成。",
  version: "2.5.0",
  icon: "list-checks",
  author: "HengXin666",
  category: ["效率"],
  tags: ["提醒", "周期"],
  readme: "README.md",
  prompt: "prompt.md",
  group: { title: "待办" },
  ...(state === "enable" ? {} : { agent: { name: "待办助手" } }),
} as PluginManifest;
const allowed: PluginAllow = { id: ID, version: state === "installed" ? "2.5.0" : "2.4.0", name: "待办", by: "u_me", at: MOCK_NOW - DAY, ...(state === "dev" ? { dev: true as const } : {}) };
const installed: PluginInstall = { id: ID, version: "2.4.0", name: "待办", channel: "1105", keyId: "k1", installed: MOCK_NOW - 9 * DAY, auto: true };
const detail: PluginDetail = {
  manifest,
  readme: q.get("readme") === "empty" ? "" : README,
  readmeType: "markdown",
  admin: true,
  owner: true,
  facets: { platforms: ["web", "android"], agent: state !== "enable", server: true, external: [] },
  ...(state === "pending" ? {} : { allowed }),
  ...(state === "installed" ? { installed, trustable: true, trustLog: [{ id: ID, at: MOCK_NOW - 2 * DAY, from: "2.3.1", to: "2.4.0", result: "allowed" as const }] } : {}),
};
const SETTINGS: PluginSettingsView = {
  plugin: ID,
  items: [
    { id: "remindAhead", title: "默认提前提醒 (分钟)", type: "number", default: 10, value: 10 },
    { id: "weekly", title: "每周五发周汇总", type: "boolean", default: false, value: true },
  ],
};

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === `/api/v1/plugins/${ID}`) return q.has("fail") ? Response.json({ error: "市场源超时: raw.githubusercontent.com 10 秒没有回应" }, { status: 502 }) : detail;
  if (path === PATH_PLUGIN_ALLOW_LIST) return { allow: [allowed], enabled: state === "pending" ? [] : [ID], choices: {} };
  if (path === `/api/v1/plugin-settings/${ID}`) return SETTINGS;
  return undefined;
});

export default function PluginDetailHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  return <div className="min-h-screen w-full bg-background">{ready && <div className="flex w-full flex-col gap-4 p-3 pb-6"><Detail id={ID} onBack={() => undefined} onChanged={() => undefined} /></div>}</div>;
}
