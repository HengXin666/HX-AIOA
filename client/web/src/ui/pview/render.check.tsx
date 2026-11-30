// 插件界面通用渲染自测 (服务端渲染成 HTML 再查文字): node --import tsx client/web/src/ui/pview/render.check.tsx (不进应用包)
import type { PluginView } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { NowCtx } from "./ctx";
import { Nodes } from "./nodes";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const NOW = Date.now();
const view: PluginView = {
  v: 1,
  nodes: [
    { t: "banner", tone: "warning", title: "被限流", text: "暂停到 08:00", action: { call: "retry", label: "重试" } },
    { t: "section", title: "隐藏账号", summary: "a1 在用", fold: true, nodes: [{ t: "text", text: "收起的说明" }] },
    { t: "section", title: "账号", nodes: [{ t: "kv", items: [{ label: "今日", value: "3 / 100" }, { label: "恢复", time: { at: NOW + 90_000, fmt: "in" } }] }] },
    { t: "progress", i: 2, n: 5, label: "正在查 甲", live: true },
    { t: "stats", items: [{ label: "监控", value: "5 项" }] },
    { t: "form", id: "login", fields: [{ name: "phone", label: "手机号", type: "phone", placeholder: "手机号" }], actions: [{ call: "send", label: "发验证码" }] },
    { t: "list", rows: [{ id: "a", title: "显卡 5090", value: "¥19,999", delta: { text: "↓ ¥100", tone: "success" }, badges: [{ text: "到价", tone: "success" }], time: { at: NOW - 61_000, fmt: "ago", label: "更新于 " }, links: [{ label: "京东 · 自营", url: "https://item.jd.com/1.html" }], actions: [{ call: "del", label: "删除", tone: "danger", confirm: "确定?" }] }] },
    { t: "tree", nodes: [{ id: "gpu", title: "显卡", summary: [{ label: "组内最低", value: "¥2,999" }, { label: "共", value: "3 项" }], children: [{ id: "rtx50", title: "RTX 50", summary: [{ label: "降价", value: "1 项" }], rows: [{ id: "r", title: "隐藏的 5090" }] }] }] },
    { t: "table", cols: ["商城", "价格"], rows: [["京东", "1"]] },
    { t: "link", label: "打开", url: "https://example.com" },
    { t: "empty", text: "还没有监控项" },
  ],
};
const html = renderToStaticMarkup(
  <NowCtx.Provider value={NOW}>
    <Nodes nodes={view.nodes} />
  </NowCtx.Provider>,
);
for (const s of ["被限流", "暂停到 08:00", "重试", "账号", "3 / 100", "1 分 30 秒后", "第 2 / 5 项", "正在查 甲", "5 项", "手机号", "发验证码", "显卡 5090", "¥19,999", "到价", "京东", "打开", "还没有监控项", "显卡", "组内最低", "¥2,999", "RTX 50", "降价"]) ok(html.includes(s), `渲染出 ${s}`);
ok(!html.includes("隐藏的 5090"), "第二层默认收起, 组内的行点开才渲染");
ok(!html.includes("京东 · 自营"), "链接在收起的详情里, 点开前不渲染");
for (const s of ["↓ ¥100", "更新于", "删除"]) ok(!html.includes(s), `次要信息 ${s} 收在行详情里`);
ok(html.includes("隐藏账号") && html.includes("a1 在用") && !html.includes("收起的说明"), "fold 的分区只露标题与 summary");
ok(html.includes('href="https://example.com"') && html.includes('rel="noopener noreferrer"'), "外链新标签打开");
console.log(`render.check: ${n} 项通过`);
