import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { VIEW_V113_TYPES, CLIENT_CAPS, kitBuilt, LINT_RULES, MAX_VIEW_KPI, MAX_VIEW_OPTIMISTIC, QUERY_VIEW_FEATS, SLOTS, UI_ICONS, UI_KIT, VIEW_FEATS, VIEW_FIELD_TYPES, VIEW_TIME_FMTS, VIEW_TONES, type SlotDef } from "@hx-aioa/protocol";

// 由组件目录生成插件界面文档 (#214): docs/api/plugin-ui.md 给人, skill 的 impl/ui.md 给 Agent, 两份同源;
// pnpm run gen:ui-docs 生成, --check 只核对 (CI 用), 不一致退出码 1。
const OUT = ["docs/api/plugin-ui.md", ".agents/skills/hx-aioa-plugin/steps/3-implement/impl/ui.md"];
// 两端效果截图 (#219): 由 pnpm run kit:shots 截, 这里生成并排的页面; 截图时记下组件库数据的哈希, 样例改了没重截 --check 报错
const SHOTS_DIR = "docs/api/plugin-ui";
const SHOTS_MD = `${SHOTS_DIR}/shots.md`;
const SHOTS_STAMP = `${SHOTS_DIR}/shots.stamp`;
const GALLERY = `${SHOTS_DIR}/gallery.json`;
const SHOTS_URL = "https://github.com/HengXin666/HX-AIOA/blob/main/docs/api/plugin-ui/shots.md";
// 同 kit-shots.ts: 还没两端实现的件 (planned / todo) 不截, 做齐了再进
const SHOT_KITS = UI_KIT.filter((k) => k.nodes.length && kitBuilt(k));
const END_NAME = { web: "Web", android: "安卓" } as const;
const todoText = (t: NonNullable<(typeof UI_KIT)[number]["todo"]>) => (Object.entries(t) as [keyof typeof END_NAME, string][]).map(([e, i]) => `${END_NAME[e]}待实现 ${i}`).join(", ");

// 列表行的字段 (ViewRow): 收起时只显示前五项, 其余点开后
const ROW_FIELDS: [string, string][] = [
  ["id", "行 id, 同一列表内唯一 (必填)"],
  ["title", "名称 (必填)"],
  ["subtitle", "次行; 有 note 时点开后才显示"],
  ["note", "次行的一句话说明 (不要拼数字, 数字放 facts)"],
  ["facts", "次行的一排小事实 `[{ label, value, tone? }]`, 如史低, 目标价, 字数, 更新时间 (time)"],
  ["value / tone", "右侧当前值与它的语义色"],
  ["badges", "右侧标签 `[{ text, tone?, live? }]`, 如 置顶, 到价, 已停用; `live` 圆点跳动, 表示正在进行 (如 Agent 在干活)"],
  ["dim", "整行变淡 (停用的项)"],
  ["delta", "变化 `{ text, tone? }`, 点开后显示"],
  ["time", "时刻 `{ at, fmt, label? }`, 点开后显示"],
  ["spark", "走势数组, 点开后画大图"],
  ["links", "链接 `[{ label, url }]`, 点开后显示"],
  ["toggle", "开关 `{ on, action }`, 点开后显示"],
  ["actions", "操作按钮, 点开后显示, 不超过 5 个"],
  ["detail", "点开后的一串节点"],
  ["cover", "#2351: 行首缩略图 `{ url, shape? }`, shape `round` 圆形头像 (评价, 人) / `thumb` 方角 (默认, 时间表) / `poster` 2:3 小封面"],
  ["stars", "#2351: 只读星级 `{ value, max? }` (评价列表), value 是 0 到 max (默认 10) 的数"],
  ["pin", "1.3 (#612): actions 常显 (Web 行尾, 安卓行下), 1 到 3 个, 中性小按钮, 危险的先 KitConfirm; pin 行不就地展开 (没有 ⌄), 不能再带 detail / links / toggle"],
];

