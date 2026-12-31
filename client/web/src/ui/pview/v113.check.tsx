// 插件界面 1.13 自测 (W4): node --import tsx client/web/src/ui/pview/v113.check.tsx (不进应用包)
// 样例 protocol/fixtures/plugin-view/v113.json 与服务端单测, 安卓 A2 同一份: view 是 1.13 全部新节点与新字段, legacy 是旧端降级后的样子
import { downgradeView, VIEW_FEATS_V113, type PluginView, type ViewNode } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import V113 from "../../../../../protocol/fixtures/plugin-view/v113.json";
import { toastKind, WEB_VF, WEB_VIEW_FEATS } from "../../core/pview-fmt";
import { NowCtx } from "./ctx";
import { Nodes } from "./nodes";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const FX = V113 as unknown as { feats: string[]; view: PluginView; legacy: PluginView };
const NOW = Math.max(...JSON.stringify(FX.view).match(/"at":(\d+)/g)!.map((m) => Number(m.slice(5)))) + 120_000;
const html = (nodes: ViewNode[], top = true) =>
  renderToStaticMarkup(
    <NowCtx.Provider value={NOW}>
      <Nodes nodes={nodes} top={top} />
    </NowCtx.Provider>,
  );
const strip = (h: string) => h.replace(/<[^>]+>/g, "");
const one = (node: object, top = false) => html([node as ViewNode], top);

// 能力标记: Web 声明全部 1.13 标记, 宿主就不再为 Web 降级
ok(FX.feats.every((f) => (WEB_VIEW_FEATS as readonly string[]).includes(f)) && VIEW_FEATS_V113.every((f) => WEB_VF.includes(f)), "WEB_VIEW_FEATS 与 ?vf= 含 1.13 全部标记");
ok(JSON.stringify(downgradeView(FX.view, new Set(WEB_VIEW_FEATS))) === JSON.stringify(FX.view), "带 Web 的标记时样例原样下发, 不降级");

// 15 种新节点各自画成同名 Kit 件
const KINDS: [string, object, string[]][] = [
  ["metric", { t: "metric", label: "CPU", value: "42", unit: "%", delta: { text: "↑ 5%", tone: "warning" }, spark: [30, 35, 40, 42], hint: "近 1 小时均值" }, ["CPU", "42", "%", "↑ 5%", "近 1 小时均值"]],
  ["meter", { t: "meter", label: "磁盘", value: 71, max: 100, tone: "warning", segments: [{ value: 50, label: "系统" }, { value: 21, tone: "warning", label: "日志" }] }, ["磁盘", "系统", "日志"]],
  ["status", { t: "status", text: "全部正常", tone: "success", live: true, hint: "30 秒前检查" }, ["全部正常"]],
  ["badges", { t: "badges", items: [{ text: "生产" }, { text: "告警 1", tone: "danger", live: true }] }, ["生产", "告警 1"]],
  ["segmented", { t: "segmented", id: "sort", label: "排序", value: "name", items: [{ value: "name", label: "名称" }, { value: "load", label: "负载", icon: "gauge" }], action: { call: "sort", label: "排序" } }, ["排序", "名称", "负载"]],
  ["kbd", { t: "kbd", label: "搜索", keys: ["⌘", "K"] }, ["搜索", "⌘", "K"]],
  ["code", { t: "code", title: "最近错误", lang: "bash", code: "$ systemctl status nginx", copy: true }, ["最近错误", "systemctl status nginx"]],
  ["copy", { t: "copy", label: "接入令牌", value: "hx_abcdefghijklmnop", mask: true }, ["接入令牌"]],
  ["timeline", { t: "timeline", items: [{ id: "e1", time: { at: NOW - 120_000, fmt: "ago" }, title: "部署完成", text: "v1.2.0", tone: "success", who: "CI" }], peek: 5 }, ["部署完成", "v1.2.0", "CI", "2 分 0 秒前"]],
  ["steps", { t: "steps", items: [{ id: "s1", title: "构建", status: "done" }, { id: "s2", title: "灰度", status: "current", note: "10%" }, { id: "s4", title: "回滚预案", status: "error", note: "缺脚本" }] }, ["构建", "灰度", "10%", "回滚预案", "缺脚本"]],
  ["avatars", { t: "avatars", label: "值班的人", items: [{ name: "恒心" }, { name: "小明" }, { name: "小红" }], max: 2 }, ["值班的人", "+1"]],
  ["chart", { t: "chart", kind: "bar", title: "请求量", labels: ["一", "二"], series: [{ name: "成功", values: [120, 180] }], unit: "次" }, ["请求量"]],
  ["md", { t: "md", text: "## 说明\n\n- 告警走推送" }, ["说明", "告警走推送"]],
  ["toolbar", { t: "toolbar", search: { id: "q", placeholder: "搜主机", action: { call: "search", label: "搜索" } }, actions: [{ call: "refresh", label: "刷新" }] }, ["搜主机", "刷新"]],
  ["columns", { t: "columns", cols: 2, nodes: [{ t: "text", text: "左列" }, { t: "text", text: "右列" }] }, ["左列", "右列"]],
];
ok(KINDS.length === 15 && KINDS.every(([k]) => FX.feats.includes(k)), "15 种新节点都在 1.13 标记里");
for (const [kind, node, words] of KINDS) {
  const h = one(node);
  ok(h.includes(`data-kit="${kind}"`), `${kind} 画成同名 Kit 件`);
  const t = strip(h);
  for (const w of words) ok(t.includes(w) || h.includes(`placeholder="${w}"`), `${kind} 渲染出 ${w}`);
}
ok(!strip(one(KINDS[7]![1])).includes("hx_abcdefghijklmnop"), "copy 的 mask 打码, 不露原值");
ok(!strip(one(KINDS[10]![1])).includes("小红"), "avatars 超过 max 的收成 +n");

