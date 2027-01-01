# HX-KTUI: 安卓端对齐 HX-UI 的 Compose 组件库

> 状态: 调研与规划, 对照表按当前工作区代码核对 (2026-12-02)。基线: HX-UI `main` (锁定发布版 2.3.0, 皮肤 `ink`, 见 `design/hx-ui.lock.json`), 安卓 `client/android/ui` 组件库。本文即 `hx-ui-sync.md` 方案第 3 条所说的组件对照表。关联 `hx-ui-sync.md` (令牌与变体怎么跟随), `android-components.md` (形状 / 控件规范), `motion.md` (动效 token 与减弱动效), `layouts.md` (页面骨架与弹层), `../ui-kit.md` (AIOA Kit 与插槽), `visual-principles.md`。

## 1. 定位

HX-KTUI 是 HX-UI 的 Compose 对应物: 名字, 变体, 尺寸, 语义与 HX-UI 一一对应, 安卓页面与插件渲染都从它取件。它不是另起一套视觉, 而是把三层已有的东西收拢成一个可对照的库:

| 层 | 内容 | 现状 |
| --- | --- | --- |
| L0 令牌 | HX-UI 导出的 `tokens.json` / `components.json` 经 `tools/gen-theme.mjs` 生成 `HxUiTokens.kt` (HxPalette, 圆角, 动效) 与 `HxVariants.kt` (每个组件的变体枚举) | 已落地, CI `--check` 防漂移 (`hx-ui-sync.md`) |
| L1 苹果层 | `Squircle.kt` (连续曲率圆角 `SquircleShape` / `concentric`), `Type.kt` (`AppleType` 字号表 + 动态字距, `Label` 用透明度分层级), `Glass.kt` (Haze 2.x 液态玻璃 `Modifier.glass` / `glassBackdrop`, `GlassWeight`), `Wallpaper.kt` (`WallpaperHost` / `WallpaperFill` / `DialogBackdrop`, 玻璃取样源, 根上挂 `CapsuleHost`), `WindowGlass.kt` (弹层窗口内重画壁纸作玻璃源), `Spec.kt` (`AioaShape` / `AioaSize`), `Motion.kt` (`HxMotion`: 六档弹簧, 淡入与颜色, 错峰, 减弱; 见 `motion.md`) | 已在 kit, 是 HX-KTUI 的地基, 不再重复造 |
| L2 HX-KTUI 基础件 | 与 HX-UI `components/ui` 同名同变体: `HxButton` 已是样板 (`when` 穷尽 `HxButtonVariant`, HX-UI 加变体即编译失败) | 只有 Button 按 `components.json` 实现; 弹层三件 `AlertDialog` / `Sheet` / `Capsule` 与 ghost 按钮 `TextButton` 已进 kit 并替换了 App 里的 M3 件; 其余是 kit 里的近似件 (名字不同) 或 App 私有件 |
| L3 领域件 | `data` (图表, 表格), `agent` (Markdown, 代码, 工具调用, 计划, 轨迹), `blueprint`, 终端 | 图表有 10 余个 Canvas 件; agent / blueprint / 终端基本缺 |
| L4 AIOA Kit | `Kit*` (目录 `protocol/src/v1/ui-kit.ts`, 两端同名), 插件界面只映射到这里 | 已落地, 继续作为插件可见的唯一组合层, 内部改用 HX-KTUI 件 |

约定:

1. 命名: 新基础件用 `Hx` + HX-UI 名 (`HxBadge`, `HxSelect`), 变体参数类型一律用生成的 `Hx*Variant` / `Hx*Size`, 不手写枚举。替换 M3 存量的件沿用 Material 的名字与签名 (`AlertDialog`, `TextButton`), 调用处只换 import; `Sheet`, `Capsule` 是已落地的名字, 本文不再另起 `HxDialog` / `HxSheet` / `HxToast`。领域件沿用 HX-UI 名不加前缀会与 Compose / 页面名冲突时也加 `Hx` (`HxMarkdown`, `HxDiffView`)。现有名 (`SoftTag`, `Field`, `ListGroup` + `HomeRow`) 保留一个版本, 内部转调新件, 白名单表同时登记新旧名。
2. 只用令牌与苹果层: 颜色取 `Aioa.colors`, 字号走 `AppleType` / `Text` 档位, 圆角取 `AioaShape` (Squircle), 浮层底走 Glass; 不出现发光, 渐变色块, 多色装饰 (`../ui-kit.md` 第 2 节)。
3. 每个件文件头一行写它对齐的 HX-UI 件, 便于 grep 生成对照表; 现有两种写法 `// 对齐 HX-UI <名> (<模块>)` (CodeBlock, ConfirmDialog, Tabs) 与 `// HX-UI: <名>` (Alert, Sheet, Capsule 等), 统一前 grep 两种都认。
4. Web 的 Radix 组合式 API (`DialogContent` / `DialogHeader`...) 在 Compose 里收成一个函数加 slot 参数 (如 `AlertDialog(title, text, confirmButton, dismissButton)`), 不逐个导出子件。
5. 移动端不做的: hover, 键盘快捷键提示, 页内滚动条皮肤, 拖拽文件上传; 这类在表里标 "不适用", 平板 / 桌面画廊需要时再说。
6. WebView: `hx-ui-sync.md` "不用 WebView 套壳" 管的是组件层; 没有原生实现且属于内容渲染的少数件 (交互终端, Mermaid, HTML 围栏) 允许经一个 kit 件包住 WebView, 页面不直接持有 WebView。

## 2. 对照表

状态: 有 = kit 里有同义件; 部分 = kit 里有近似件 / 缺变体, 或只在 App 页面私有实现 (需提升进 kit); 缺 = 没有; 不适用 = 移动端不需要或违背视觉规范。优先级: P0 现在就挡着迁移 M3 存量或页面常用; P1 下一批页面要用; P2 有明确场景但不急; P3 展示性 / 桌面向。

