import type { PluginView as View, ViewActBody, ViewReply } from "@hx-aioa/protocol";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import { Blocks } from "lucide-react";
import { useEffect } from "react";
import V113_FX from "../../../../../protocol/fixtures/plugin-view/v113.json";
import { KitPage, KitToaster } from "../kit";
import { PluginView } from "./PluginView";

// ?pvmock&v113: 插件界面 1.13 全部新节点与新字段 (样例 protocol/fixtures/plugin-view/v113.json, 与服务端单测, 安卓 A2 同一份), 整页插槽外框, 截图自检用
const params = new URLSearchParams(location.search);
export const V113 = params.has("v113");
const MIN = 60_000;

// 样例的时刻平移到 "2 分钟前" 起, ago 读起来像真的
const shift = (v: unknown, d: number): unknown =>
  Array.isArray(v) ? v.map((x) => shift(x, d)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "at" && typeof x === "number" ? x + d : shift(x, d)])) : v;
const newest = Math.max(...JSON.stringify(V113_FX.view).match(/"at":(\d+)/g)!.map((m) => Number(m.slice(5))));
const FX = shift(V113_FX.view, Date.now() - 2 * MIN - newest) as View;
// 样例顶层有一串散放的节点 (为了一份覆盖全部写法); 截图默认按插件页的常见排法把它们收进区块, 节点本身原样; &asis 看样例原样 (不用 raw: Vite 把 ?raw 当导入后缀拦掉)
const pick = (...ts: string[]) => FX.nodes.filter((n) => ts.includes(n.t));
const [toolbar, columns, svc] = FX.nodes;
const GROUPED: View = {
  ...FX,
  nodes: [
    toolbar!,
    columns!,
    svc!,
    { t: "columns", cols: 2, nodes: [
      { t: "section", title: "日志与上线", icon: "history", nodes: pick("tabs") },
      { t: "section", title: "主机资料", icon: "info", nodes: pick("kv", "copy", "kbd", "segmented", "avatars") },
    ] },
    { t: "columns", cols: 2, nodes: [
      { t: "section", title: "说明", icon: "book-open", actions: pick("actions").flatMap((n) => (n.t === "actions" ? n.items : [])), nodes: pick("md") },
      { t: "section", title: "备份", icon: "archive", nodes: pick("empty") },
    ] },
  ],
};
const VIEW = params.has("asis") ? FX : GROUPED;

// 假服务端的动作回包: 演示 1.13 回执的语气与撤销
const REPLY: Record<string, ViewReply> = {
  refresh: { toast: "已刷新", tone: "success" },
  clearSvc: { toast: "已清空全部服务", tone: "danger", undo: { call: "undoClear", label: "撤销" } },
  undoClear: { toast: "已恢复", tone: "primary" },
};

/** dev-harness 的假 fetch 调它: 取界面回样例, 动作回 REPLY 里的回执 (没写的回一句 "已执行")。 */
export function v113Reply(init?: RequestInit): Response {
  if (init?.method !== "POST") return Response.json(VIEW);
  const body = JSON.parse(String(init.body ?? "{}")) as ViewActBody;
  const form = body.form ? ` ${Object.values(body.form).join(" ")}` : "";
  return Response.json(REPLY[body.call] ?? { toast: `已执行 ${body.call}${form}`, tone: "muted" });
}

export default function V113Harness() {
  const { setMode, setAccent } = useTheme();
  useEffect(() => {
    setMode((params.get("theme") ?? "dark") as ThemeMode);
    setAccent("ink");
    // setMode / setAccent 每次都是新函数, 放进依赖会一直重设主题
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="min-h-dvh bg-background">
      <KitPage title="插件界面 1.13" sub="指标卡, 计量条, 状态, 标签组, 分段, 快捷键, 代码块, 可复制的值, 时间线, 步骤, 头像组, 图表, Markdown, 工具条, 并排列; 段头动作, 行首图标, 页签计数, 空态动作, 对象形确认, 只读弹出" icon={<Blocks />}>
        <PluginView plugin="hengxin666.demo" view="v113" bare opts={{ slot: "app.page" }} />
      </KitPage>
      <KitToaster />
    </div>
  );
}
