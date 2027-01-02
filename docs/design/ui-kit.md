# 统一组件, 品牌主题与插件界面插槽 (AIOA Kit)

> 专项 issue: #214。关联 #211 (插件界面未与主应用对齐), #209 (plugin-view), #156 (按端兼容), #121 (安卓 UI 统一), #9 (组件库与外观)。

## 1. 要解决的问题

1. 主应用自己在造轮子: Web 有 54 个文件手写 `<button>` / `<input>`, 总览的 `Section` `Feat` `Quiet` 放在 `ui/overview/parts.tsx`, 别的页面各自再拼一遍; 安卓 `kit/` 与 Web 的同类件名字不同, 观感对不齐。
2. 插件界面 (plugin-view, #209) 的渲染器自己拼组合 (`pview/nodes.tsx` 里的 `Kv` `Stats` `Section`), 不是主应用那套件, 所以 #211 说 "看得出是另一套 UI"。
3. 插件作者 (尤其私有仓库, Agent 写的插件) 看不到 "有哪些控件, 什么场景用哪个", 只能拿 `text` + `note` 拼字符串, 或者干脆在主仓手写专属界面 (`cloud_agent`, hxoa 分组)。
4. 插件只能落在 "插件空间" 一个位置; 想加一个独立页面, 总览上一张卡, 插件详情里一段, 只能改主仓。

## 2. 目标与不做的事

- 一套品牌组件 (AIOA Kit), 主应用页面与插件界面用的是同一批件, 两端同名同义。
- 插件界面是插槽式的: 宿主定义位置 (插槽) 和外框, 插件只声明 "在插槽 X 挂我的界面 Y", 内容由插件服务端给组件树。非侵入: 新增挂载不改主仓。
- 插件作者与 Agent 有一份可机读的组件目录 (什么时候用, 不要怎么用, 例子), SDK, 文档, skill, 测试工具都从这份目录来; 写错或 "手搓" 在单测里就报出来。
- 品牌: 令牌之上加 品牌徽章 (BrandMark) 与 特色背景 (Backdrop), 只在宿主外框里出现, 插件不能自己画。
- 不做: 客户端加载插件 JS / HTML (#99, #209 已定, 安全与免费额度); 手机宽度 Web 布局 (AGENTS.md 第 7 节); 发光, 渐变色块, 多色装饰 (主人 2026-11-29 定)。

## 3. 分层

```
L0 令牌      design/theme.json + HX-UI 主题 (颜色, 字号, 圆角, 间距)            唯一来源, pnpm run gen:theme 生成 Kotlin / CSS / TS
L1 Kit 组件  Web client/web/src/ui/kit/   安卓 client/android/ui/.../kit/     同名同义, 目录 protocol/src/v1/ui-kit.ts
L2 外框      宿主给的 Page / Block / Row 外框, 带 BrandMark 与 Backdrop          插件碰不到
L3 插件界面  plugin-view 节点 -> L1 组件 (一一对应, 渲染器只做映射)               插件服务端给组件树
L4 插槽      ui-slots.ts 登记的位置; 清单 contributes.mounts 把界面挂上去         切面式注册
```

### 3.1 Kit 目录 (`protocol/src/v1/ui-kit.ts`, 唯一真源)

每一项: `id`, 用途, 什么时候用, 不要这样用, Web 导出名, 安卓 Composable 名, 对应的 plugin-view 节点。生成三份东西:

- `docs/api/plugin-ui.md` (插件作者读) 与 skill `hx-aioa-plugin/steps/3-implement/impl/ui.md` (Agent 读), `pnpm run gen:ui-docs`, CI 核对是否最新。
- `tools/check-kit.ts`: 核对两端 kit 都导出了目录里的每一项, 少一边 CI 报错 (两端对齐的硬约束)。
- SDK `@hx-aioa/server/sdk` 的 `ui.*` 每个函数的 JSDoc 写 "何时用", IDE 与 Agent 补全时直接看到。

第一批 (主应用与插件共用):

| Kit 件 | 用途 | plugin-view 节点 |
| --- | --- | --- |
| `Page` | 整页: 页头 (标题, 说明, 右上动作) + 特色背景 + 内容栅格 | 插槽 `app.page` 的外框 |
| `Block` | 一块区域卡片 (标题, 图标, 计数, 右上动作), 原 overview `Section` | `section` (非折叠, 顶层) / 插槽 `overview.card` 外框 |
| `Fold` | 次要信息折叠段: 一行标题 + 摘要, 点开看全部 | `section` + `fold` |
| `Stat` / `StatRow` | 数字在上说明在下 (原 `Feat`); 一排 | `stats` |
| `Facts` | 横排小事实 (原 `Fact`, kv) | `kv`, 行的 `facts` |
| `Row` / `RowGroup` | 列表行: 名称, 次行, 右侧值与变化, 标签, 点开详情 | `list` 的行 |
| `TreeRows` | 分组树 (组头也是 `Row`) | `tree` |
| `Notice` | 提示条 (Alert) | `banner` |
| `Quiet` | 卡片内空态 | `empty` |
| `Steps` | 第 i / n 项进度 | `progress` |
| `ActionBar` | 一排按钮 (主次与危险由 tone 定) | `actions` |
| `FormFields` | 表单 (Field 包 HX-UI 控件) | `form` |
| `BrandMark` | 品牌徽章 (HX 单色字标) | 只在外框 |
| `Backdrop` | 特色背景: 单色点阵, 只用前景色低透明度, 边缘淡出, 无发光无渐变色 | 只在外框 |

现状: 目录 `protocol/src/v1/ui-kit.ts` 的 `UI_KIT` 里件名带 `Kit` 前缀 (`KitPage` `KitBlock` `KitFold` `KitStats` `KitFacts` `KitRow` / `KitRowGroup` `KitTree` `KitNotice` `KitQuiet` `KitSteps` `KitActions` `KitForm` `KitBrandMark` `KitBackdrop` 等), 以目录为准。

页面代码与插件渲染器都只从 `ui/kit` (Web) / `kit` (安卓) 引这些件; `overview/parts.tsx` 改成转出 kit, 旧名字留一个版本。

## 4. 插槽 (`protocol/src/v1/ui-slots.ts`)

| 插槽 | 位置 | 外框 | 默认显示 |
| --- | --- | --- | --- |
| `space.panel` | 插件空间里的面板 (已有, `widgets` 的 `plugin_view`) | Block | 是 |
| `app.page` | 独立页面: Web 侧栏 "插件" 树下一项, 路由 `#/plugins/_page/<挂载>`; 安卓 我的 → 插件 的 "插件页面" 子页 | Page (页头 + Backdrop) | 是 |
| `overview.card` | 总览上一张卡 | Block | 否, 用户在总览 "添加卡片" 选了才显示 (守 "插件不进总览" 的默认) |
| `plugin.detail` | 插件详情页设置下方一段 (账号, 额度, 授权) | Fold | 是 |
| `res.nav` | 资源下一项: Web 侧栏 资源 子项与资源页分栏, 安卓资源站的段 (#1359) | Page | 是 |
| `space.page` | 插件自己空间 `widgets:<插件 id>` 的整页, 有它就不画面板网格 (#1359) | Page | 是 |
| `space.action` | 插件自己空间页头一个按钮, 点了开弹窗 (#1359) | Dialog (页头按钮 + KitOverlay) | 是 |
| `chat.message` | 消息下方 (附加位置, 旧端不画只少一块, #1311), `ctx.path` 写 `chat/<群>` | Block | 是 |

清单:

```json
"contributes": {
  "views":  [{ "id": "hengxin666.mmb.board", "title": "比价看板" }],
  "mounts": [
    { "id": "hengxin666.mmb.page", "slot": "app.page", "view": "hengxin666.mmb.board", "title": "比价", "icon": "tag" },
    { "id": "hengxin666.mmb.glance", "slot": "overview.card", "view": "hengxin666.mmb.glance", "title": "降价" }
  ]
}
```

- 宿主原生页 (#1359): 挂载写 `host` 代替 `view` (二选一), 值是 `protocol/src/v1/host-pages.ts` 的 `HOST_PAGES` 里登记在这个插槽的 id (资源子项, 云 Agent 整页, 三个统计弹窗); 路由段与只给主人由登记表定, 两端按 id 查本端组件表, 漏登记编译报错。插件停用, 入口就没有; `res.cf` 这类 `core` 条目只由宿主自己放。
- 校验 (`plugin-v2.ts` 调 `ui-slots.ts` 的 `mountsError`): 挂 `view` 的 `mounts` 只给 `"server": true` 的插件, 只挂 `host` 的不要; `slot` 必须是登记过的; `view` 必须在本插件 `views` 里, `host` 必须是这个插槽的原生页; `id` 以插件 id 开头; 每个插槽每插件至多 N 个 (`SLOTS` 各项的 `limit`)。
- 宿主: `GET /api/v1/plugin-contrib/mounts?client=&cb=` 给本账号生效且本端支持的挂载; 客户端 `<Slot name>` (Web) / `PluginSlot(name)` (安卓) 取挂载, 套外框, 里面放 `PluginView`。外框标题, 图标, 背景都由宿主画。
- 按端兼容: 能力表加 `slots: { "app.page": N, ... }`, `mounts` 列进 `CLIENT_POINTS`; 只登记已发布的构建号, 没发布前市场 CI 按 "需要更新" 提示。
- 插槽可以声明它接受的节点子集与尺寸 (如 `overview.card` 只收 `stats` `list` (至多 5 行) `banner` `empty`), 宿主下发前校验, 超出就报给作者而不是让各端猜。

## 5. plugin-view 1.1 (只加不改)

- 行加 `facts?: ViewCell[]`: 独立的次要数据 (史低, 目标价, 来源), 两端用 `Facts` 画; 不再拼进 `note` (#211)。
- `lintPluginView(view)`: 只告警不拦, 抓 "手搓" 写法:
  1. 顶层用 `text` 带 danger / warning 当提示 -> 用 `banner`。
  2. `note` 里用分隔符拼了两段以上数字 / 金额 -> 用 `facts`。
  3. 一行超过 3 个操作 -> 放进 `detail` 或 `actions`。
  4. 顶层超过 1 个 `stats`, 或 `kv` 超过 8 格且没折叠 -> 合并或 `fold`。
  5. 连续 3 个以上 `text` 当列表用 -> 用 `list`。
- `@hx-aioa/server/testing` 加 `expectView(view, { slot })`: 跑 `checkPluginView` + 插槽子集 + lint, 有问题单测失败; 私有源插件的 `view.test.ts` 直接用它。

## 6. 插件作者与 Agent 怎么知道

1. skill `hx-aioa-plugin`: 硬规则加一条 "插件界面只用 plugin-view 与插槽, 先读 references/ui.md" (现状: `steps/3-implement/impl/ui.md`); ui.md 由目录生成, 含每个节点的截图位 (Web `?pvmock` 画廊)。
2. SDK JSDoc + `UI_KIT` 导出, 私有仓库 import 即可看到。
3. `templates/plugin-index/AGENTS.md` 与私有源 README 写同一条入口。
4. 预览: `?pvmock&pvsrc=<地址>` 把插件给的 JSON 放进真实外框, 左边是主应用同款件对照; 插件测试里 `expectView` 失败时打印 lint 原因。
5. 主仓规范: 两端 `AGENTS.md` 的白名单改成指向 kit 目录, 页面只用 kit + HX-UI, 新的插件专属界面一律走插槽, 不进主仓。

## 7. 存量迁移

- `pview` 渲染器改用 kit (Web 与安卓), 观感与总览 / 设置一致 (#211 验收)。
- 慢慢买 (私有源): 史低 / 目标价改 `facts`, 账号 / 额度 / 进度改 `fold`, 加 `app.page` 挂载。
- hxoa 分组 (#216, 已迁): 服务端 `server/src/hxoa/view.ts` 拼界面挂 `app.page`, 两端手写页与侧栏 / 资源页入口删除, 能力表 `native` 去掉 hxoa; 新建令牌的连接提示经 `ViewReply.copy` 放进剪贴板。
- `cloud_agent` (#216, 登记的例外): 三栏的流式对话 (账号树, 聊天, 插话与停止, 额度) 与群聊共用聊天视图 `chat-view`, 不是 plugin-view 能表达的看板, 保留为组件类型 `items.cloud_agent`, 能力表 `items` 冻结不再新增; 它的界面只用 Kit 与 HX-UI 白名单, 不再加插件专属的新页面, 新的状态段一律走 `plugin.detail` 插槽。

## 8. 发布顺序

1. 协议 (目录, 插槽, facts, lint) + 服务端 (mounts 校验与贡献接口, 插槽子集校验) + SDK / testing + 文档生成。
2. Web kit + 渲染器迁移 + 插槽宿主 + Backdrop / BrandMark; 安卓同批。
3. 部署与 Release 后, 能力表登记构建号。
4. 插件 (慢慢买) 用 facts 与挂载, 升版本。

## 9. 验收

- 主应用页面与插件界面并排截图看不出两套 UI (Web 暗色 1440, 安卓桌面截图)。
- `tools/check-kit.ts` 两端齐; `pnpm run gen:ui-docs` 无差异; typecheck, test, Web build, 安卓 `:ui:desktopTest` 通过。
- 一个只看 skill 与 SDK 的 Agent, 在空白私有仓库里能写出一个带 `app.page` 挂载的插件且 `expectView` 通过 (盲测)。

## 10. 盲审修订 (第一轮, 2026-12-01)

盲审结论 "有条件通过", 按意见改定如下, 与上文冲突时以本节为准。

- 堵口子: `ui.webview` 不进任何插槽, 市场 CI 对新插件拒绝; 能力表 `native` (手写插件界面) 冻结为现有三项 (`hengxin666.github` `hengxin666.hxoa` 与 `cloud_agent` 组件), `tools/check-kit.ts` 发现新增就报错, 存量在 #214 的后续切片迁到插槽。
- 目录全覆盖: `VIEW_NODE_TYPES` 每一项在 kit 目录里都要有对应件 (`Text` `DataTable` `Media` `LinkRow` 补上), 校验写进协议单测。
- 品牌锁定: BrandMark 与 Backdrop 不是令牌, 插件碰不到; 主题插件 (`core.theme.base`, 需 `core.replace` 高危确认) 是用户自选皮肤, 语义色 `success` `warning` `danger` 锁定不可覆盖, 只能换中性色与强调色。
- 旧扩展点归位: `widgets` + `plugin_view` 就是 `space.panel` 的写法 (保留, 不废弃); `settings` 仍是插件选项的声明式写法, `plugin.detail` 只放选项之外的状态段 (账号, 额度)。
- 额度: 新增批量接口 `GET /api/v1/plugin-slot/{slot}` 一次给这个插槽本账号全部挂载的界面 (带 ETag, 没变回 304); `overview.card` 最小刷新 60 秒; 页面不可见时两端停轮询。
- 图标目录: 插件可用的图标名登记在目录 `UI_ICONS` (Lucide 名), 清单 `icon` 与界面里的 `icon` 只能用它; `check-kit` 核对安卓 `LucideIcons.kt` 都有。
- 提前校验: 插件 `views` 的单测必须用 `expectView` (插槽子集 + lint 告警转错误), `check:plugins` 对带 `views` 的服务端插件检查测试里调用了它; 服务端运行时仍兜底校验。
- 对象级插槽: 挂载可带上下文, 插槽登记 `ctx` 键 (如 `host.detail` 给 `host`), 宿主取界面时把这几个值作为 `ctx` 交给插件的 `render`, 插件只能读到登记过的键。本期登记 `host.detail` (主机详情, ctx `host`) 与 `repo.detail` (GitHub 仓库页, ctx `repo` = owner/name, #1291)。另有不带 ctx 的 `res.detail` (资源页整栏宽一段, 如 GitHub 页; 宿主按插件过滤只画这个资源的插件, 收标签页与折叠段, 列表至多 40 行, #1196 足迹)。
- 页内导航: plugin-view 1.1 加 `tabs` 节点 (标签页, 每页一串节点), `app.page` 可带子路径 `ctx.path`, 不让作者用文字按钮拼导航。
- Backdrop 只在 `app.page` 页头, Block 卡片不用。
- SDK 加 `ui.recipes`: 列表页, 分组看板, 状态段三种整页模板, Agent 照着填数据即可。
- 主仓自约束: `tools/check-kit.ts` (`pnpm run check:kit`) 扫 Web 与安卓, 页面里新出现原生控件 (`<button>` `<input>` `<select>`, 写死颜色) 就报错; 存量记在 `design/ui-debt.json` 只减不增 (棘轮)。
- 运行时反馈: 宿主把最近的界面校验错误与 lint 告警记在内存 (不落库), 插件详情页给管理员看 "界面诊断" 一段。

## 11. 实现盲审修订 (2026-12-01)

实现盲审结论 "有条件通过", 盲测 Agent 第二次写对 (文档缺签名与字段表)。改定如下, 与上文冲突时以本节为准。

- lint 规则带 id (`LINT_RULES`), 告警形如 `[packed-note] 位置: 说明`; `expectView` 的豁免改为 `allow: [{ rule, why }]`, 只认已有规则 id 且必须写理由, 不再按子串匹配。
- lint 覆盖: 树里的行, section 与 tabs 里的带色 text (行详情里的出错说明除外), 一排像切页面的按钮 (`fake-nav`)。行操作上限定为 5 (操作只在点开后出现, 不常驻)。
- 插槽子集的行数按全部列表与树合计。
- `test:private` 与 `check:kit` 识别 `expectView(` 调用 (注释里的不算); 官方源服务端插件写了 views 也要有 `expectView` 单测; 新增或升版本的插件申请 `ui.webview` 时市场 CI 报错。
- 冻结: 能力表 `native` 与 `items` 都只允许现有项; 原生控件棘轮扩到安卓页面 (写死颜色, 字号, 手拼圆角), `--update-debt` 只会变少, 新文件不收。
- 经插槽打开单个界面时, 宿主核对这个界面确实挂在该插槽上; ctx 来自客户端, 只当本账号数据里的键 (插件拿到的 uid 永远是调用者自己的), 不当授权依据。`host.detail` 两端还没有主机详情页, 只定契约, 能力表不登记。
- 批量接口加 `plugin=` `only=` 由服务端过滤, 每项 4 秒超时; ETag 只省回包 (插件数据没有统一版本号), 所以客户端只取要显示的那几项; 入口列表走 `/plugin-contrib/mounts`, 不渲染界面。
- 界面诊断只给主账号。Web 的独立页面路由改为 `#/plugins/_page/<挂载>/<子路径>`, 不与插件空间 id 撞车。
- 文档补上 `defineServerPlugin` 的 `views` 写法与 `render` / `act` 签名, 列表行字段表, tone / 时刻 / 表单字段取值, `clients` 与 `engines` 写法, lint 规则表。
- 两端对齐: 安卓补总览 "插件卡片" 入口 (本机勾选), `app.page` 子路径, 界面诊断, `KitPage` 缺图标时显示徽章。

## 12. 视觉令牌 (#2625)

主人 2027-01-02: "图的大小也不统一吗? 有些图有大有小的" / "那几个框连对齐都没对齐" / "要以最严格, 最现代, 最大厂的标准做"。比例, 列宽, 间距, 字号只在 `client/web/src/ui/kit/layout.ts` 定 (从 `ui/kit` 导出), Kit 件与插件渲染只从这里取, 不在件里手写列宽。

| 令牌 | 值 | 用在 |
| --- | --- | --- |
| `KIT_RATIO` | poster 2:3 (`aspect-[2/3]`), square 1:1 (`aspect-square`), wide 16:9 (`aspect-video`); `kitRatioOf(w, h)` 宽高差过 15% 才算竖 / 横 | 海报封面, 条目头封面, `KitMedia`, 宫格 |
| `KIT_TRACK` / `KIT_W` | 海报列 8rem (`w-32`), 横卡封面 5rem, 条目头封面 7rem, 卡片栅格最小列 20rem, 数字格最小列 6rem (400 宽卡片里一排 3 格), 格子最小边 2.75rem, 详情竖图 / 方图 12rem (`w-48`), 横图最宽 40rem | 见下 |
| `KIT_GAP` (4px 网格) | 海报墙横向 12px (`gap-x-3`), 卡间纵向 20px (卡底 `pb-5`, 行间 gap 为 0), 横滑与横卡 12px, 卡片栅格 12px, 数字格 24 x 12px, 格子与宫格 6px, 段内 8 / 10 / 12 / 16px, 段首图图文之间 20px | 全部栅格与段 |
| `KIT_TYPE` | 标题 `text-sm font-medium`, 次行 `text-xs text-sem-text-muted`, 数字 `tabular-nums`, 数字格 `text-lg font-semibold tabular-nums`, 区块标题 `text-sm`, 分组标题 `text-sm font-semibold`, 段标题 `text-sm font-medium` | 海报, 格子, 区块, 分组, 段 |
| 栅格 | `KIT_POSTER_GRID` `repeat(auto-fill, min(8rem, (100% - 2 * 12px) / 3))` + `justify-content: start`; `KIT_CARD_GRID` / `KIT_STAT_GRID` `repeat(auto-fill, minmax(min(最小列, 100%), 1fr))`; `KIT_CELL_GRID`; `kitCols(n)`; 类 `KIT_COLS` (表单项一列占满, 小资料表标签列); 段首图 `KIT_LEAD` (`@container`, 宽过 36rem 才左右排) | |

规则:

- 海报墙 (`posters` 默认 wall) 固定列宽从左排, 卡片里和分组里同尺寸, 窄到放不下 3 列时按 3 列均分; 每张海报是五行子网格 (`grid-rows-subgrid row-span-5`: 封面, 标题两行, 次行 (含 #标签与提示), 进度, 快捷按钮), 缺的部分不出元素, 同行别人有时轨道照样撑开, 所以同一行的标题, 进度条, 按钮上下对齐; 包在海报外的每一层都要带 `KIT_POSTER_SPAN` (渲染器 `ViewPosters` 那层也带)。整张可点是盖在前四行上的透明按钮 (快捷按钮不能套在按钮里), 焦点环在它上面, 变淡只作用在卡片。rail 每张宽同海报列 (8rem), rows 封面 5rem。
- `KitMedia` 一律固定比例框与同尺寸骨架, 规则见 `docs/design/ui-spec/patterns/image.md` 的 KitMedia; 段首图左图右文。
- `KitStats` 是等宽栅格, 折行后上下成列; `KitAgentCards` 同一行卡片等高 (`items-stretch`, 卡片 `h-full`)。
- `tools/check-kit-layout.ts` (进 `pnpm run check:kit`, 带 `--self-test`) 守: `ui/kit` 与 `ui/pview` 里画 `<img>` 只许在登记的件里且写明 `object-cover` / `object-contain`; `gridTemplateColumns` 与 `minmax(` 只许在 `layout.ts` (`heat.tsx` 的 `gridTemplateRows` 例外); 卡片栅格不许 `items-start`。
- 安卓同名件的比例与列宽对齐是跟进, 本节只动 Web 的 Kit 层与插件渲染映射, 协议形状不变。
