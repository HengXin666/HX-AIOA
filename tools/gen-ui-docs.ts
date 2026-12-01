import { readFileSync, writeFileSync } from "node:fs";
import { SLOTS, UI_ICONS, UI_KIT, type SlotDef } from "@hx-aioa/protocol";

// 由组件目录生成插件界面文档 (#214): docs/api/plugin-ui.md 给人, skill 的 impl/ui.md 给 Agent, 两份同源;
// npm run gen:ui-docs 生成, --check 只核对 (CI 用), 不一致退出码 1。
const OUT = ["docs/api/plugin-ui.md", ".agents/skills/hx-aioa-plugin/steps/3-implement/impl/ui.md"];

const EXAMPLE: Record<string, string> = {
  section: 'ui.section("账号", [ui.kv([ui.cell("在用", "a1")])], { fold: true, summary: "a1 在用" })',
  tabs: 'ui.tabs([ui.tab("all", "全部", [ui.list(rows)]), ui.tab("hit", "到价", [ui.list(hits)], "3")])',
  stats: 'ui.stats([ui.cell("监控", "12 项"), ui.cell("降价", "3 项", "success")])',
  kv: 'ui.kv([ui.cell("间隔", "每 3 小时"), { label: "更新", time: ui.time(at, "ago") }])',
  list: 'ui.list([{ id, title, subtitle, value: "¥1999", delta: ui.badge("↓ ¥100", "success"), facts: [ui.cell("史低", "¥1899")], detail: [...] }], "还没有项目")',
  tree: 'ui.tree([{ id: "g:显卡", title: "显卡", summary: [ui.cell("最低", "¥1999")], rows }], "还没有项目")',
  banner: 'ui.banner("danger", "登录失效, 重新登录后继续", { title: "账号", action: ui.action("login", "去登录") })',
  empty: 'ui.empty("今天没有降价")',
  progress: 'ui.progress(3, 12, { label: "正在查 5090", live: true })',
  actions: 'ui.actions([ui.action("add", "添加", { tone: "primary", icon: "plus" })])',
  form: 'ui.form("login", [{ name: "phone", label: "手机号", type: "phone" }], [ui.action("send", "发验证码")])',
  text: 'ui.text("每项至少间隔 3 小时查一次", { tone: "muted", size: "s" })',
  table: 'ui.table(["商城", "价格", "店铺"], rows)',
  image: 'ui.image("https://...", "说明")',
  link: 'ui.link("商品页", "https://...")',
};

function slotRow(id: string, d: SlotDef): string {
  const nodes = d.nodes ? d.nodes.join(" ") : "全部";
  const extra = [d.maxRows ? `至多 ${d.maxRows} 行` : "", d.minPoll ? `刷新不快于 ${d.minPoll} 秒` : "", d.ctx ? `ctx: ${d.ctx.join(" ")}` : ""].filter(Boolean).join(", ");
  return `| \`${id}\` | ${d.title} | ${d.frame} | ${d.shown ? "是" : "用户添加后"} | ${d.limit} | ${nodes} | ${extra || "-"} |`;
}

export function render(): string {
  const kit = UI_KIT.map((k) => `| \`${k.name}\` | ${k.nodes.length ? k.nodes.map((n) => `\`${n}\``).join(" ") : "宿主外框"} | ${k.use} | ${k.avoid} |`);
  const ex = Object.entries(EXAMPLE).map(([n, code]) => `- \`${n}\`: \`${code}\`。`);
  return [
    "# 插件界面: 组件目录, 插槽与写法",
    "",
    "> 本文件由 `npm run gen:ui-docs` 从 `protocol/src/v1/ui-kit.ts` 与 `ui-slots.ts` 生成, 不要手改。设计见 `docs/design/ui-kit.md` (#214)。",
    "",
    "## 先记住三条",
    "",
    "1. 插件不写客户端代码, 也不手搓控件: 服务端插件用 `@hx-aioa/server/sdk` 的 `ui` 或 `recipes` 拼组件树, 两端用 AIOA Kit 的同名件画, 观感与主应用一致。",
    "2. 要新位置或新页面, 在清单 `contributes.mounts` 挂到插槽; 标题, 图标, 背景, 品牌徽章都由宿主外框画, 插件只给内容。",
    "3. 每个界面的单测调用 `@hx-aioa/server/testing` 的 `expectView(view, { slot })`; 手搓写法 (带色文字当提示, 拼字符串冒充字段, 连续文字当列表) 会让单测失败。",
    "",
    "## 组件目录",
    "",
    "| Kit 件 | 节点 | 什么时候用 | 不要这样用 |",
    "| --- | --- | --- | --- |",
    ...kit,
    "",
    "## 写法示例",
    "",
    ...ex,
    "",
    "整页先用模板: `recipes.listPage` (列表页), `recipes.board` (分组看板), `recipes.status` (插件详情状态段), `recipes.glance` (总览卡片)。",
    "",
    "## 插槽",
    "",
    "| 插槽 | 位置 | 外框 | 默认显示 | 每插件上限 | 收哪些节点 | 其它 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...Object.entries(SLOTS).map(([id, d]) => slotRow(id, d)),
    "",
    "清单写法如下。",
    "",
    "```json",
    '"contributes": {',
    '  "views": [{ "id": "<插件>.board", "title": "看板" }],',
    '  "mounts": [{ "id": "<插件>.page", "slot": "app.page", "view": "<插件>.board", "title": "看板", "icon": "tag" }]',
    "}",
    "```",
    "",
    "- `render(svc, uid, ctx, at)` 的 `at` 是 `{ slot, ctx }`: 经插槽打开时给, `ctx` 只有插槽登记过的键 (如 `app.page` 的 `path`)。",
    "- 插槽要客户端支持: 能力表 `CLIENT_CAPS.<端>.slots` 登记了的构建号起才显示, 清单 `engines.<端>` 写不低于它。",
    "- 插件的数据与界面不进底栏, 侧栏固定项; 总览卡片只在用户添加后出现。",
    "",
    "## 图标",
    "",
    "清单, 挂载与动作的 `icon` 只用下面这些 Lucide 名, 两端都内置。",
    "",
    "```text",
    UI_ICONS.join(" "),
    "```",
    "",
  ].join("\n");
}

const out = render();
const check = process.argv.includes("--check");
let stale = false;
for (const f of OUT) {
  const now = (() => {
    try {
      return readFileSync(f, "utf8");
    } catch {
      return "";
    }
  })();
  if (now === out) continue;
  if (check) {
    stale = true;
    console.error(`${f} 不是最新, 运行 npm run gen:ui-docs`);
  } else writeFileSync(f, out);
}
if (stale) process.exit(1);