const SDK = `import { defineServerPlugin, recipes, ui, type ViewArgs } from "@hx-aioa/server/sdk";
import manifest from "../plugin.json";

export default defineServerPlugin({
  id: "<作者>.<名字>",
  manifest,
  create: (ctx) => new MyService(ctx),
  views: {
    "<作者>.<名字>.page": {
      // at = { slot, ctx } 经插槽打开时才有; ctx 来自客户端, 只当本账号数据里的键用
      render: (svc, uid, ctx, at) => recipes.listPage({ rows: svc.rows(uid), empty: "还没有内容" }),
      // args 是 ViewArgs (字符串, 数字或布尔); 不回 view 时宿主重画 render; 回 go (站内 #/ 或 https) 时两端照点链接那样跳过去 (#1311)
      act: async (svc, uid, call, args: ViewArgs, ctx, at) => ({ toast: "好了" }),
    },
  },
});`;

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
  const kit = UI_KIT.map((k) => `| \`${k.name}\` | ${k.nodes.length ? k.nodes.map((n) => `\`${n}\``).join(" ") : "宿主外框"}${k.planned ? ` (待实现 ${k.planned})` : k.todo ? ` (${todoText(k.todo)})` : ""} | ${k.use} | ${k.avoid} |`);
  const ex = Object.entries(EXAMPLE).map(([n, code]) => `- \`${n}\`: \`${code}\`。`);
  return [
    "# 插件界面: 组件目录, 插槽与写法",
    "",
    "> 本文件由 `pnpm run gen:ui-docs` 从 `protocol/src/v1/ui-kit.ts` 与 `ui-slots.ts` 生成, 不要手改。设计见 `docs/design/ui-kit.md` (#214)。",
    "",
    "> 想先看效果: 在插件市场装 **组件库** (`hengxin666.kit`), 打开 插件页面 → 组件库, 每个件都用假数据在你的设备与主题下真画一遍 (#219)。",
    "",
    "## 先记住三条",
    "",
    "1. 插件不写客户端代码, 也不手搓控件: 服务端插件用 `@hx-aioa/server/sdk` 的 `ui` 或 `recipes` 拼组件树, 两端用 AIOA Kit 的同名件画, 观感与主应用一致。",
    "2. 要新位置或新页面, 在清单 `contributes.mounts` 挂到插槽; 标题, 图标, 背景, 品牌徽章都由宿主外框画, 插件只给内容。",
    "3. 每个界面的单测调用 `@hx-aioa/server/testing` 的 `expectView(view, { slot })`; 手搓写法 (带色文字当提示, 拼字符串冒充字段, 连续文字当列表) 会让单测失败。",
    "",
    "## 组件目录",
    "",
    `每个件在两端的效果截图见 [plugin-ui/shots.md](${SHOTS_URL}); 在应用里看, 装插件市场的 **组件库**。`,
    "",
    "| Kit 件 | 节点 | 什么时候用 | 不要这样用 |",
    "| --- | --- | --- | --- |",
    ...kit,
    "",
    "## 服务端插件里怎么写",
    "",
    "```ts",
    SDK,
    "```",
    "",
    "## 列表行的字段",
    "",
    "| 字段 | 说明 |",
    "| --- | --- |",
    ...ROW_FIELDS.map(([k, v]) => `| \`${k}\` | ${v} |`),
    "",
    "## 取值",
    "",
    `- 语义色 tone: ${VIEW_TONES.map((t) => `\`${t}\``).join(" ")} (没有别的颜色, 强调用 primary)。插件不能指定颜色, 只能给 tone; 每个 tone 落到哪个语义令牌见 \`docs/api/theme.md\` 的 tone 表, 两端同表。`,
    `- 时刻 fmt: ${VIEW_TIME_FMTS.map((t) => `\`${t}\``).join(" ")} (ago 多久前, in 多久后, 两端每秒走)。`,
    `- 表单字段 type: ${VIEW_FIELD_TYPES.map((t) => `\`${t}\``).join(" ")}。`,
    `- 清单 \`clients\` 写 \`["android", "web"]\`, \`engines\` 写 \`{ "aioa": "^2", "android": ">=N", "web": ">=M" }\`, N 与 M 不低于用到的插槽在能力表 (\`CLIENT_CAPS.<端>.slots\`) 登记的构建号; 目前已发布的最大构建号是 安卓 ${CLIENT_CAPS.android.known}, Web ${CLIENT_CAPS.web.known}。`,
    "",
    "## 重点数字 kpi (铃铛数据道)",
    "",
    `- 铃铛的 数据 道给每个数据来源一行小看板, 没有告警也显示。界面可以在 \`ui.view(nodes, { kpi })\` 写至多 ${MAX_VIEW_KPI} 格重点数字 \`[{ label, value | time, tone?, delta?, spark? }]\` (如 \`{ label: "最低价", value: "¥1999", delta: ui.badge("↓ ¥100", "success") }\`); 不写时客户端取第一组 stats, 再补前几行带 value 的列表行。`,
    "- 界面里 tone 为 warning / danger 的 banner 会作为这个来源的告警显示在小看板上 (采集登录失效, 出错); 不需要另写上报接口。",
    "",
    "## 点了只换一块 (patch)",
    "",
    "- 给会变的节点定 key (节点帮手的 `{ key }` 选项, 整个界面里唯一), 动作回 `{ patch: [ui.patch(key, 新节点 或 null)], toast }`: 两端按 key 原地换上 (null 删除), 不整页重画, 滚动, 折叠, 页签都留着; 端上找不到 key 就退回重取整页。",
    "- 宿主只把 patch 交给动作请求带 `?patch=1` 的客户端 (Web, 安卓 #2283 之后的构建); 旧端由宿主重画整份界面再回, 插件不用分端。",
    "- 海报 `menu` (至多 8 项): 安卓长按, Web 右键或卡角 ⋯ 打开, 执行时 args 加上 `poster: <海报 id>`; 动作 `pending` (至多 20 字): 点下到回包前按钮上显示的文案。",
    "",
    "## 富节点, 乐观补丁与旧端降级 (#2351)",
    "",
    "- `posters` 的 `layout`: `wall` 海报墙 (默认), `rail` 一行横滑 (继续观看), `rows` 左封面右文字的横卡; 海报 `aux` 是次按钮 (如 选集), rows 里与主色 `quick` 并排。`ui.posters(items, empty, { layout: \"rows\" })`。",
    "- `hero` 条目头: `ui.hero(title, { cover, backdrop?, sub, facts, badges, rating, actions })`, 只放界面最前 (lint `hero-top`); `rating` 只读评分: `ui.rating(7.7, { count: 1796, rank: 617, mine: 8, action })`, score 不超过 max (默认 10)。",
    "- `sheet` 底部弹层: `ui.sheet(\"选集\", [ui.grid(cells)], { icon, title })`, 页上一个按钮, 点开安卓底部弹出, Web 居中弹窗; 弹层里不能再有 sheet 或 `form.sheet`。",
    "- `chips` 项可为 `{ text, count?, action?, on? }`: 带数可点的筛选标签 (\"悬疑 518\"); 行可带 `cover` 与 `stars`; `actions` 写 `block: true` 时按钮占满一行。",
    `- 动作 \`optimistic\`: 1 到 ${MAX_VIEW_OPTIMISTIC} 个补丁 \`[ui.patch(key, 换上去的节点 或 null)]\`, key 必须是本界面里的节点; 两端点下先套补丁再发请求, 回包 (新界面或 patch) 覆盖, 失败退回原样并 toast (切点 \`ui.pview.optimistic\`)。有它就不写 \`pending\` (lint \`optimistic-pending\`)。`,
    "- 界面 `cache: false`: 宿主不在本机存这份界面 (含敏感数据的页); 默认两端按 (账号, 插件, 界面, 插槽 ctx) 存上一份, 进页先画缓存, 再带 ETag 校对 (没变 304), 没缓存时画骨架 (KitLoading), 安卓下拉 / Web 页头刷新键重取 (切点 `ui.pview.cache`)。骨架与刷新是宿主行为, 不需要插件写字段。",
    `- 旧端降级 (写死, 插件不用管): 客户端在界面, 动作与插槽请求上带 \`?${QUERY_VIEW_FEATS}=\` 列出画得了的能力 (${VIEW_FEATS.map((f) => `\`${f}\``).join(" ")}); 没列的由宿主降级再下发: hero 退成单张海报加小事实与按钮的 section, rating 退成 kv (有 action 时加一排按钮), sheet 退成收起的 section, rail / rows 退成海报墙, aux 并进海报菜单, 带数标签退成 "悬疑 518" 文字, 行 stars 退成一格小事实, cover / block / optimistic 去掉; key 保留。\`expectView\` 同时核对降级后的界面合法 (hero 降级多一层 section, 别放太深)。`,
    "- 样例 `protocol/fixtures/plugin-view/media.json`: `view` 是插件给的, `legacy` 是旧端拿到的。",
    `- 1.13 (\`VIEW_SCHEMA\`, 大版本仍是 1, 形状见 \`plugin-view-v113.ts\`): 新节点 ${VIEW_V113_TYPES.map((t) => `\`${t}\``).join(" ")}; section 加 \`icon badge count actions (≤3) menu\`, 行加 \`lead ({icon} / {avatar: {uid?, name}} / {dot}) meta kbd\`, 页签加 \`icon count\`, empty 加 \`title icon action\`, kv 加 \`layout\` 与格子 \`copy\`, 动作加 \`ask\` (确认框对象形, 与 confirm 二选一) 与 \`pop\` (只读弹出内容), 回包加 \`tone undo\`。旧端降级: metric 退成 stats 一格, meter 退成 progress, status 退成 text, badges / avatars 退成 chips, segmented 退成自动提交的下拉表单 (同一个字段名), kbd / code / md 退成 text, copy 退成 kv (mask 打码), timeline 退成 rail, steps 退成 list, chart 退成 table, toolbar / columns 退成 section; section 头部动作挪到段尾一排按钮, ask 退成问句 confirm, lead / pop / layout 去掉。样例 \`protocol/fixtures/plugin-view/v113.json\` (坏样例 \`v113-bad.json\`)。`,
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
    "- `render(svc, uid, ctx, at)` 的 `at` 是 `{ slot, ctx }`: 经插槽打开时给, `ctx` 只有插槽登记过的键 (如 `app.page` 的 `path`); 它来自客户端, 只当本账号数据里的键用, 不当授权依据。",
    "- 批量接口 `GET /api/v1/plugin-slot/{slot}` (可带 `plugin=` `only=`) 每项限时, 慢或出错只坏那一项; 界面诊断在插件详情页 (主账号可见)。",
    "- 插槽要客户端支持: 能力表 `CLIENT_CAPS.<端>.slots` 登记了的构建号起才显示, 清单 `engines.<端>` 写不低于它。",
    "- 插件的数据与界面不进底栏, 侧栏固定项; 总览卡片只在用户添加后出现; 挂载写 `pin: true` 的 overview.card 在安卓总览默认勾上 (用户可取消, 给原来端上一直显示的卡片用), Web 总览照旧由用户添加。",
    "- 挂载写 `entry: false` 的 app.page 只作别处的子页 (跳转目标, 如总览与群里的待办看板, GitHub 页里的选择仓库): Web 侧栏插件栏与安卓 我的 → 插件 → 插件页面 不列入口, 站内地址照常打开; 插件自己已有空间或别处入口时用它, 免得插件栏出现重复或看不懂的入口 (#1738)。",
    "",
    "## 跳转目标 open",
    "",
    "通知与推送点开去哪, 两端同一形状 (协议 `protocol/src/v1/nav.ts`, 从 `@hx-aioa/server/sdk` 也能引 `NavTarget` / `navHref`), 类型如下。",
    "",
    "```ts",
    'type NavTarget = { to: "chat"; channel: string; seq?: number } | { to: "plugin"; plugin: string; path?: string[] } | { to: "agent-gui"; host: string; session: string } | { to: "url"; url: string };',
    "```",
    "",
    "- 发: 服务端插件用 `ctx.notify(uid, { text, title?, open?, route?, key?, live?, actions?, at? })` 往这个账号的本插件通知群发一条 (主人是插件群, 子号是自己的 `self:` 群), 推送走宿主。",
    '- 例: `await ctx.notify(uid, { text: "回复好了", open: { to: "plugin", plugin: ctx.id, path: [gatewayId, accountId] } })`。',
    "- 插件挂了多个 `app.page` 时, `path` 第一段写挂载 id 就直达那一页, 余下的段交给那一页。",
    "- 宿主校验: `plugin` 目标只能是插件自己 (`ctx.id`), 否则抛错; `path` 至多 8 段, 每段至多 256 字; `url` 只收 https。",
    "- 落地: 消息写 `data.open` 与 `data.url = navHref(open)` (旧客户端只认 url); Web Push payload 带 `open` 与 `url`; 小米推送 `payload` 是 JSON `{text, open, url}`; WxPusher 只有文字。",
    "- Web 地址: chat `/#/c/<群>[/<seq>]`, plugin `/#/plugins/<插件 id>/<段...>` (各段 encodeURIComponent), agent-gui `/#/agent/gui/<主机>/<会话>`, url 原样; `parseNavHref` 反解。",
    "- 收: 客户端按插件 id 先找它挂在 `app.page` 的页面 (余下的段同时当插槽 `ctx.path`), 再找它的组件空间 `widgets:<插件 id>`; 余下的段交给插件界面 (Web `onNavPath(插件 id, (path) => ...)`, `client/web/src/core/nav.ts`), 用完从地址去掉。`path` 来自客户端, 只当本账号数据里的键用, 不当授权依据。",
    "- 聊天气泡上有 `data.open` 的消息显示 \"打开\" 按钮。",
    "",
    "## 实时通知与通知按钮",
    "",
    "持续变化的状态 (行程进度, 下载, 倒计时) 用一条原地更新的系统通知 (#223, 协议 `protocol/src/v1/live.ts`), 类型如下。",
    "",
    "```ts",
    'await ctx.notify(uid, { title: "车上 · 还有 3 站", text: "...", key: `trip:${id}`, live: { ongoing: true, progress: { value: 2, max: 5 }, until: eta, silent: true }, actions: [{ call: "stop", label: "结束行程", view: "main", style: "danger" }] });',
    "```",
    "",
    "- `key`: 同一个 key 的消息覆盖上一条 (群里只留最新), 安卓同一条通知原地更新; `live` 必须和 `key` 一起给。",
    "- `live.ongoing`: 进行中安卓常驻 (划不掉); 结束时同一个 key 再发一条 `ongoing: false`, 否则通知一直挂着。`progress` 画进度条, `until` (毫秒时刻) 在状态栏倒数。",
    "- `live.silent`: 这次更新不响不弹, 也不走离线推送 (只经长连); 只有阶段变化这类值得提醒的才不加。",
    "- `actions`: 至多 3 个按钮, 点了安卓直接 `POST /api/v1/plugin-view/<插件>/<view>` 调 `call` (带 `args`), 等同在插件页点按钮, 不打开 App; 宿主校验 `view` 是本插件部署里有的界面, `call` 与 `args` 按界面动作的规则。",
    "- 按钮也画在聊天气泡上 (安卓与 Web), 结果显示插件动作回的 `toast`; 不带 `live` 的普通提醒有按钮时, 安卓单独弹一条带按钮的通知。",
    "- `actions[].input`: 先在通知里输入一句 (安卓 RemoteInput, 值是输入框提示), 以 `form.text` 随动作提交 (插件 `act` 的 `args.text`); 这种按钮只在系统通知里有。",
    "- `at` (毫秒时刻, 30 天内): 定时本机提醒, 手机收到就排本机闹钟, 到点才弹, 断网也弹; 发出时不响, 只走长连。改期用同一个 `key` 再发。",
    "- `ctx.unnotify(uid, key)`: 撤掉那条 (换成删除), 各端删掉消息, 撤掉系统通知与还没到点的本机提醒。",
    "- 安卓每个插件一个通知渠道 (插件 组下, 名字是插件名), 用户可在系统设置里按插件静音或改提醒方式。",
    "- 桌面快捷方式: 清单 `commands` 里写了 `run` 的命令加 `\"shortcut\": true`, 安卓长按 App 图标就有这一项, 点了直接执行。",
    "- 外部写入 `/events` 不能带 `live`, `remind` 与按钮的 `act` (会被丢掉); 旧客户端只当普通消息显示。",
    "",
    "## 手搓检查 (lint) 的规则",
    "",
    "`expectView` 把下面的告警当错误; 确有理由时按规则 id 豁免: `expectView(view, { allow: [{ rule: \"wide-kv\", why: \"...\" }] })`, 理由在审查时看。",
    "",
    "| 规则 | 说明 |",
    "| --- | --- |",
    ...Object.entries(LINT_RULES).map(([k, v]) => `| \`${k}\` | ${v} |`),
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

