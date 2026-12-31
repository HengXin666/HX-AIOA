import { PERM_DATA_OWN, PERM_LOCATION, PERM_PUSH, PERM_READ_PREFIX, PERM_REPLACE, PERM_WEBVIEW, isRisky, isSlotId, slotDef, type PluginManifest } from "@hx-aioa/protocol";

// 插件详情 (切点 ui.plugins.detail, W6): 页签 概览 / 挂载点 / 权限 / 设置, 挂载点与权限两页的行从清单推出来; 纯函数, 自测 list-model.check.ts
// 入参: 插件清单 (服务端下发的 manifest) 与设置项个数; 结果: 页签与计数, 挂载点行, 权限行; core: 实现就是本文件
export const DETAIL_TABS = { overview: "概览", mounts: "挂载点", perms: "权限", settings: "设置" } as const;
export type DetailTab = keyof typeof DETAIL_TABS;

type Contrib = { id?: string; title?: string; summary?: string; slot?: string; file?: string; host?: string };
type Manifest = Pick<PluginManifest, "contributes" | "permissions" | "listens" | "emits" | "budget">;

export type MountRow = { key: string; title: string; sub?: string; where: string };
const NET_PREFIX = "net:";
const SEC_PER_MIN = 60;

const list = (m: Manifest, point: string): Contrib[] => ((m.contributes as Record<string, Contrib[] | undefined> | undefined)?.[point] ?? []).filter((c) => c && typeof c === "object");

/** 插件出现在哪里: 插槽挂载 (外框名取协议 SLOTS), 工作台面板, 命令, 主题; 顺序同清单 */
export function mountRows(m: Manifest): MountRow[] {
  const mounts = list(m, "mounts").map((c, i) => ({ key: `m:${c.id ?? i}`, title: c.title || c.id || "挂载", sub: c.summary, where: c.slot && isSlotId(c.slot) ? slotDef(c.slot).title : (c.slot ?? "插槽") }));
  const widgets = list(m, "widgets").map((c, i) => ({ key: `w:${c.id ?? i}`, title: c.title || c.id || "面板", where: "工作台面板" }));
  const commands = list(m, "commands").map((c, i) => ({ key: `c:${c.id ?? i}`, title: c.title || c.id || "命令", where: "命令" }));
  const themes = list(m, "themes").map((c, i) => ({ key: `t:${c.id ?? i}`, title: c.title || c.id || "主题", sub: c.file, where: "外观 → 主题" }));
  return [...mounts, ...widgets, ...commands, ...themes];
}

/** 挂载点按位置计数, 给页签计数与概览 */
export const mountCount = (m: Manifest): number => mountRows(m).length;

export type PermRow = { key: string; text: string; risky: boolean };

/** 权限的中文说法: 固定权限查表, 读别的插件数据与出网带上对象 */
export function permText(p: string): string {
  if (p === PERM_DATA_OWN) return "读写自己的插件数据";
  if (p === PERM_PUSH) return "给你发推送";
  if (p === PERM_WEBVIEW) return "打开内嵌网页";
  if (p === PERM_REPLACE) return "替换内核的默认实现";
  if (p === PERM_LOCATION) return "读手机位置";
  if (p.startsWith(PERM_READ_PREFIX)) return `读 ${p.slice(PERM_READ_PREFIX.length)} 的数据`;
  if (p.startsWith(NET_PREFIX)) return `访问 ${p.slice(NET_PREFIX.length)}`;
  return p;
}

/** 权限行: 高危的排前面 (放行与启用时要单独确认的那些) */
export function permRows(m: Manifest): PermRow[] {
  const rows = (m.permissions ?? []).map((p) => ({ key: p, text: permText(p), risky: isRisky(p) }));
  return [...rows.filter((r) => r.risky), ...rows.filter((r) => !r.risky)];
}

/** 额度一行: 定时, Agent 拉取, 界面重取, 自报请求数; 都没写返回空 */
export function budgetText(m: Manifest): string {
  const b = m.budget;
  if (!b) return "";
  const every = (s: number) => (s % SEC_PER_MIN === 0 ? `${s / SEC_PER_MIN} 分钟` : `${s} 秒`);
  return [b.cron ? `定时 ${b.cron}` : "", b.agentPoll ? `Agent 每 ${every(b.agentPoll)}拉一次` : "", b.viewPoll ? `界面每 ${every(b.viewPoll.everySec)}重取` : "", b.requestsPerDay !== undefined ? `每天至多 ${b.requestsPerDay} 次请求` : ""].filter(Boolean).join(" · ");
}

/** 页签计数: 没有的写 0 (页签照出, 里面给空态) */
export function tabCounts(m: Manifest, settings: number): Record<DetailTab, number | null> {
  return { overview: null, mounts: mountCount(m), perms: (m.permissions ?? []).length, settings };
}
