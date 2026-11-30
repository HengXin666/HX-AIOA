// 插件扩展点在 Web 的宿主 (#176): 命令, 组件, 设置, 主题, 聊天呈现; 都按 /plugin-contrib 给本账号生效的贡献渲染,
// 收到 plugin_update 重拉。与安卓 settings/PluginTheme.kt 等同一套接口。
import {
  PATH_PLUGIN_COMMAND,
  PATH_PLUGIN_CONTRIB,
  PATH_PLUGIN_SETTINGS,
  pluginChannel,
  QUERY_CLIENT,
  QUERY_CLIENT_BUILD,
  type CommandRun,
  type Contribution,
  type PluginContribView,
  type PluginSettingsView,
} from "@hx-aioa/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, fill } from "./auth";
import { chats } from "./chats";
import { usePluginRev } from "./plugins";
import { shares } from "./shares";

export type ContribItem = Contribution & { plugin: string };

const client = () => `${QUERY_CLIENT}=web&${QUERY_CLIENT_BUILD}=${__WEB_BUILD__.web}`;
const JSON_HEADERS = { "content-type": "application/json" };

export const contrib = (point: string) =>
  api<PluginContribView>(`${fill(PATH_PLUGIN_CONTRIB, point)}?${client()}`).then((v) => v.items as unknown as ContribItem[]);

/** 本账号在某扩展点上生效的贡献; 插件变了自动重拉, 拉失败当没有 (不挡页面) */
export function useContrib(point: string): ContribItem[] {
  const [rev] = usePluginRev();
  const [items, setItems] = useState<ContribItem[]>([]);
  useEffect(() => {
    let live = true;
    contrib(point)
      .then((v) => live && setItems(v))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [point, rev]);
  return items;
}

/** 执行一条插件命令; 返回给用户看的一句结果 */
export async function runCommand(c: ContribItem): Promise<string> {
  const run = c.run as CommandRun | undefined;
  if (!run) return "这条命令只在安卓上有";
  if ("open" in run) {
    window.open(run.open, "_blank", "noopener,noreferrer");
    return "已打开";
  }
  // 共享 (#204): 打开内核共享面板, 不经插件服务端
  if ("share" in run) {
    shares.open({ plugin: c.plugin, type: run.share });
    return "已打开共享面板";
  }
  if ("send" in run) {
    chats.outbox.send(pluginChannel(c.plugin), run.send, {});
    return "已发给插件";
  }
  // 服务端代理执行, 只放行插件自己的接口 (#176)
  await api<unknown>(fill(PATH_PLUGIN_COMMAND, c.plugin, c.id), { method: "POST", body: "{}", headers: JSON_HEADERS });
  return "已完成";
}

export const settingsOf = (id: string) => api<PluginSettingsView>(fill(PATH_PLUGIN_SETTINGS, id));
export const saveSettings = (id: string, values: Record<string, unknown>) =>
  api<PluginSettingsView>(fill(PATH_PLUGIN_SETTINGS, id), { method: "PUT", body: JSON.stringify({ values }), headers: JSON_HEADERS });

// core.theme.base 的颜色令牌 (与安卓 AioaColors 同名) -> HX-UI 的 CSS 变量
export const THEME_VARS: Record<string, string[]> = {
  background: ["--background"],
  surface: ["--card", "--popover"],
  surfaceAlt: ["--muted", "--secondary"],
  border: ["--border"],
  text: ["--foreground", "--card-foreground"],
  textSecondary: ["--muted-foreground"],
  accent: ["--primary", "--brand"],
  onAccent: ["--primary-foreground"],
  success: ["--success"],
  warning: ["--warning"],
  danger: ["--destructive"],
};

// core.chat.renderer 的时间显示方式: 小型订阅源, 消息行 (memo 组件) 订阅它, 切换后已显示的消息也立刻刷新
let absoluteTime = false;
const timeSubs = new Set<() => void>();
export function setAbsoluteTime(v: boolean): void {
  if (absoluteTime === v) return;
  absoluteTime = v;
  timeSubs.forEach((fn) => fn());
}
const subscribeTime = (fn: () => void) => (timeSubs.add(fn), () => void timeSubs.delete(fn));
export const useChatTimeAbsolute = () => useSyncExternalStore(subscribeTime, () => absoluteTime);
export const fullTime = (ts: number) => new Date(ts).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
