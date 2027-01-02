// 插件界面通用渲染自测 (服务端渲染成 HTML 再查文字): node --import tsx client/web/src/ui/pview/render.check.tsx (不进应用包)
import { applyViewPatch, type PluginView } from "@hx-aioa/protocol";
import AGENTS from "../../../../../protocol/fixtures/plugin-view/agents.json";
import MEDIA from "../../../../../protocol/fixtures/plugin-view/media.json";
import { renderToStaticMarkup } from "react-dom/server";
import { accentStyle, NowCtx } from "./ctx";
import { nodeKeys, Nodes } from "./nodes";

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

// 1.3 (#612): Agent 节点, 样例与服务端单测, 安卓 PluginViewTest 同一份
const strip = (h: string) => h.replace(/<[^>]+>/g, "");
const fx = strip(renderToStaticMarkup(
  <NowCtx.Provider value={AGENTS.now}>
    <Nodes nodes={(AGENTS.view as PluginView).nodes} />
  </NowCtx.Provider>,
));
for (const s of ["需要你看", "提交检查未过", "已跑 12 分 0 秒", "自上次查看以来", "次失败", "来自 2 个 Agent", "全部标为已看", "HX-AIOA", "2 个 Agent", "home 库", "oa_2/", "在做", "等待", "已结束", "新 2 检查点 · 3 改动", "第 4 步", "安卓模型/JSON/Kit 件/映射", "/8", "impl", "协议节点定稿", "已跑 30 秒", "pnpm run typecheck", "已解决", "上一步", "原始操作流", "计划已全部完成", "改了", "连接提示", "合并"]) ok(fx.includes(s), `Agent 节点渲染出 ${s}`);
ok(!fx.includes("第 6 步") && fx.includes("/5"), "计划做完时不写第几步");
ok(!fx.includes("client/web/src/ui/kit/agent.tsx"), "时间线与文件片收在 原始操作流 里, 点开前不渲染");
ok((fx.match(/删除/g) ?? []).length === 2, "行尾常显的删除不点开也在, 确认框没打开前不渲染");
type Fx = { nodes: { t: string; nodes?: { t: string; items?: { detail?: PluginView["nodes"] }[] }[] }[] };
const detail = (AGENTS.view as unknown as Fx).nodes.find((x) => x.t === "group")!.nodes![0]!.items![0]!.detail!;
const open = strip(renderToStaticMarkup(
  <NowCtx.Provider value={AGENTS.now}>
    <Nodes nodes={detail} />
  </NowCtx.Provider>,
));
for (const s of ["执行", "pnpm run typecheck", "运行中", "新", "还有 4 条", "改过的文件", "plugin-view.ts", "client/web/src/ui/kit/", "+4"]) ok(open.includes(s), `原始操作流里有 ${s}`);
ok(!open.includes("docs/design/ui-spec/patterns/README.md"), "时间线默认只露前 peek 条");
const pink = accentStyle("#ff88ff") as Record<string, string>;
ok(pink["--primary"] === "#ff88ff" && pink["--sem-accent"] === "#ff88ff" && pink["--primary-foreground"] === "#0D0D0D" && pink["--sem-on-accent"] === "#0D0D0D", "插件主色也换按钮与页签用的 --primary, 粉底上配深字 (#2271)");
ok(accentStyle() === undefined, "没给主色不改");
// 局部替换: patch 只换同 key 的节点; 前面多一条提示时, 后面的段与页签 React key 不变 (不重挂, 折叠/页签/滚动保住)
const ep = (on: boolean): PluginView["nodes"][number] => ({ t: "grid", key: "eps", title: "选集", items: [{ id: "1", label: "1", on, note: on ? "已看第 1 话" : "未看第 1 话" }] });
const det: PluginView = { v: 1, nodes: [{ t: "section", title: "简介", fold: true, nodes: [{ t: "text", text: "长简介" }] }, ep(false), { t: "tabs", items: [{ id: "a", title: "在看", nodes: [] }] }] };
const patched = applyViewPatch(det, [{ key: "eps", node: ep(true) }])!;
ok(patched.nodes[0] === det.nodes[0] && patched.nodes[2] === det.nodes[2], "patch 外的节点原样保留");
const ph = renderToStaticMarkup(<Nodes nodes={patched.nodes} />);
ok(ph.includes("已看第 1 话") && !ph.includes("未看第 1 话") && !ph.includes("长简介"), "patch 后格子换成新的, 折叠段仍收起");
ok(applyViewPatch(det, [{ key: "nope", node: null }]) === null, "找不到 key 回 null, 宿主退回重取");
const before = nodeKeys(det.nodes);
const after = nodeKeys([{ t: "banner", tone: "warning", text: "待写回" }, ...det.nodes]);
ok(JSON.stringify(after.slice(1)) === JSON.stringify(before) && before[1] === "k:eps", "顶上多一条 banner, 段/格子/页签的 key 不变");
// #2351 富节点: hero / rating / sheet / posters rail+rows+aux / chips 带数可点 / 行 cover+stars / actions block, 样例与安卓, 服务端单测同一份
const media = renderToStaticMarkup(<Nodes nodes={(MEDIA.view as PluginView).nodes} />);
const mt = strip(media);
for (const s of ["葬送的芙莉莲", "2023 年 10 月", "连载至", "已完结", "8.9", "1796 人评分", "#617", "我的评分", "已在看", "看完第 13 话", "选集", "奇幻", "518", "继续观看", "看完第 14 话", "药屋少女的呢喃", "看过 03 · 全 24 话", "看完第 4 话", "孤独摇滚!", "7.7", "芙莉莲粉", "节奏慢但很耐看"]) ok(mt.includes(s), `富节点渲染出 ${s}`);
ok(media.includes('data-kit="hero"') && media.includes('data-kit="rating"') && media.includes('data-kit="sheet"'), "hero / rating / sheet 画成同名 Kit 件");
ok(media.includes('data-kit="poster-rail"') && media.includes('data-kit="poster-rows"') && media.includes("data-row"), "posters 的 rail 与 rows 排法");
ok(!mt.includes("05") && !mt.includes("选集 · 全 12 话"), "sheet 里的集数格点开前不渲染");
ok(media.includes('aria-pressed="true"'), "带 action 的标签可点, on 标选中");
ok((media.match(/role="img" aria-label="(9|7) \/ 10"/g) ?? []).length === 2, "评价行的只读星级");
ok(/class="[^"]*w-full[^"]*"[^>]*>看完第 13 话/.test(media), "actions.block 是全宽按钮");
// #2625: 段首图左图右文, 图是固定比例框, 数字格是等宽栅格
const lead = renderToStaticMarkup(<Nodes nodes={[{ t: "section", title: "条目", nodes: [{ t: "image", url: "https://example.com/c.jpg", alt: "封面" }, { t: "kv", items: [{ label: "放送", value: "2023" }] }, { t: "text", text: "简介" }] }, { t: "section", title: "只有图", nodes: [{ t: "image", url: "https://example.com/d.jpg" }] }, { t: "stats", items: [{ label: "在看", value: "3" }] }]} />);
ok((lead.match(/data-kit="media-lead"/g) ?? []).length === 1 && lead.includes("放送") && lead.includes("简介"), "段首图且后面还有内容才左图右文, 只有图的段照常");
ok((lead.match(/data-ratio="poster"/g) ?? []).length === 2 && lead.includes("aspect-[2/3]") && lead.includes("animate-pulse"), "图取到前按竖框画同尺寸骨架");
ok(/data-kit="stats" class="grid/.test(lead), "数字格是栅格");
console.log(`render.check: ${n} 项通过`);
