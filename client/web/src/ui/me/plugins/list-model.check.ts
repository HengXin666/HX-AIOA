// 插件页 (W6) 自测: 左列表的页签与分组, 行尾开关条件, 撤销提示, 详情页的挂载点 / 权限 / 页签计数; node --import tsx client/web/src/ui/me/plugins/list-model.check.ts (不进应用包)
import type { PluginManifest } from "@hx-aioa/protocol";
import type { PluginItem } from "../../../core/plugins";
import { budgetText, mountRows, permRows, permText, tabCounts as detailCounts } from "./detail-model";
import { canToggle, groupsOf, pickIn, tabCounts, tabOf, toggleToast, withEnabled } from "./list-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const eq = (a: unknown, b: unknown, what: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

const allow = (id: string, extra: object = {}) => ({ id, version: "1.0.0", name: id, by: "u", at: 0, ...extra });
const inst = (id: string) => ({ id, version: "1.0.0", name: id, channel: "c", keyId: "k", installed: 0 });
const facets = (agent: boolean) => ({ platforms: ["web" as const], agent, server: false, external: [] });
const item = (id: string, x: Partial<PluginItem> = {}): PluginItem => ({ id, name: id, summary: "", version: "1.0.0", facets: facets(false), ...x }) as PluginItem;

const ITEMS: PluginItem[] = [
  item("a.on", { allowed: allow("a.on"), enabled: true }),
  item("a.agent", { allowed: allow("a.agent"), installed: inst("a.agent"), facets: facets(true) }),
  item("a.dev", { dev: true, allowed: allow("a.dev", { dev: true }) }),
  item("a.ready", { allowed: allow("a.ready") }),
  item("a.pending"),
  item("a.foreign", { foreign: true, allowed: allow("a.foreign", { dev: true }) }),
];
const none = new Set<string>();

// 页签: 装了 / 启用了 / 开发中 (含别人的) 在 已安装, 其余在 发现
eq(ITEMS.map((p) => tabOf(p, none)), ["installed", "installed", "installed", "discover", "discover", "installed"], "页签归属");
eq(tabCounts(ITEMS, none), { installed: 4, discover: 2 }, "页签计数");
// 本次会话拨过开关 (sticky) 的停用后留在 已安装 的 已停用 组
const off = withEnabled(ITEMS, "a.on", false);
ok(!off.find((p) => p.id === "a.on")?.enabled, "停用后本地去掉 enabled");
eq(tabOf(off.find((p) => p.id === "a.on")!, none), "discover", "没 sticky 时停用的去 发现");
const sticky = new Set(["a.on"]);
eq(groupsOf(off, "installed", sticky).map((g) => [g.key, g.items.map((p) => p.id)]), [["dev", ["a.dev", "a.foreign"]], ["on", ["a.agent"]], ["off", ["a.on"]]], "已安装分组: 开发中, 已启用, 已停用");
eq(groupsOf(ITEMS, "discover", none).map((g) => [g.key, g.items.map((p) => p.id)]), [["ready", ["a.ready"]], ["pending", ["a.pending"]]], "发现分组: 可启用, 待放行");
eq(groupsOf([], "installed", none), [], "空组不出");
ok(withEnabled(ITEMS, "a.ready", true).find((p) => p.id === "a.ready")?.enabled === true, "启用后本地补 enabled");

// 行尾开关: 与右键菜单 "在我的账号启用" 同一条件
const byId = (id: string) => ITEMS.find((p) => p.id === id)!;
ok(canToggle(byId("a.on"), true), "无 Agent 已放行: 主人有开关");
ok(!canToggle(byId("a.agent"), true), "带 Agent: 主人是安装不是开关");
ok(canToggle(byId("a.agent"), false), "带 Agent: 子号有开关");
ok(!canToggle(byId("a.dev"), true), "开发插件没有开关");
ok(!canToggle(byId("a.pending"), true), "没放行没有开关");
ok(!canToggle(byId("a.foreign"), true), "别人的开发插件没有开关");
ok(canToggle(byId("a.ready"), true, false) && !canToggle(byId("a.ready"), true, true), "详情页按清单传 agent 覆盖分面");

// 选中: 已选的还在就不动, 不在给第一项
const groups = groupsOf(ITEMS, "discover", none);
eq(pickIn(groups, "a.pending"), "a.pending", "已选的还在");
eq(pickIn(groups, "a.on"), "a.ready", "已选的不在这个页签, 给第一项");
eq(pickIn([], null), null, "空列表没有选中");

// 撤销提示: 文字与拨回去的值
eq(toggleToast("地铁", false), { text: "已停用 地铁", undoTo: true }, "停用提示");
eq(toggleToast("地铁", true), { text: "已启用 地铁", undoTo: false }, "启用提示");

// 详情: 挂载点 (插槽外框名取协议 SLOTS), 权限 (高危在前), 额度, 页签计数
const m = {
  contributes: {
    mounts: [{ id: "board", slot: "app.page", title: "看板", summary: "全部待办" }, { id: "card", slot: "overview.card", title: "重点" }],
    widgets: [{ id: "w", title: "面板" }],
    commands: [{ id: "c", title: "分享" }],
    themes: [{ id: "x.nord", file: "themes/nord.json" }],
  },
  permissions: ["data:own", "net:api.github.com", "device.location"],
  budget: { cron: "*/30 * * * *", agentPoll: 1800, requestsPerDay: 200 },
} as unknown as PluginManifest;
eq(mountRows(m).map((r) => [r.title, r.where]), [["看板", "独立页面"], ["重点", "总览卡片"], ["面板", "工作台面板"], ["分享", "命令"], ["x.nord", "外观 → 主题"]], "挂载点行");
eq(permRows(m).map((r) => [r.text, r.risky]), [["访问 api.github.com", true], ["读手机位置", true], ["读写自己的插件数据", false]], "权限行高危在前");
eq(permText("data:read:a.todo.items"), "读 a.todo.items 的数据", "读别的插件数据");
eq(budgetText(m), "定时 */30 * * * * · Agent 每 30 分钟拉一次 · 每天至多 200 次请求", "额度一行");
eq(budgetText({} as PluginManifest), "", "没写额度");
eq(detailCounts(m, 2), { overview: null, mounts: 5, perms: 3, settings: 2 }, "详情页签计数");
eq(mountRows({} as PluginManifest), [], "没有挂载点");

console.log(`插件页 list-model.check: ${n} 项通过`);
