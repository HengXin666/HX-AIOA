# 插件界面: 组件目录, 插槽与写法

> 本文件由 `npm run gen:ui-docs` 从 `protocol/src/v1/ui-kit.ts` 与 `ui-slots.ts` 生成, 不要手改。设计见 `docs/design/ui-kit.md` (#214)。

## 先记住三条

1. 插件不写客户端代码, 也不手搓控件: 服务端插件用 `@hx-aioa/server/sdk` 的 `ui` 或 `recipes` 拼组件树, 两端用 AIOA Kit 的同名件画, 观感与主应用一致。
2. 要新位置或新页面, 在清单 `contributes.mounts` 挂到插槽; 标题, 图标, 背景, 品牌徽章都由宿主外框画, 插件只给内容。
3. 每个界面的单测调用 `@hx-aioa/server/testing` 的 `expectView(view, { slot })`; 手搓写法 (带色文字当提示, 拼字符串冒充字段, 连续文字当列表) 会让单测失败。

## 组件目录

| Kit 件 | 节点 | 什么时候用 | 不要这样用 |
| --- | --- | --- | --- |
| `KitPage` | 宿主外框 | 整页: 页头 (标题, 说明, 右上动作) 下面放内容; app.page 插槽的外框 | 页面里自己写大标题和背景 |
| `KitBackdrop` | 宿主外框 | 特色背景: 单色点阵, 只在页头, 边缘淡出 | 卡片, 列表, 弹层里用; 换成彩色或发光 |
| `KitBrandMark` | 宿主外框 | 品牌徽章 (HX 单色字标), 页头与空页 | 插件界面里画自己的 logo 冒充 |
| `KitBlock` | `section` | 一块区域卡片: 标题, 图标, 计数, 右上动作 | div 加边框拼卡片; 卡片套卡片 |
| `KitFold` | `section` | 次要信息折叠段: 一行标题加摘要, 点开看全部 (账号, 额度, 进度) | 次要信息常驻展开 |
| `KitTabs` | `tabs` | 页内标签页 (页内导航) | 用一排按钮或文字假装导航 |
| `KitStats` | `stats` | 一排数字格: 数字在上说明在下, 语义色只点在圆点上 | 一个界面放多排; 给数字上大色块 |
| `KitFacts` | `kv` | 横排的小事实 (标签 值), 行内次要数据 | 拼成一句 note 字符串 |
| `KitRowGroup` | `list` | 列表行的容器 (分隔与圆角) | 自己画分隔线 |
| `KitRow` | `list` | 列表行: 名称, 次行, 右侧当前值与变化, 标签; 走势, 链接, 开关, 操作都在点开后 | 行里常驻按钮与长说明 |
| `KitTree` | `tree` | 分组树: 组头也是一行, 汇总放次行 | 用 section 嵌 section 假装树 |
| `KitNotice` | `banner` | 提示条: 出错, 需要登录, 额度用完 | 红色 text 当提示 |
| `KitQuiet` | `empty` | 卡片内空态: 一句话加图标 | 灰色 text 当空态 |
| `KitSteps` | `progress` | 第 i / n 项的进度 | 文字写百分比 |
| `KitActions` | `actions` | 一排按钮, 主次与危险由 tone 定, 危险操作带确认 | 每行都放一排按钮 |
| `KitForm` | `form` | 表单: 字段包在 Field 里, 底部动作 | 自己拼输入框与提交键 |
| `KitText` | `text` | 一段说明文字, 三档字号 | 当标题, 提示, 列表或空态用 |
| `KitTable` | `table` | 真正的二维数据 (列不超过 6) | 单列或两列的表 (用 KitRow / KitFacts) |
| `KitMedia` | `image` | 一张图 (https) | 图片里放文字代替界面 |
| `KitLink` | `link` | 一个外部链接 | 一串链接 (放进行的点开详情) |

## 写法示例

- `section`: `ui.section("账号", [ui.kv([ui.cell("在用", "a1")])], { fold: true, summary: "a1 在用" })`。
- `tabs`: `ui.tabs([ui.tab("all", "全部", [ui.list(rows)]), ui.tab("hit", "到价", [ui.list(hits)], "3")])`。
- `stats`: `ui.stats([ui.cell("监控", "12 项"), ui.cell("降价", "3 项", "success")])`。
- `kv`: `ui.kv([ui.cell("间隔", "每 3 小时"), { label: "更新", time: ui.time(at, "ago") }])`。
- `list`: `ui.list([{ id, title, subtitle, value: "¥1999", delta: ui.badge("↓ ¥100", "success"), facts: [ui.cell("史低", "¥1899")], detail: [...] }], "还没有项目")`。
- `tree`: `ui.tree([{ id: "g:显卡", title: "显卡", summary: [ui.cell("最低", "¥1999")], rows }], "还没有项目")`。
- `banner`: `ui.banner("danger", "登录失效, 重新登录后继续", { title: "账号", action: ui.action("login", "去登录") })`。
- `empty`: `ui.empty("今天没有降价")`。
- `progress`: `ui.progress(3, 12, { label: "正在查 5090", live: true })`。
- `actions`: `ui.actions([ui.action("add", "添加", { tone: "primary", icon: "plus" })])`。
- `form`: `ui.form("login", [{ name: "phone", label: "手机号", type: "phone" }], [ui.action("send", "发验证码")])`。
- `text`: `ui.text("每项至少间隔 3 小时查一次", { tone: "muted", size: "s" })`。
- `table`: `ui.table(["商城", "价格", "店铺"], rows)`。
- `image`: `ui.image("https://...", "说明")`。
- `link`: `ui.link("商品页", "https://...")`。

整页先用模板: `recipes.listPage` (列表页), `recipes.board` (分组看板), `recipes.status` (插件详情状态段), `recipes.glance` (总览卡片)。

## 插槽

| 插槽 | 位置 | 外框 | 默认显示 | 每插件上限 | 收哪些节点 | 其它 |
| --- | --- | --- | --- | --- | --- | --- |
| `space.panel` | 插件空间面板 | block | 是 | 64 | 全部 | - |
| `app.page` | 独立页面 | page | 是 | 3 | 全部 | ctx: path |
| `overview.card` | 总览卡片 | block | 用户添加后 | 2 | stats list banner empty kv progress | 至多 5 行, 刷新不快于 60 秒 |
| `plugin.detail` | 插件详情状态段 | fold | 是 | 1 | 全部 | - |
| `host.detail` | 主机详情 | block | 是 | 1 | stats list banner empty kv progress | 至多 5 行, ctx: host |

清单写法如下。

```json
"contributes": {
  "views": [{ "id": "<插件>.board", "title": "看板" }],
  "mounts": [{ "id": "<插件>.page", "slot": "app.page", "view": "<插件>.board", "title": "看板", "icon": "tag" }]
}
```

- `render(svc, uid, ctx, at)` 的 `at` 是 `{ slot, ctx }`: 经插槽打开时给, `ctx` 只有插槽登记过的键 (如 `app.page` 的 `path`)。
- 插槽要客户端支持: 能力表 `CLIENT_CAPS.<端>.slots` 登记了的构建号起才显示, 清单 `engines.<端>` 写不低于它。
- 插件的数据与界面不进底栏, 侧栏固定项; 总览卡片只在用户添加后出现。

## 图标

清单, 挂载与动作的 `icon` 只用下面这些 Lucide 名, 两端都内置。

```text
activity alarm-clock archive bell bot calendar-days check circle-check clock code-xml cpu download external-link eye file-text flame folder gauge git-branch git-pull-request github globe hard-drive image inbox key-round layers layout-dashboard lightbulb link list-checks mail megaphone message-square monitor palette pencil plug plus puzzle refresh-cw search send server settings shield-check sliders-horizontal sparkles square-kanban star tag terminal trash-2 user users
```