// 整份样例: 新节点与新字段一起画, 收起的东西点开前不渲染
const full = html(FX.view.nodes);
const ft = strip(full);
for (const k of ["toolbar", "columns", "metric", "meter", "status", "badges", "timeline", "code", "copy", "kbd", "segmented", "avatars", "md", "facts-grid"]) ok(full.includes(`data-kit="${k}"`), `样例里的 ${k}`);
for (const s of ["服务", "3 在线", "添加", "nginx", "3 天", "postgres", "日志", "12", "没有备份", "还没有备份任务", "新建备份", "说明", "10.0.0.2", "Debian 12"]) ok(ft.includes(s), `样例渲染出 ${s}`);
ok(!ft.includes("指标来自探针"), "只读弹出 pop 的内容点开前不渲染");
ok(!ft.includes("清空全部服务?"), "段头菜单的对象形确认没点前不渲染");
ok(!ft.includes("回滚预案"), "第二个页签的步骤点开前不渲染");
// 整页顶层 (app.page) 指标卡自带卡片, 放进区块后只铺浅底
const plainOf = (top: boolean) => one({ t: "metric", label: "CPU", value: "1" }, top).includes("bg-sem-muted/50");
ok(!plainOf(true) && plainOf(false), "metric 在整页顶层是卡片, 在区块里只铺浅底");

// 老客户端兜底: 降级后的样例只剩老节点, Web 照老画法画得出同样的信息
const legacy = downgradeView(FX.view, new Set());
ok(JSON.stringify(legacy) === JSON.stringify(FX.legacy), "没带 1.13 标记时宿主降级成样例的 legacy");
ok(!JSON.stringify(legacy.nodes).match(/"t":"(metric|meter|status|badges|segmented|kbd|code|copy|timeline|steps|avatars|chart|md|toolbar|columns)"/), "legacy 里没有 1.13 新节点");
const lt = strip(html(legacy.nodes));
for (const s of ["CPU", "42 %", "磁盘", "服务", "全部正常 · 30 秒前检查", "nginx", "反向代理 · ⌘ + 1", "生产", "告警 1", "日志", "部署完成", "10.0.0.2", "••••••", "搜索 ⌘ + K", "没有备份"]) ok(lt.includes(s), `降级后仍渲染出 ${s}`);
// 再新的节点 (这一版还不认识) 不画也不崩, 前后节点照画
const unknown = strip(html([{ t: "text", text: "前" }, { t: "future-node", text: "看不见" } as unknown as ViewNode, { t: "text", text: "后" }]));
ok(unknown.includes("前") && unknown.includes("后") && !unknown.includes("看不见"), "不认识的节点跳过, 不影响前后");

// 回执 toastx 的语气
ok(toastKind({ tone: "danger" }) === "error" && toastKind({ tone: "warning" }) === "warning" && toastKind({ tone: "primary" }) === "info" && toastKind({ tone: "muted" }) === "info" && toastKind({}) === "success" && toastKind({ tone: "success" }) === "success", "回执语气: danger 出错, warning 警告, primary/muted 提示, 其余成功");

console.log(`v113.check: ${n} 项通过`);
