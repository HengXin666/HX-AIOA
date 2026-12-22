import { PATH_PLUGIN_DEV_MODE, PATH_PLUGINS, type PluginAllow, type PluginInstall, type PluginList } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_NOW, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import Plugins from "../Plugins";

// ?mock=plugins: 插件首页 (市场) 截图自检 (#925), 主人视角; &empty=1 市场为空, &err=1 市场源报错, &fail=1 整个列表取不到, &none=1 筛选无结果
const q = new URLSearchParams(location.search);
const DAY = 86_400_000;
type Item = PluginList["plugins"][number];
const inst = (id: string, version: string, ago: number): PluginInstall => ({ id, version, name: id, channel: "", keyId: "", installed: MOCK_NOW - ago });
const allow = (id: string, version: string, ago: number): PluginAllow => ({ id, version, name: id, by: "u_me", at: MOCK_NOW - ago });
const PLUGINS: Item[] = [
  { id: "hengxin666.todo", name: "待办", summary: "群里的 Agent 帮你记待办, 到点提醒, 在 App 里勾选完成。", version: "2.4.0", icon: "list-checks", category: ["效率"], tags: ["提醒"], facets: { platforms: ["web", "android"], agent: true, server: true, external: [] }, installed: inst("x", "2.4.0", 3 * DAY), allowed: allow("x", "2.4.0", 3 * DAY) },
  { id: "hengxin666.github", name: "GitHub 授权", summary: "给别的插件提供 GitHub 访问, 一次授权多处使用。", version: "1.6.2", icon: "github", category: ["开发"], tags: ["基础"], facets: { platforms: ["*"], agent: false, server: true, external: ["GitHub"] }, enabled: true, allowed: allow("x", "1.6.2", 9 * DAY) },
  { id: "hengxin666.hxoa", name: "hxoa 工作区", summary: "把本机项目目录映射给云 Agent, 在面板里管令牌, 合并与连接。", version: "3.1.0", icon: "terminal", category: ["开发", "工具"], facets: { platforms: ["web"], agent: true, server: true, external: [] }, installed: inst("x", "3.0.4", 20 * DAY), allowed: allow("x", "3.1.0", DAY) },
  { id: "loli.feed", name: "资讯速递", summary: "每天早上把关注的开源与热点整理成信息流卡片。", version: "0.9.1", icon: "cloud", category: ["资讯"], tags: ["每日", "订阅"], sourceName: "loli/aioa-market", facets: { platforms: ["web", "android"], agent: true, server: false, external: ["RSS"] } },
  { id: "xiaoming.standup", name: "站会助手", summary: "工作日 10 点在群里收集昨天做了什么, 今天做什么, 有没有卡点。", version: "1.2.0", icon: "tag", category: ["效率", "社交"], facets: { platforms: ["android"], agent: true, server: false, external: [] }, client: { level: "unsupported" } as Item["client"] },
  { id: "hengxin666.keys", name: "密钥柜", summary: "把常用令牌加密存在服务端, Agent 按需读取, 每次读取留痕。", version: "0.3.0", icon: "key", category: ["工具"], dev: true, facets: { platforms: ["web"], agent: true, server: true, external: [] } },
];

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === PATH_PLUGINS) {
    if (q.has("fail")) return Response.json({ error: "市场源超时: raw.githubusercontent.com 10 秒没有回应" }, { status: 502 });
    const list: PluginList = { plugins: q.has("empty") ? [] : PLUGINS, admin: true, owner: true };
    if (q.has("err")) list.error = "市场源 loli/aioa-market 拉取失败: 404 index.json 不存在";
    return list;
  }
  if (path === PATH_PLUGIN_DEV_MODE) return { on: false };
  return undefined;
});

const SEARCH_MS = 900;
// 筛选无结果: 等列表画出来后在搜索框里打一个搜不到的词
function typeMiss() {
  const el = document.querySelector<HTMLInputElement>("input[placeholder^=搜索]");
  if (!el) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, "不存在的插件");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export default function PluginsHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  useEffect(() => {
    if (!ready || !q.has("none")) return;
    const t = setTimeout(typeMiss, SEARCH_MS);
    return () => clearTimeout(t);
  }, [ready]);
  return <div className="min-h-screen w-full bg-background">{ready && <div className="flex w-full flex-col gap-4 p-3 pb-6">{<Plugins />}</div>}</div>;
}