路径约定: 无前缀的文件在 kit 包 `ui/src/commonMain/kotlin/com/hengxin/aioa/kit/` (现状: #1107 起通用件已搬到 HX-UI-KT 仓 `hx-ui-kt/src/commonMain/kotlin/com/hengxin/hxui/`, 业务件仍在本仓 kit 包); `app:` 开头的在 `app/src/main/java/com/hengxin/aioa/ui/`。Web 用量是 `client/web/src` 里 `import` 该件的文件数 (2026-12-02 统计), 用来排优先级。

### 2.1 components (基础件, 54)

| HX-UI | 模块 | 安卓对应 | 状态 | 优先级 | 说明 |
| --- | --- | --- | --- | --- | --- |
| Accordion | components | `KitFold` (Kit.kt) | 部分 | P2 | 只有单段折叠, 没有 "多段互斥展开" |
| Alert | components | `KitNotice` (Kit.kt), `app:MessageBanner.kt`, `app:ErrorNote.kt` | 部分 | P0 | 页内提示条, 不是对话框 (kit `Alert.kt` 是 Dialog, 见下); `HxAlertVariant` (default/info/success/warning/destructive) 已生成但无人用; 收成 `HxAlert`, `KitNotice` 转调。Web 12 |
| Avatar | components | `app:chat/Avatar.kt` `LetterAvatar`, `Initial` (HomeSidebar.kt) | 部分 | P0 | 字母头像在 App 私有, 图片头像没有通用件; 提升为 `HxAvatar` (图片 / 字母 / 组) |
| Badge | components | `SoftTag`, `CountChip` (Blocks.kt, HomeShell.kt) | 部分 | P0 | `HxBadgeVariant` 6 档未实现, `SoftTag` 只有语义浅底一种。Web 43 |
| Breadcrumb | components | 无 | 不适用 | P3 | 手机用页头返回, 不做面包屑 |
| Button | components | `HxButton` (HxButton.kt), `TextButton` (TextButton.kt, ghost) | 有 | - | 变体穷尽; `shimmer` 变体按规范不出光效, 按 Default 的实底画; icon 尺寸已在 `HxButtonSize`; `TextButton` 是 Material 同签名的 ghost 件, App 37 个文件已换用 |
| Calendar | components | 无 (App 里暂无页面用日期件; 待办截止在插件表单里写文字, #1310) | 缺 | P1 | 见 3.7 |
| Card | components | `Card` / `CardHeader` (Card.kt), `Panel` (MiniCharts.kt) | 有 | - | Web 14 |
| Chart (ChartContainer) | components | `chartPalette()` / `hxPalette()` (ChartPalette.kt, MiniCharts.kt) | 部分 | P2 | 有配色, 没有统一的图例 / 提示框 / 坐标轴容器; 现在每个图各画各的 |
| Checkbox | components | `CheckBox` (Blocks.kt) | 有 | - | 缺半选态 (树多选要用) |
| ChipGroup | components | `Chip` (Controls.kt) | 部分 | P1 | 单个可选片有; 没有组件级单选 / 多选模型 (`chip-group-model`) |
| Collapsible | components | `KitFold` | 有 | - | |
| Command | components | `app:HomeSearch.kt` `HomeSearchPage` | 部分 | P1 | 搜索面板在 App 私有; 提升为 `HxCommand` (输入 + 分组结果 + 空态)。Web 8 |
| ContextMenu | components | `KitMenu` / `KitMenuBox` (KitMenu.kt) | 部分 | P1 | 长按与行尾 ⋯ 同一个件, 菜单项是数据 (#535, patterns/context-menu.md); 底层仍是 `GlassMenu` |
| ConfirmDialog | components | `KitConfirm` (KitConfirm.kt, #535) | 有 | - | Web 31 |
| CopyField | components | `app:chat/CopyText.kt` `copyText` (只是函数) | 部分 | P1 | 缺 "只读值 + 复制键 + 已复制反馈" 的件。Web 7 |
| DatePicker | components | 无 | 缺 | P1 | 见 3.7 |
| Dialog | components | `AlertDialog` (Alert.kt), `ConfirmDialog`, `DialogBackdrop` (Wallpaper.kt) | 有 | - | 玻璃居中卡, 槽位 icon / title / text / confirm / dismiss 与 M3 同名; App 29 个文件已从 M3 换成它 (M3 `AlertDialog` 存量 0)。Web 23 |
| Drawer | components | `Sheet` (Sheet.kt) | 有 | - | HX-UI Drawer 是底部抽屉, 与 `Sheet` 同一个件; 侧边抽屉只有 `HomeShell` 侧栏一处, 不单独做件 |
| DropdownMenu | components | `DropMenu` + `MenuEntry` (HomeShell.kt) | 部分 | P0 | 有一个首页用的菜单, 缺分组 / 分隔 / 子菜单 / 危险项; App 仍有 5 个文件 (含 `app:LongMenu.kt` 与浏览器两页) 用 M3 `DropdownMenu`。Web 18 |
| Dropzone | components | 无 | 不适用 | - | 移动端走系统文件选择器 |
| Empty | components | `StateBody` (States.kt), `KitQuiet` | 有 | - | `StateBody` 已含空 / 错 / 加载 / 过期 |
| Field | components | `Field` (Field.kt), `KitForm` | 有 | - | 标签在上 + 错误在下, 与 HX-UI Field 同义 |
| HoverCard | components | 无 | 不适用 | - | 无 hover; 需要时用 Popover |
| ImageCropper | components | `kit:KitImageCrop.kt` (`KitImagePicker` 的裁剪页, #535) | 有 | - | 头像 1:1 圆 / 壁纸按屏幕 / 消息图换比例, 旋转, 双击复位 |
| Input | components | `Field` (单行) | 部分 | P0 | `HxInputSize` (sm/default/lg) 未实现, `Field` 固定 48 高; App 19 个文件 33 处 `OutlinedTextField` 待迁 (#230)。Web 43 |
| Item | components | `HomeRow` + `ListGroup` (Blocks.kt), `KitRow` / `KitRowGroup` | 有 | - | 名字不同; 加 `HxItem` 别名即可 |
| Kbd | components | 无 (终端快捷键行是 App 私有 `app:term/TerminalDialog.kt` `Key` 一类) | 不适用 | P3 | 手机无键盘提示; 终端快捷键行另算 |
| Label | components | `Field` 内置标签, `Label` 透明度层级 (Type.kt) | 有 | - | |
| MentionInput | components | `app:chat/Mention.kt`, `app:chat/MentionList.kt`, `ChatComposer.kt` | 部分 | P1 | 群聊 @ 在 App 私有; 见 3.5 |
| Pagination | components | 无 | 不适用 | P3 | 手机用滚动加载 |
| Popover | components | 无 | 缺 | P1 | 锚定浮层 (说明, 小表单); Web 9 |
| Progress | components | `ProgressLine` (Blocks.kt), `ProgressBar` (Progress.kt), `KitSteps` | 有 | - | 两个件同义, 合并为 `HxProgress` |
| RadioGroup | components | 无 (表单 Select 用一排 `Chip` 代替) | 缺 | P0 | 设置页单选目前靠 Chip 或 M3; 做 `HxRadioGroup` (行式 + 卡片式 `RadioGroupCard`) |
| Resizable | components | 无 | 缺 | P3 | 只对平板 / 桌面画廊有意义, 见 3.8 |
| ScrollArea | components | 平台滚动 | 不适用 | - | Compose 原生滚动即可 |
| Select | components | `KitForm` 里 `KitFieldType.Select` -> 一排 `Chip` | 部分 | P0 | 选项多时不可用; 做 `HxSelect` (触发器 + 底部弹层列表, 可搜索)。Web 12 |
| Separator | components | `HomeRow` 内置分隔线 | 部分 | P0 | 缺独立的分隔件, 页面里手画 `Box` 线; 加 `HxSeparator` (S) |
| Sheet | components | `Sheet` (Sheet.kt), `app:chat/ActionSheet.kt` `ActionSheet` | 部分 | P1 | 悬浮玻璃底部弹层, 弹簧进出, 下拉关闭; App 19 个文件已从 M3 `ModalBottomSheet` 换成它 (M3 存量 0)。缺: 标题 / 说明 / 动作行槽位与高度档位 (`layouts.md` L7), `ActionSheet` (6 个文件 14 处) 改成 `Sheet` 的一种用法; 只做底边, 其它边不适用。Web 7 |
| Sidebar | components | `HomeSidebar`, `HomeShell`, `SpaceSwitcher` (HomeSidebar.kt) | 有 | - | `HxSidebarMenuButtonVariant` 未接, 侧栏行按变体对一下即可 |
| Skeleton | components | `KitLoading` (`Skeleton` 已删, `patterns/states.md`) | 有 | - | |
| Slider | components | 无 | 缺 | P1 | `HxTrackSize` 已生成; 音量 / 阈值 / 模型 effort 要用 |
| Sonner (Toaster) | components | `kitToast` + `KitToastHost` (KitFeedback.kt, #549) | 已有 | - | 底部琉璃胶囊, 新的顶替旧的 (不排队); 成功 / 失败语义色, 动作键 "重试" / "撤销"; 规则 `patterns/feedback.md`。Web 7 |
| Spin | components | `Spinner`, `DelayedSpinner` (Spinner.kt) | 有 | - | |
| Switch | components | `FlatSwitch` (Blocks.kt) | 有 | - | |
| Table | components | `KitTable` (KitMore.kt) | 部分 | P2 | 只读小表; 排序 / 横滑固定首列见 DataTable |
| Tabs | components | `Tabs` + `TabItem` (Tabs.kt), `KitTabs`, `SpaceTabs` (HomeShell.kt) | 部分 | P1 | 只有 `default` 轨道式, `HxTabsListVariant.line` 未实现 |
| Textarea | components | `Field` 多行 | 有 | - | |
| ToggleGroup | components | `Tabs` (分段), `Chip` | 部分 | P0 | 缺分段控件 (`HxToggleVariant` / `HxToggleSize` 未接)。Web 15 |
| Toggle | components | `Chip` | 部分 | P2 | 单个按下态按钮 |
| Tooltip | components | 无 | 缺 | P2 | 移动端是长按说明, 与 Popover 共用浮层 |
| Tree | components | `KitTree` (Kit.kt), `Modifier.treeGuides` (TreeGuides.kt) | 部分 | P1 | 有连线与分组树, 缺通用展开 / 选择 / 懒加载模型, 见 3.9 |
| UploadList | components | `app:chat/FileCard.kt`, `app:drive/DriveTransfers.kt` | 部分 | P2 | 传输进度在网盘页私有 |
| VirtualList | components | 平台 `LazyColumn` / `LazyVerticalGrid` | 有 | - | 原生即虚拟列表; 只缺 "贴底跟随" 工具 (见 agent Conversation) |

### 2.2 data (图表与表格, 33)

| HX-UI | 模块 | 安卓对应 | 状态 | 优先级 | 说明 |
| --- | --- | --- | --- | --- | --- |
| AreaTrend | data | `AreaTrend` (AreaTrend.kt, 多系列断点, HX-UI-KT 0.6.0 起在库里; AIOA 的本地副本已删), `AreaChart` (MiniCharts.kt), `LineChart` (Chart.kt) | 有 | - | Web 2 |
| BarCompare | data | `app:report/WeekCharts.kt` `DayBars` / `StackBars` | 部分 | P1 | 柱图在周报页私有, 提升并加分组 / 横向 |
| Donut | data | `Ring` (MiniCharts.kt, 单值), `app:report/WeekCharts.kt` `Donut` | 部分 | P1 | 多段环在 App 私有。Web 3 |
| Sparkline | data | `Sparkline` (Chart.kt) | 有 | - | |
| DataTable | data | `KitTable` | 部分 | P2 | 缺排序, 列宽, 固定首列, 行选择 |
| ComboChart | data | `ComboChart` + `ComboSeries` (ComboChart.kt) | 有 | - | |
| MixChart | data | `MixChart` / `DualMixChart` (GhCharts.kt) | 有 | - | |
| StatTile | data | `StatTile` (Blocks.kt), `StatCard` (Card.kt), `KitStats` | 有 | - | |
| RadarCompare | data | 无 | 缺 | P2 | Canvas 多边形 |
| Gauge | data | `Meter` (分段条, MiniCharts.kt), `Ring`, `RadialBars` (RadialCharts.kt) | 部分 | P1 | 缺半圆表盘 + 分段 `GaugeBand` |
| ScatterBubble | data | 无 | 缺 | P2 | |
| ConversionFunnel | data | 无 | 缺 | P2 | |
| ShareTreemap | data | 无 | 缺 | P2 | squarify 布局 |
| SankeyFlow | data | 无 | 缺 | P2 | 见 3.3 |
| HeatCalendar | data | `Heatmap` (MiniCharts.kt), `KitHeat` (KitHeat.kt; 原 `app:GithubHeat.kt` 已删) | 部分 | P1 | 格子有, 缺日期轴 / 月份标 / 点按提示 |
| Candlestick | data | 无 | 缺 | P2 | 含指标 `sma/ema/macd/boll/kdj/rsi` (纯函数, 照搬) |
| Intraday | data | 无 | 缺 | P3 | 分时 |
| DepthChart | data | 无 | 缺 | P3 | |
| VolumeProfile | data | 无 | 缺 | P3 | |
| ForceGraph | data | 无 | 缺 | P3 | 见 3.3 |
| Waterfall | data | 无 | 缺 | P2 | |
| Bullet | data | `Meter` | 部分 | P2 | 缺目标线与区间 |
| Distribution | data | `app:report/WeekCharts.kt` `Histogram` | 部分 | P2 | |
| Sunburst | data | 无 | 缺 | P3 | |
| Rose | data | 无 | 缺 | P3 | |
| Gantt | data | `app:settings/DebugTimeline.kt` `LinkTimelineVisual` (时间轨) | 部分 | P2 | 只有调试页的事件轨, 见 3.3 |
| ChinaMap | data | 无 | 缺 | P3 | 需打包省界 geojson |
| Bar3D | data (3D) | 无 | 不适用 | P3 | three.js 场景; 移动端成本高收益低 |
| Surface3D | data (3D) | 无 | 不适用 | P3 | 同上 |
| GlobeArcs | data (3D) | 无 | 不适用 | P3 | 同上 |
| Scatter3D | data (3D) | 无 | 不适用 | P3 | 同上 |
| Map3D | data (3D) | 无 | 不适用 | P3 | 同上 |
| 动画 `useChartAnimation` / `useArcTween` | data | `rememberReveal` / `Modifier.enter` / `CountUp` (MiniCharts.kt) | 部分 | P2 | 进场动画各图自写, 收成一个 `rememberChartReveal` |

### 2.3 agent (Agent 对话件, 安卓目前只有云 Agent 聊天在用类似东西)

| HX-UI | 模块 | 安卓对应 | 状态 | 优先级 | 说明 |
| --- | --- | --- | --- | --- | --- |
| Markdown | agent | `app:chat/Markdown.kt` `MarkdownText` (聊天子集) | 部分 | P1 | 只支持聊天常见写法, 无表格 / 任务列表 / 代码分组; 见 3.4。Web 4 |
| CodeBlock | agent | `CodeBlock` (CodeBlock.kt) | 部分 | P1 | 只有 yaml 高亮, 缺多语言与复制 / 折叠 |
| SvgFence | agent | `app:SvgRaster.kt` (只做图标级 SVG) | 部分 | P2 | 见 3.4 |
| HtmlFence | agent | `app:chat/HtmlCard.kt` (WebView) | 部分 | P3 | 安全沙箱优先, 保持 WebView |
| MathFence | agent | 无 | 缺 | P2 | 见 3.4 |
| MermaidFence | agent | 无 | 缺 | P2 | 见 3.4 |
| DiagramFrame | agent | 无 | 缺 | P2 | 图示外框 (缩放, 全屏), 随 Mermaid / SVG 一起做 |
| Reasoning | agent | 无 | 缺 | P2 | 思考过程折叠段, `KitFold` 可作底 |
| ToolCall | agent | `app:cloudagent/CaMessages.kt` `CaBody` (工具过程块) | 部分 | P2 | 云 Agent 按块画 "正文 / 工具过程 / 状态 / 错误", 私有且无状态机 |
| DiffView / DiffStat | agent | 无 | 缺 | P1 | 见 3.10 |
| TerminalOutput | agent | 无 (`app:docker/DockerLogs.kt` 用 WebView) | 缺 | P1 | ANSI 只读输出, 见 3.1 |
| 工具视图 (terminal/read/write/edit/search/webFetch/webSearch/image/todo/question/subagent/generic) | agent | 无 | 缺 | P2 | 依赖 ToolCall + DiffView + TerminalOutput |
| TodoList / TodoCallCard | agent | 无 (AIOA 的待办列表由待办插件经插件界面出, 走 `PluginViewBody`, #1311) | 缺 | P2 | 工具视图里的 todo 另做, 对一下状态名 |
| ApprovalBar | agent | `TaskCard` 选项按钮 (Progress.kt) | 部分 | P2 | |
| PathLink | agent | 无 | 缺 | P3 | |
| AgentParts / ActivityGroup / Notice | agent | `CaBody` | 部分 | P2 | 分组折叠 "活动" 缺 |
| Disclosure / StatusPill | agent | `KitFold`, `SoftTag`, `LiveDot` | 部分 | P2 | |
| Conversation (`useStickToBottom`) | agent | `ChatThread.kt` | 部分 | P2 | 贴底逻辑在聊天线程里, 提升为 `rememberStickToBottom` |
| MessageList / UserMessage / AssistantMessage | agent | `ChatBubble.kt`, `ChatThread.kt` | 部分 | P2 | 聊天气泡是 IM 风格, Agent 消息无专用件 |
| PromptInput | agent | `HomeComposer` (HomeSidebar.kt), `ChatComposer.kt` | 部分 | P2 | Web 2 |
| ComposerModelMenu / Select / Activity / Sheet | agent | 无 | 缺 | P2 | 依赖 HxMenu / `Sheet` |
| AgentModelPicker / EffortControl / EffortSlider / EffortBars | agent | 无 | 缺 | P2 | 依赖 HxSlider |
| AgentContextView / ContextBar | agent | 无 | 缺 | P3 | |
| PlanTree / PlanCard / PlanPanel / PlanProgressBar | agent | `KitSteps`, `TaskCard` | 部分 | P2 | |
| WorkingIndicator / ContextMeter / UsageSummary / TurnDuration | agent | `Spinner`, `LiveDot` | 部分 | P2 | |
| SessionMeter / TurnUsage / MeterRing / ContextLeft / ComposerMeters | agent | `Ring`, `app:cloudagent/CloudAgentParts.kt` `QuotaBar` | 部分 | P3 | |
| EffortTrack / EffortBadge / EffortGlyph | agent | 无 | 缺 | P3 | |
| AgentTrajectory (+ overview / inspector) | agent | 无 | 缺 | P2 | 见 3.11 |
| AgentOrchestraBlock / OrchestraFrame / OrchestraDock | agent | 无 | 缺 | P3 | |
| AgentThread / SubagentConversation / AgentSwitcher | agent | 无 | 缺 | P3 | |
| AgentOrchestra / AgentGraph / AgentSwimlanes / AgentCardWall | agent | 无 | 缺 | P3 | 图与泳道在手机上只做只读 |
| OrchestraSummary / AgentStatusDot / AgentStatusBadge / TailText | agent | `Dot`, `SoftTag` | 部分 | P3 | |
| CopyIconButton / IconButton | agent | `HxButton` icon 尺寸 + `app:chat/CopyText.kt` | 部分 | P1 | Web 7 (都是 IconButton) |
| 数据层 (events, usage, plan / plan-index, trajectory, follow, group, summary, partial-json, diff, ansi, format, adapters/ai-sdk) | agent | 无 | 缺 | P1 | 纯 TS, 译成 Kotlin 纯函数 + 单测, UI 件都靠它; `adapters/ai-sdk` 只在接 AI SDK 消息时需要 |

### 2.4 blueprint (节点图编辑器)

| HX-UI | 模块 | 安卓对应 | 状态 | 优先级 | 说明 |
| --- | --- | --- | --- | --- | --- |
| Blueprint (画布) | blueprint | 无 | 缺 | P3 | 见 3.2, 先做只读查看 |
| BlueprintWorkbench (面板: MyBlueprint, Details, Variables, DebugDock, Find, Minimap, HelpSheet) | blueprint | 无 | 不适用 | P3 | 多面板工作台只在平板以上考虑 |
| BlueprintEditor / useBlueprint (编辑, 连线, 撤销, 剪贴板) | blueprint | 无 | 缺 | P3 | |
| 核心模型 (registry, connect, validate, evaluate, layout, serialize, text, subgraph, library) | blueprint | 无 | 缺 | P3 | 纯 TS; 查看器只需 types + serialize + size + layout |
| Agent 工具 / 调试 (`@hx/ui/blueprint/agent`, `blueprint/debug`) | blueprint | 无 | 不适用 | - | 给 Agent 改图的工具与调试态, 不是界面 |

### 2.5 effects / motion / text / scroll / backgrounds / interactions / stage / hooks

| HX-UI | 模块 | 安卓对应 | 状态 | 优先级 | 说明 |
| --- | --- | --- | --- | --- | --- |
| LiveDot | effects | `LiveDot` (MiniCharts.kt), `Dot` (Card.kt) | 有 | - | Web 3 |
| Backdrop | effects | `KitBackdrop` (AioaKitBrand.kt), `WallpaperFill` | 有 | - | 点阵版, 只在 `KitPage` 页头 |
| Marquee | effects | 无 (Compose `Modifier.basicMarquee` 可用) | 部分 | P3 | 平台自带, 加令牌化包装即可 |
| SpotlightCard | effects | 无 | 不适用 | - | 光效, 违背 "不发光" |
| BorderBeam | effects | 无 | 不适用 | - | 同上 |
| ShimmerButton | effects | 无 | 不适用 | - | 同上, Button `shimmer` 映射为 Default |
| Magnetic | effects | 无 | 不适用 | - | 依赖指针跟随 |
| TiltCard | effects | 无 | 不适用 | - | 同上 |
| ClickSpark | effects | 无 | 不适用 | - | 装饰性 |
| 预设 `spring` / `ease` / `duration` / `reveal` | motion | `HxMotion` (Motion.kt) | 有 | - | 已收成一处 (#1107), `check-motion.ts` 守 |
| Reveal / Stagger / StaggerItem | motion | `rememberReveal` / `Modifier.enter` (MiniCharts.kt), `AnimatedItems` (AnimatedItems.kt) | 部分 | P2 | 规范只许表达状态; 列表进场统一用一个 `Modifier.hxReveal` |
| AnimatedNumber | motion | `CountUp` (MiniCharts.kt), `StatCard` 滚动数字 | 有 | - | |
| TextReveal | motion | 无 | 不适用 | P3 | 装饰性 |
| MotionProvider (减弱动效) | motion | `LocalReduceMotion` + `hxSpec` (Motion.kt) | 有 | - | 跟系统 "移除动画", kit 件经 `hxSpec` / `hx*` 修饰符取值 |
| useUnfold / unfold 计划 | motion | `HomeShellState` (抽屉开合) | 部分 | P3 | |
| NumberRoll | text | `StatCard` 内的上下滚动 | 部分 | P2 | Web 1; 抽成独立件 |
| SplitText | text | 无 | 不适用 | - | 装饰性 |
| DecryptedText | text | 无 | 不适用 | - | 装饰性 |
| ScrollStack / ScrollStackItem | scroll | 无 | 不适用 | - | 展示页效果 |
| ScrollReveal | scroll | 无 | 不适用 | - | 同上 |
| Aurora | backgrounds | 无 | 不适用 | - | 渐变色块, 违背规范 |
| Particles | backgrounds | 无 | 不适用 | - | 装饰性 |
| SpeedCounter | interactions | 无 | 不适用 | P3 | 展示交互 |
| StatefulButton | interactions | `HxButton(loading)` | 部分 | P2 | 缺 成功 / 失败 两态回显 |
| Stage / StageScreen | stage | 无 | 不适用 | - | 设备样机展示 |
| ThemeProvider / useTheme | (根) | `AioaTheme`, `Aioa.colors`, `AppearanceEditor` (Controls.kt) | 有 | - | |
| useIsMobile | hooks | `widthClassOf` / `WidthClass` (Adaptive.kt) | 有 | - | |

合计 153 行: components 54 (有 18, 部分 23, 缺 7, 不适用 6), data 33 (有 5, 部分 9, 缺 14, 不适用 5), agent 34 (部分 17, 缺 17), blueprint 5 (缺 3, 不适用 2), 其它 27 (有 5, 部分 6, 缺 1, 不适用 15)。

## 3. 缺失的复杂原生控件

工作量: S <= 1 天, M 2 到 4 天, L 1 到 2 周, XL > 2 周。库的版本与许可在引入前要再核一遍, 下面写的是调研时的判断。

### 3.1 终端模拟器 `HxTerminal` 与只读输出 `HxTerminalOutput`

- 现状: 终端页 `app:term/TermPane.kt` 是 `AndroidView(WebView)` 加载 `assets/term` 里的 xterm.js (fit + unicode11 插件, JS 桥收发); Docker 日志 `app:docker/DockerLogs.kt` 也是 WebView。Web 用 `@xterm/xterm` 6 + webgl / search / web-links / clipboard。
- 只读输出 (P1, M, 低风险): 把 HX-UI `parts/ansi.ts` (`parseAnsi`) 译成 Kotlin, 输出 `AnnotatedString` 放进 `LazyColumn`, 每行一个 item, 等宽字体, 横滑不换行 (复用 CodeBlock 的行号 / 横滑)。Docker 日志与 Agent 工具输出都用它, 能去掉一个 WebView。
- 交互终端, 两条路:
  1. 保留 xterm.js, 收成 kit 件 (P1, M, 低风险): `expect fun HxTerminal(state)`, androidMain 是现在的 WebView 实现, desktop 画廊给占位; 快捷键行, 阶段 (`Phase`) 与重连状态做进 `HxTerminalState`。观感由令牌传给 xterm 主题。
  2. 原生 (P3, L, 中风险): 首选 ConnectBot `termlib` (`org.connectbot:termlib`, Apache-2.0, libvterm (MIT) 经 JNI, Jetpack Compose `Terminal` 件, 东亚宽字符 / 真彩 / 选择 / 缩放现成, ConnectBot 1.10 已在用, 2026 年仍在发版); 只有 Android 目标, 放 `:ui-term` 的 androidMain。备选 Termux 的 `terminal-emulator` + `terminal-view` (View 体系, `AndroidView` 嵌入): termux-app 仓库整体 GPLv3, 这两个模块含 Apache-2.0 的上游代码, 但 Termux 自己的改动按仓库许可, 引入前要逐文件确认许可。自写 VT 解析 + Canvas 画格子不建议 (VT 兼容, 中文宽字符, 输入法组合态都是坑)。
- 风险: 两个原生方案都只有 Android 目标 (JNI 或 View), desktop 画廊只能放占位, 截图测试只能在 `:app` 跑; 中文输入法组合态与 Ctrl 键映射要专测。

### 3.2 蓝图 / 节点图 `HxBlueprint`

- 只读查看器 (P3, L, 中风险): 译 `types` / `serialize` (`fromJSON`) / `size` (`nodeBox`) / `layout` (`autoLayout`) 为 Kotlin; 一个 `Canvas` 画节点卡 (Squircle 底 + 端口圆点) 和连线 (三次贝塞尔, 按端口类型着色), `detectTransformGestures` 做平移缩放, 节点内文字用 `drawText` (TextMeasurer) 并按缩放档位降级 (远看只画标题)。大图用视口裁剪, 只画可见节点。
- 编辑器 (P3, XL, 高风险): 端口拖线, 框选, 右键菜单 -> 长按菜单, 撤销栈, 子图进出; 手机屏幕上的命中精度与手势冲突 (拖节点 vs 平移画布) 是主要风险。建议手机只做查看与参数修改 (Details 面板做成底部弹层), 编辑留给 Web。
- 不建议 WebView 内嵌 HX-UI 蓝图: 违背 `hx-ui-sync.md` "不用 WebView 套壳" 的结论。

### 3.3 富图表 (Sankey, Gantt, ForceGraph, Candlestick, Treemap, Radar 等)

- 统一方式: 全部自绘 `Canvas`, 沿用 kit 现有图表的写法 (`chartPalette()`, `rememberReveal`, `Text` 档位), 布局算法与绘制分开, 算法是纯函数放 commonMain 单测。不引 Vico 等图表库: 现有 10 余个图已是自绘, 混用库会两套观感与动画。
- 先做 `HxChartFrame` (P2, M): 统一坐标轴, 图例, 点按提示框 (Popover 底), 空 / 加载态; 后续图都套它。
- Sankey (P2, M): 译 d3-sankey 的节点分层与松弛迭代; 风险在节点多时的标签重叠。
- Gantt (P2, M): 横向时间轴 + `LazyColumn` 行, 条用 `drawRoundRect`; 横向缩放手势; 可复用调试页时间轨的写法。
- ForceGraph (P3, M): 简单力导 (斥力 + 弹簧 + 阻尼, 节点 > 200 用网格近似), `withFrameNanos` 迭代到稳定后停帧, 省电。
- Candlestick / Intraday / Depth / VolumeProfile (P2 到 P3, M 到 L): 指标纯函数照搬; 长序列用视口裁剪 + 双指缩放。
- Treemap / Sunburst / Rose / Radar / Funnel / Waterfall / Bullet / Scatter (各 S 到 M): 纯几何, 低风险。
- ChinaMap (P3, M): 打包简化后的省界路径 (几百 KB), 转 `Path` 缓存; APK 体积是主要代价。3D 系列不做。

### 3.4 Markdown, Mermaid, 数学公式 `HxMarkdown`

- Markdown (P1, M, 中风险): 用 mikepenz `multiplatform-markdown-renderer` 的核心模块 (`com.mikepenz:multiplatform-markdown-renderer`, Apache-2.0, KMP, 底层是 JetBrains `org.jetbrains:markdown`)。核心模块自 0.13 起不依赖 Material (Material 默认样式在 `-m2` / `-m3`, 不引), 每种节点可经 `markdownComponents` 换成自己的 Composable: 标题 -> `Text` 档位, 代码 -> `CodeBlock`, 表格 -> `KitTable`, 引用 / 列表 / 任务列表 / 分隔线用 kit 件; 自带 GFM 表格与任务列表, `rememberStreamingMarkdownState` 只重解析末尾不稳定段 (Agent 消息逐字到达)。现有 `MarkdownText` 迁成它的 "聊天子集" 配置。退路: 只用 `org.jetbrains:markdown` 出 AST, 渲染器自己写 (L)。
- 代码高亮 (P1, M): SnipMeDev `Highlights` (`dev.snipme:highlights`, KMP, Apache-2.0, 纯 Kotlin) 覆盖 17 种语言 (Kotlin / Java / TS / JS / Python / Go / Rust / Shell 等), 主题由 `SyntaxTheme` 传令牌色; 它没有 yaml / json / diff, 这三种沿用现有 `highlightYaml` 的正则方式扩写。Markdown 库的 `-code` 模块就是基于它, 可直接复用。维护活跃度一般 (个人项目), 封装在 `CodeBlock` 后面, 便于替换。
- Mermaid (P2, M, 中风险): 无原生实现。方案 A: 服务端 (Worker) 渲染成 SVG 再下发, 客户端用 SVG 解析画 (要补 `SvgRaster` 的路径与文字支持); 方案 B: 点开后在底部弹层里用一次性 WebView 跑 mermaid。列表里默认显示源码 `CodeBlock` + "查看图示"。
- 数学 (P2, M, 中风险): 首选 `io.github.huarangmeng:latex-renderer` (MIT, Compose Multiplatform, 主线已是 Kotlin 2.4.21 / CMP 1.12.2, 与本仓库一致; 配套 `latex-fonts-katex` 字体), 能放 commonMain 并出桌面截图, 也能出行内 `InlineTextContent`; 个人项目, 引入前锁版本。不用 `ru.noties:jlatexmath-android`: GPL-2.0 (带链接例外), 2020 年后不再发版, 只有 Android View。
- SVG 围栏 (P2, M): 需要一个够用的 SVG 解析 (path, g, transform, fill, text); `SvgRaster.kt` 已有 viewBox / transform / 颜色的雏形, 提升进 kit 并补全。

### 3.5 提及输入 `HxMentionInput`

- 方案 (P1, M, 中风险): `BasicTextField(TextFieldState)` + `OutputTransformation` 里 `TextFieldBuffer.addStyle` 给 @片段 着色 (Compose Foundation 1.9 起; 1.12 起 `TextFieldState.edit` 也能加样式并返回随编辑移动的 `TrackedRange`, 可用来记片段边界), 输入 `@` 时在光标处弹 `HxPopover` 候选 (复用 `app:chat/MentionList.kt` 的筛选), 选中后以原子片段插入, 删除时整段删。
- 风险: 中文输入法组合态下的 `@` 识别, 光标位置换算 (片段着色不能改文本长度)。需要 `:app` 侧真机测。

### 3.6 图片裁剪 `HxImageCropper`

- 现状: 已做成 kit `KitImageCrop.kt` (#535), `AvatarCropper.kt` 已删。
- 方案 (P1, S 到 M, 低风险): 把 `app:chat/AvatarCropper.kt` 提进 kit, 参数化宽高比 (1:1 圆 / 自由 / 16:9), 加旋转与复位; `transformable` 手势 + Canvas 遮罩, 导出走 expect/actual (安卓 Bitmap, 桌面 BufferedImage)。不引 CanHub (View 体系); krop (`com.attafitamim.krop`, Apache-2.0, Compose Multiplatform, 最新 0.3.0-alpha01) 可作参考或备选。

### 3.7 日期 / 时间选择 `HxCalendar` `HxDatePicker` `HxTimePicker`

- 方案 (P1, M, 低风险): 月视图用 `LazyVerticalGrid` 7 列 + 左右翻月 (`HorizontalPager`), 选中 / 今天 / 范围用令牌色; `HxDatePicker` = 字段触发器 + 底部弹层; 时间用两列滚轮 (`LazyColumn` + snap)。日期计算用 `kotlinx-datetime` (KMP)。
- 待办编辑已是插件表单 (#1310), App 里没有 M3 `DatePicker` / `TimePicker` 要替换; 有了以后可做插件表单的日期字段。风险: 周起始日与农历需求 (暂不做农历)。

### 3.8 可调分栏 `HxResizable`

- 方案 (P3, S, 低风险): 两栏 + 中间把手, `Modifier.draggable` 改比例, 有最小宽与吸附点; 只在 `WidthClass.Expanded` (Adaptive.kt) 启用, 手机退化为上下切换。

### 3.9 树 `HxTree`

- 方案 (P1, M, 低风险): 模型照 HX-UI `tree-model` (展开集合, 选择, 半选, 懒加载子节点), 打平成可见行放 `LazyColumn`, 行用 `HomeRow` + `Modifier.treeGuides` 连线; `KitTree` 与待办树改为它的两种配置。复选需要 `CheckBox` 加半选态。

### 3.10 差异视图 `HxDiffView` / `HxDiffStat`

- 方案 (P1, M, 低风险): 译 `parts/diff.ts` (`parseUnifiedDiff`, `diffLines`, `withContext`, `countDiff`); 手机只做统一视图 (不做左右并排), 每行一个 item: 双行号槽 + `+/-` 底色 (success / danger 低透明度), 长行横滑, 折叠未改动段。
- 风险: 超长文件, 用 `LazyColumn` + 只解析可见文件即可。

### 3.11 轨迹 `HxTrajectory`

- 方案 (P2, L, 中风险): 先译 `model/trajectory.ts` (`buildTrajectory`, `flattenRows`) 与事件归约 `model/events.ts`; 界面是按轮次分组的纵向时间线 (`LazyColumn`, 粘性轮次头), 顶部一条概览 (Canvas 画每步耗时条, 点按跳转), 点开一步在底部弹层看详情 (inspector)。依赖 ToolCall / DiffView / TerminalOutput。

### 3.12 其它

- 虚拟列表: 平台已有, 只补 `rememberStickToBottom` (P2, S): 用户在底部时新内容到达自动跟随, 上滑后停止并出 "回到底部" 键。
- 通知条: `kitToast` (宿主 `KitToastHost` 挂在 `WallpaperHost` 里, 弹层窗口里的玻璃源由 `WindowGlass` 处理), 带 "重试" / "撤销" 动作键 (#549)。
- 菜单 / 浮层 `HxMenu` `HxPopover` (P0, M): 基于 `Popup` + 锚点测量, 玻璃底 (弹层窗口同样用 `WindowGlass`), 从触发点长出 (`motion.md`); 长按触发即 ContextMenu。替代 M3 `DropdownMenu`。

## 4. 包结构与路线图

### 4.1 包与模块

原则: 新件放子包, 旧件原地不动 (避免一次性改所有 import); 带三方依赖或体积大的放独立 Gradle 模块, App 按需依赖。`:link` 进程不加载 UI 的约束不受影响。已落地的 `Alert.kt` / `Sheet.kt` / `Capsule.kt` / `TextButton.kt` 在 `kit/` 根目录, 与 Material 同名, 不挪 (挪了调用处又要换 import)。

```
client/android/
  ui/                         :ui (现有), 包 com.hengxin.aioa.kit
    kit/                      现有文件原地保留 (令牌, 苹果层, Kit*, 现有图表)
    kit/foundation/           新增的基础工具: 减弱动效 (LocalHxReduceMotion), 贴底跟随, 浮层定位
    kit/components/           Hx* 基础件: Badge Alert Menu Popover Select RadioGroup ToggleGroup
                              Slider Tooltip Avatar Separator CopyField Tree ...
    kit/data/                 HxChartFrame 与新图表 (Donut BarCompare Gauge HeatCalendar Sankey Gantt ...)
    kit/motion/               Reveal NumberRoll
  ui-content/                 :ui-content (新), 包 com.hengxin.aioa.kit.content
                              Markdown CodeBlock 多语言高亮 DiffView TerminalOutput SVG 围栏
                              依赖 multiplatform-markdown-renderer (核心), Highlights, latex-renderer
  ui-agent/                   :ui-agent (新), 包 com.hengxin.aioa.kit.agent
                              model/ (events, usage, plan, trajectory, partial-json 的 Kotlin 译本)
                              ToolCall Reasoning Plan* Trajectory PromptInput 等, 依赖 :ui-content
  ui-term/                    :ui-term (新, android + desktop 占位), HxTerminal (先包 xterm WebView, 后评估 termlib)
  ui-blueprint/               :ui-blueprint (新), model/ + 只读画布
  gallery/                    每个模块一个画廊页
```

`HxVariants.kt` 继续由 `tools/gen-theme.mjs` 生成在 `kit/` (现状: 在 HX-UI-KT 仓, 本仓 gen-theme 只核对, #1107); 建议生成器再输出一份 `HxComponents.kt` (HX-UI 组件名清单), 测试里断言每个名字在本文对照表或 `ktui-map.json` 里有一行, HX-UI 新增组件而这里没登记时 CI 失败。

### 4.2 每个件的完成标准 (所有阶段通用)

1. 文件头一行写对齐的 HX-UI 件 (第 1 节约定 3), 只用令牌与苹果层, 文件 <= 500 行, 同一字面量 3 次以上进该模块的 `Constants.kt` (kit 目前没有, 第一个需要时新建)。
2. 变体用生成的 `Hx*Variant`, `when` 穷尽。
3. 画廊: `gallery/` 的 `Page` 枚举 (`Pages.kt`) 里有对应模块页 ("HX-KTUI 基础件" 等), 列出全部变体与状态 (默认 / 按下 / 禁用 / 加载 / 错误)。
4. 截图测试: `ui/src/desktopTest` 下亮暗各一张 (Roborazzi, 手机宽度), 跑 `./gradlew :ui:desktopTest -PdesktopOnly=true` 通过; 纯函数 (diff, ansi, 布局算法, 日期) 有单测。
5. 登记: `client/android/AGENTS.md` 白名单表加一行 (新旧名并列), 本文对照表状态改为 "有"; 若进插件目录, 先改 `protocol/src/v1/ui-kit.ts` 并跑 `pnpm run gen:ui-docs` 与 `pnpm run check:kit`。
6. 迁移: 该件替代的 M3 / 私有实现在 App 里的存量数下降, 并进阶段 0 建的 M3 件棘轮 (只减不增)。

### 4.3 路线图

**阶段 0: 基建 (S 到 M)**

- 内容: `HxComponents.kt` 生成 + 对照表校验测试; 画廊 "HX-KTUI" 分组与截图测试模板; M3 件棘轮: 现在 `pnpm run check:kit` 只数写死颜色 / 字号 / 圆角 (`design/ui-debt.json`), `LayoutLintTest` 只查行内半权重占位, 都不数 M3 件, 要在 `tools/check-kit.ts` 的安卓规则里加上 `material3` 的 `DropdownMenu` / `OutlinedTextField` / `DatePicker` / `TimePicker` 与 `android.widget.Toast`; 动效 token 按 `motion.md` 第 6.2 节收进同一处并接 `LocalHxReduceMotion`。
- 验收: HX-UI 加一个组件时本仓库测试失败并指出缺哪一行; 画廊出现空的 HX-KTUI 分组页; 页面新增一处上述 M3 件时 `pnpm run check:kit` 失败; 减弱动效打开时 `HxMotion` 各档无回弹, `pressable` 与进场动画不再位移 (桌面单测断言取到的 spec)。

**阶段 1: P0 基础件与浮层 (约 2 周)**

- 已完成 (不再计工作量): `AlertDialog`, `Sheet`, `Capsule`, ghost `TextButton` 进 kit, App 里 M3 `AlertDialog` / `ModalBottomSheet` / `TextButton` 存量归零, 系统 Toast 只剩 1 处。
- 内容: `HxBadge` (6 变体), `HxAlert` (5 变体, `KitNotice` 转调), `HxInput` (3 尺寸, `Field` 转调), `HxSeparator`, `HxAvatar`, `HxRadioGroup`, `HxToggleGroup` (分段), `HxSelect` (触发器 + `Sheet` 列表), `HxMenu` (下拉 + 长按, 提升 `DropMenu` / `LongMenuBox`), `HxPopover`; `Sheet` 补标题 / 说明 / 动作行槽位, `ActionSheet` 改成它的用法; 4.2 补齐已落地三件的画廊页与截图。
- 验收: 每个件满足 4.2; App 里 M3 `DropdownMenu` 5 个文件与 `android.widget.Toast` 1 处归零, `OutlinedTextField` (19 个文件 33 处) 与 `ActionSheet` (6 个文件) 下降并入棘轮; `HxBadgeVariant` / `HxAlertVariant` / `HxInputSize` / `HxToggleVariant` 都有使用方; `AlertDialog` / `Sheet` / `Capsule` 在画廊有亮暗截图。

**阶段 2: P1 内容件与常用复杂件 (约 4 到 6 周)**

- 内容: `:ui-content` (HxMarkdown, 多语言 CodeBlock, HxTerminalOutput, HxDiffView / DiffStat), `HxCopyField`, `CopyIconButton`, `HxTree`, `HxCalendar` / `HxDatePicker` / `HxTimePicker`, `HxSlider`, `HxTabs` line 变体, `HxChipGroup`, `HxCommand` (提升 `HomeSearchPage`), `HxImageCropper`, `HxMentionInput`; 图表 Donut, BarCompare, Gauge, HeatCalendar (提升周报 / GitHub 私有图); `:ui-term` 包装现有 xterm WebView; agent 数据层 (diff, ansi, partial-json) 的 Kotlin 译本 (单测用同一组输入与 HX-UI 的 TS 实现对拍, HX-UI 本身没有这几个函数的测试)。
- 验收: 4.2; 云 Agent 与聊天的 Markdown 改用 `HxMarkdown`, 桌面截图覆盖表格 / 任务列表 / 代码 / 流式末段四种样例; Docker 日志改用 `HxTerminalOutput` 后去掉该处 WebView; 终端页只通过 `HxTerminal` 引用 WebView。

**阶段 3: P2 Agent 件与富图表 (约 4 到 6 周)**

- 内容: `:ui-agent` 的 ToolCall, 工具视图, Reasoning, Disclosure / StatusPill, Plan*, WorkingIndicator, PromptInput 与 Composer*, EffortSlider, `rememberStickToBottom`, `HxTrajectory`; `HxChartFrame` + Radar, Scatter, Funnel, Treemap, Sankey, Waterfall, Bullet, Distribution, Gantt, Candlestick; DataTable 排序 / 固定首列; Mermaid / 数学 / SVG 围栏 (方案见 3.4); Reveal, NumberRoll, StatefulButton。
- 验收: 4.2; 画廊 "HX-KTUI Agent" 页用录制的真实 Agent 事件流 (与 `tools/e2e-agent-xplat.mjs` 同源) 回放渲染; 图表每个都有空 / 单点 / 大数据量三种截图; 云 Agent 页改用 ToolCall 后私有 `CaBody` 删除。

**阶段 4: P3 展示与重型件 (按需)**

- 内容: `:ui-blueprint` 只读查看器; ForceGraph, Sunburst, Rose, ChinaMap, Intraday / Depth / VolumeProfile; Orchestra 系列只读视图; `HxResizable`; 原生终端评估 (ConnectBot `termlib` 为主, Termux terminal-view 为辅) 出对比报告 (输入延迟, 内存, 中文输入法, 包体积)。
- 验收: 4.2; 蓝图查看器能打开 HX-UI `demoGraph` 导出的 JSON, 画廊里平移缩放时帧时间 p95 <= 16ms (桌面测量, 真机抽测一次); 原生终端只有在对比报告证明优于 WebView 时才替换。

## 5. 现在最大的十个缺口

1. 锚定浮层: `HxMenu` / `HxPopover` 缺, M3 `DropdownMenu` 还有 5 个文件, Tooltip / Select 下拉也等它 (P0)。
2. M3 件没有棘轮: 对话框 / 抽屉 / 提示已迁完, 没有检查挡回流 (P0, 阶段 0)。
3. 选择类控件: `HxSelect`, `HxRadioGroup`, `HxToggleGroup` 缺, 表单 Select 只能退化成一排 Chip (P0)。
4. 生成的变体枚举没人用: Badge, Alert, Input, Toggle, Tabs line, Track 只有 Button 落了地 (P0)。
5. Markdown + 多语言代码高亮: 只有聊天子集与 yaml (P1)。
6. ANSI 输出与终端件化: 日志与终端都直接嵌 WebView, 没有 kit 件 (P1)。
7. 日期 / 时间选择: 只能用 M3 (P1)。
8. 差异视图与 agent 数据层: Agent 相关界面的地基 (P1)。
9. 私有件未提升: 头像, 裁剪, 提及, 长按菜单, 搜索面板, 柱图 / 环图都在 App 页面里 (P1)。
10. 富图表与蓝图: Sankey / Gantt / Candlestick / 力导与节点图全缺 (P2 到 P3)。

## 6. 待定

1. 命名: 已落地的 `AlertDialog` / `TextButton` 沿用 Material 名, `Sheet` / `Capsule` 不带前缀, 与约定 1 的 `Hx` 前缀不一致; 保持现状 (只换 import 的迁移最省), 还是之后统一改成 `HxDialog` / `HxSheet` / `HxToast`。
2. 文件头写法: `// 对齐 HX-UI <名> (<模块>)` 与 `// HX-UI: <名>` 二选一, 统一后 `client/android/AGENTS.md` 跟着写明。
3. 提示胶囊的动作键: 已加 (#549, `kitToast` 的 "重试" / "撤销"), `Capsule` 已删。
4. Markdown 走 `multiplatform-markdown-renderer` 核心模块还是自写渲染器 (第 3.4 节); 数学公式是否接受个人项目 `latex-renderer`。
5. 原生终端是否列入计划: 现有 xterm WebView 能用, `termlib` 只在对比报告胜出时才换。