/** 截图页: 每个件一行, Web 与安卓并排。 */
function shots(): string {
  return [
    "# 插件界面: 两端效果截图",
    "",
    "> 本文件由 `pnpm run gen:ui-docs` 生成, 图由 `pnpm run kit:shots` 截 (数据是 `gallery.json`, 即组件库插件的样例, 固定时刻), 不要手改。",
    "> 亮色主题, 手机宽度 400; 用法与写法见 [plugin-ui.md](../plugin-ui.md)。",
    "> 两端排版本来就不全一样 (如表单字段的排法), 以截图为准; 安卓截图在电脑上画, 不联网, `KitMedia` 那张只显示图片的占位与 alt。",
    "",
    "| Kit 件 | 节点 | Web | 安卓 |",
    "| --- | --- | --- | --- |",
    ...SHOT_KITS.map((k) => `| \`${k.name}\` | ${k.nodes.map((t) => `\`${t}\``).join(" ")} | ![${k.name} Web](web/${k.name}.png) | ![${k.name} 安卓](android/${k.name}.png) |`),
    "",
  ].join("\n");
}

/** 截图齐不齐, 是不是按当前样例截的; 返回问题列表。 */
function shotProblems(): string[] {
  const miss = SHOT_KITS.flatMap((k) => ["web", "android"].filter((e) => !existsSync(`${SHOTS_DIR}/${e}/${k.name}.png`)).map((e) => `${e}/${k.name}.png`));
  const errs = miss.length ? [`缺截图: ${miss.join(", ")}`] : [];
  const sum = existsSync(GALLERY) ? createHash("sha256").update(readFileSync(GALLERY)).digest("hex") : "";
  const stamp = existsSync(SHOTS_STAMP) ? readFileSync(SHOTS_STAMP, "utf8").trim() : "";
  if (!sum) errs.push(`没有 ${GALLERY}, 运行 pnpm run gen:kit-gallery`);
  else if (stamp !== sum) errs.push("组件库样例改过但截图没重截, 运行 pnpm run kit:shots");
  return errs;
}

const out = render();
const check = process.argv.includes("--check");
let stale = false;
const shotsMd = shots();
if ((existsSync(SHOTS_MD) ? readFileSync(SHOTS_MD, "utf8") : "") !== shotsMd) {
  if (check) {
    stale = true;
    console.error(`${SHOTS_MD} 不是最新, 运行 pnpm run gen:ui-docs`);
  } else writeFileSync(SHOTS_MD, shotsMd);
}
if (check) {
  for (const e of shotProblems()) console.error(e);
  stale ||= shotProblems().length > 0;
}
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
    console.error(`${f} 不是最新, 运行 pnpm run gen:ui-docs`);
  } else writeFileSync(f, out);
}
if (stale) process.exit(1);
