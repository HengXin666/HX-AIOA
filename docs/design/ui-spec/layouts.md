# 安卓页面布局规范: 盘点, 模板, 迁移 (#230)

本文只管 "页面怎么排": 根容器, 顶栏, 页边距, 间距, 圆角, 行高, 底部区, 滚动, 安全区与层次。组件外观见 `android-components.md`, 视觉准则见 `visual-principles.md`, 导航与返回见 `README.md` 第 3, 4 节与 `docs/client/android/navigation.md`。

下文路径: 页面相对 `client/android/app/src/main/java/com/hengxin/aioa/ui/`, 组件库相对 `client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/`。数值单位都是 dp (字号 sp)。盘点基于分支 `hxoa/oa_1-2f21a422` 的代码 (2026-12-02)。 现状: #1107 起通用件 (令牌, `Card`, `ListGroup`, `Sheet`, `Squircle` 等) 已搬到 HX-UI-KT 仓 `hx-ui-kt/src/commonMain/kotlin/com/hengxin/hxui/`; 第 1 节盘点里的部分页面文件 (如 `HomeFrame.kt`, `ChatRoomBar.kt`, `hxoa/HxoaHost.kt`) 已删或改名, 以当前代码为准。

## 1. 现状盘点

### 1.1 外壳

- `Shell.kt`: 根上一层 `safeDrawingPadding()`, 所有页面都在安全区里画, 壁纸 / 玻璃够不到状态栏和导航条后面。
- 手机 (`newShell`, 默认开): `HomeFrame.kt` = `HomeShell` 推开式侧栏 (最宽 320) + `HomeTopBar` (高 56, 左右 6) + `SpaceTabs` (置顶空间横排, 下划线 2, 底部 1 线), **没有底部标签栏**; 子页 (群里, 收藏, GitHub, 我的) 自己画顶栏。
- 平板 / 关掉新外壳: `AppScaffold` (`Nav.kt`), 手机宽度时是实色底栏 (上下 8), 宽屏左侧 84 导航 + 内容限宽 1040。
- 浮层: `MessageBanner` 自己 `statusBarsPadding`, `ShareSheetHost` 在外壳根上。

### 1.2 页面骨架 (同一件事的 8 种写法)

| 骨架 | 位置 | 顶栏 | 页边距 | 组间距 | 标题字号 | 底部留白 |
| --- | --- | --- | --- | --- | --- | --- |
| `PageColumn` | `PageColumn.kt` | 外壳顶栏 (旧外壳画 26 号标题) | 四周 16 | `metrics.gap` 12 (紧凑 8) | 26 | 8 |
| `SubPage` | `SourcesPage.kt` | 无栏: `Chip("返回")` + 标题 | 四周 16 (顶部也 16) | `metrics.gap` | 22 | 8 |
| `SettingsPageFrame` | `settings/SettingsKit.kt` | 私有 `TopBar` 高 52, 居中 | 左右 16, 上下 8, 限宽 680 | 20 | 17 粗 | 24 |
| `KitPage` | `AioaKitBrand.kt` | 页头 (返回, 图标块, 标题, 说明) 叠 `KitBackdrop` | 左右 16, 页头上 24 下 16 | `metrics.gap` | 22 粗 | 24 |
| `SubBar` | `chat/SubBar.kt` | 高 56, 居中标题 17 + 副标题 12, 右圆钮 36, 底 1 线 | - | - | 17 | - |
| `Header` | `ChatScreen.kt` | M3 `titleLarge` + 在线点, 左右 12 | 12 | - | M3 | - |
| 群资料栏 | `groupinfo/GiParts.kt` | 私有 56 栏 (复制了 SubBar) | 14 / 24 | 2~8 | - | - |
| 各页私有栏 | 收藏, 网盘, 终端, 云 Agent, hxoa | 各自 Row, 内边距 4 / 6 / 8 / 12 | 6~12 | - | 13~15 | - |

### 1.3 逐页清单

缩写: VS = `Column.verticalScroll`, LC = `LazyColumn`, LG = `LazyVerticalGrid`, FD = 全屏 `Dialog` (+`DialogBackdrop`), MBS = M3 `ModalBottomSheet`, AS = `ActionSheet`。"圆角" 只列写死的字面量, 没列的表示走令牌。

| 页面 | 文件 | 根容器 / 滚动 | 顶栏 | 边距 / 间距 | 圆角 / 行高 | 底部 | 模板 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 总览 日常 | `OverviewPage.kt` `OverviewV2.kt` `OverviewPulse.kt` | `PageColumn` VS | 外壳 | 16 / 12; 卡内 2~14 杂 | `Panel` 20, 横滑 Agent 卡宽 158 | 无 | L1 |
| 总览 服务器 | `Boards.kt` | `PageColumn` VS | 外壳 | 16 / 12, 卡内 10 | `Card` 16 + 字面量 10 | 无 | L1 |
| 插件空间 | `SpacesSection.kt` + kit `SpaceBoard.kt` | `PageColumn` VS + `AdaptiveGrid` | 外壳 | 16 / 12, 芯片 6 | `Card` | 无 | L1 |
| 待办空间 | `todo/TodoBoardSlot.kt` (插件界面, #1309) | Column + LC | 外壳 | 14 / 8, 组头 12x10 | 卡 14, 切换 10/8, 胶囊 50% | FAB 52 圆角 16, 列表底留 88 | L2 |
| 云 Agent 空间 | `cloudagent/CloudAgentBoard.kt` `CaAccountList.kt` | VS | 外壳 | 左右 16 上下 8 / 10 | 8 / 10 / 14 | 无 | L2 |
| 网盘 | `drive/DrivePage.kt` `DriveParts.kt` | Column + LC / LG | 私有面包屑栏 (12 / 4) | 12 / 6~10 | 6 / 10 / 14 / 16; M3 `OutlinedTextField` | 无 | L6 |
| 网盘 回收站 / 分享 / 传输 | `drive/DriveSubPages.kt` `DriveTransferPage.kt` | LC 内边距 12 | 私有 | 12 / 2~8 | - | 无 | L2 |
| 网盘 预览 | `drive/DrivePreview.kt` | LC / VS | 私有 | 12 / 16 / 24 混用 | - | 无 | L6 |
| 消息列表 | `ChatGroupList.kt` `bus/BusRows.kt` | LC (左右 14) + 下拉刷新 | 外壳 (旧外壳 M3 `Header`) | 14 / 行上下 11 | 9 / 10 / 11 / 12; 行约 74, 分隔 1 (50%) | 无 | L2 |
| 群会话 | `ChatScreen.kt` `ChatThread.kt` `ChatComposer.kt` `ChatRoomBar.kt` | Column `imePadding` + LC 反向 (内边距 8) | `SubBar` 56 + 公告条 | 12 (PAD) / 8 | 输入框 12, 键 10, 更多面板 14 / 52 | 输入栏: 1 线 + 输入行 + 工具行 + 面板 | L4 |
| 邮件列表 (群展示方式) | `chat/MailView.kt` `MailList.kt` | LC | `SubBar` | 16 / 6 | 搜索条 12, 胶囊 50%, 4~14 | 无 | L2 |
| 邮件详情 | `chat/MailDetail.kt` `MailBody.kt` | VS | 私有 | 4 / 8 / 12 / 18 | 6 / 10 / 12 | 动作条 | L3 |
| 订阅 (群展示方式) | `feed/FeedView.kt` `FeedCard.kt` | LC | `SubBar` | 16 / 10, 标签间 22 | 14 / 16, 卡内 5 / 8 | 无 | L2 |
| 收藏 | `FavoritesPage.kt` | LC | 私有 Row (6) + M3 色 | 12 / 10 | 14; M3 `fontSize` | 无 | L2 |
| 域 | `ChatDomain.kt` | FD + LC | `SubBar` | 14 | - | 无 | L2 |
| 合并转发 | `chat/Bundle.kt` | FD + LC | `SubBar` | 12 / 14 / 4~10 | 12 | 无 | L2 |
| 群设置 | `GroupSettingsPage.kt` `groupinfo/*` | VS | 私有 56 栏 | 14 / 10, 头部 `Panel` | `Panel` 20, 6 / 12 | 无 | L3 + L5 |
| 群内搜索 | `groupinfo/GroupSearch.kt` | `HomeSection` | 私有 | 12 / 8 | 6 / 12 | 无 | L2 |
| 成员与 Agent | `chat/RoomMembers.kt` | LC + `HomeSection` | 私有 | 14 | 10 | 无 | L2 |
| 资料卡 | `ChatProfile.kt` | MBS | - | 18 / 4~14 | - | 自加导航条 | L7 |
| 全局搜索 | `HomeSearch.kt` | FD `safeDrawingPadding` + VS | 私有 | 14 / 6 | 10 | 无 | L2 |
| 事件 / 网页预览 | `EventSheet.kt` `feed/FeedHtmlSheet.kt` `chat/MailPeek.kt` | FD + VS | 私有 | 8 / 12 / 16 | - | 无 | L7 |
| Agent (harness 任务) | `AgentPage.kt` | `PageColumn` VS (长列表非懒加载) | 外壳 | 16 / 12 | `TaskCard` | 无 | L2 |
| 定时巡群设置 / 运行 | `agents/AgentSettings.kt` `AgentRuns.kt` | `HomeSection` + `Panel` | 父页 | 16 / 4~14 | `Panel` 20 | 无 | L5 |
| 接入 Agent | `agents/AgentAccessUi.kt` | `Dialog` + VS | - | 12~18 / 4~12 | 12 / 16 | 无 | L7 |
| 云 Agent 会话 | `cloudagent/CloudAgentChat.kt` `CaChatParts.kt` | Column `imePadding` | 私有 `ChatHeader` (surface 底, 4) + `SessionBar` | 12 / 8 | 2 | 状态行 (sidebar 底) + `ComposerBar` | L4 |
| 云 Agent 账号 / 会话 / hxoa | `CaAccountInfo.kt` `CaSessions.kt` `CaHxoa.kt` | MBS + VS / LC | - | 4~14 / 3~12 | 8 / 10 / 12 / 14 | 自加导航条 | L7 |
| 资源 | `MetricsPage.kt` `HostPanel.kt` | `PageColumn` VS + `AdaptiveGrid` | 外壳 | 16 / 12 | `Card{SettingRow}` 双层内边距 | 无 | L1 |
| Docker | `docker/DockerPage.kt` `DockerDetail.kt` `DockerLogs.kt` | `KitPage` | `KitPage` 页头 | 16 / 12 | 令牌 | 无 | L3 (列表段 L2) |
| 终端 | `term/TerminalDialog.kt` `TermPane.kt` | FD `systemBarsPadding` `imePadding` | 私有标签行 (8 / 6) | 4~14 | 6; 写死色与 `fontSize` | 快捷键行 | L6 |
| hxoa | `hxoa/HxoaHost.kt` `HxoaPicker.kt` (已删; hxoa 管理页归 hxoa 插件, 安卓只剩云 Agent 的工作区弹层 `cloudagent/CaHxoa.kt`) | FD + LC (左右 12 上下 8) | 私有 | 12 / 8 | 手拼行卡 10 | 无 | L2 / L6 |
| GitHub 列表 (插件界面, #1361) / 仓库 | `GithubPage.kt` `GithubRepoPage.kt` | `SubPage` VS | 返回 Chip | 16 / 12, 卡内 2~16 | `Card` | 无 | L2 / L3 |
| 周报 | `report/WeeklyReport.kt` | `SubPage` VS + `Panel` | 返回 Chip | 16 / 4~12 | 2 / 3 / 8 / 12 / 14 | 无 | L3 |
| 我的 | `settings/MeRoot.kt` `MeHost.kt` | `SettingsPageFrame` | 52 居中 | 16 / 20 | 行 52 | 无 | L5 |
| 设置子页 (账号, 连接, 存储, 系统, 成员, 分享, 市场源, 接入, 壁纸, 调试) | `settings/*Page*.kt` `share/SharesPage.kt` | `SettingsPageFrame` | 52 | 16 / 20; `ConnectionPages` 行 48, `MiscPages` 行 52 | 行 48 / 52 混用 | 无 | L5 |
| CF 用量 | `settings/CfUsagePage.kt` `CfZonesSection.kt` | `SettingsPageFrame` + `Card` | 52 | 16 / 6~10 | 3 | 无 | L3 |
| 插件列表 | `settings/PluginsPage.kt` | `SettingsPageFrame` (子页 `KitPage`) | 52 | 12 / 16 混用 | 6 / 12 | 无 | L5 |
| 插件详情 | `settings/PluginDetailPage.kt` `PluginDetailExt.kt` | `SettingsPageFrame` | 52 + 页内 18 号标题 | 16 / 20 | README 14 | 无 | L3 |
| 插件页面 (app.page) | `pview/PluginSlot.kt` | `KitPage` + `imePadding` | `KitPage` 页头 | 16 / 12 | 令牌 | 无 | L3 (卡片型 L1) |
| 数据源 | `SourcesPage.kt` `SourceSetupPage.kt` | `SubPage` VS + `imePadding` | 返回 Chip | 16 / 12, 字 14 / 12 | `Card{行}` | 无 | L5 |
| 底部抽屉 (约 20 处) | `chat/ActionSheet.kt` `SpaceManage.kt` `SpaceIconSheet.kt` `todo/TodoItemSheet.kt` `chat/Mail*Sheet*.kt` `chat/Senders.kt` `share/ShareSheet.kt` `NotesSheet.kt` `feed/FeedPeek.kt` `agents/GuideSheet.kt` | 工作区里正从 MBS 迁到 kit `Sheet` (悬浮, 距屏边 8, 圆角 32, 自带导航条 inset; 未提交) + VS / LC | 有的有标题行 | 内容内边距 4 / 10 / 12 / 14 / 16 / 18 / 20 七种 | 2~14 | 部分调用处仍留 `navigationBarsPadding` | L7 |
| 对话框 | `ConfirmDialog` 用处, `groupinfo/GsDialogs.kt` `drive/DriveDialogs.kt` `term/HostDialogs.kt` `ChatGroupList.kt` (Name / Join) | `Dialog` / AS | - | - | - | - | L7 |

### 1.4 不一致 (按影响排序)

1. **安全区在根上一次吃掉**: `Shell` 的 `safeDrawingPadding` 让壁纸, 玻璃顶栏, 悬浮底栏都画不进系统栏区; 于是全屏 Dialog 页 (终端, hxoa, 搜索, 域, 合并转发, 周报对话框) 又各自补 `systemBarsPadding` / `safeDrawingPadding`, 约 20 个抽屉各自补 `navigationBarsPadding`, `imePadding` 9 处挂在不同层级。
2. **8 种页面骨架, 4 种顶栏高度**: 56 (`HomeTopBar` `SubBar` 群资料栏), 52 (`SettingsPageFrame`), 无栏 Chip 返回 (`SubPage`), 页头 (`KitPage`); 标题 26 / 22 / 18 / 17 / M3 `titleLarge`, 没有一处用 `AppleType` 的 34 / 28; 没有大标题收起。
3. **页边距 6 种**: 16 (PageColumn, 设置, KitPage, 订阅, 邮件), 14 (消息列表, 待办, 成员, 搜索), 12 (群会话, 网盘, hxoa, 云 Agent, 收藏), 8 (消息气泡列表), 18 / 20 (抽屉), 紧凑模式 12。同一个 Tab 里从总览切到消息, 内容左缘跳 2。
4. **组间距 5 种**: 20 (设置), 12 / 8 (`metrics.gap`), 10 (订阅, 收藏, 云 Agent), 8 (hxoa), `PageSection` 再加 4。底部留白 8 / 24 / 88 三种。
5. **四种卡片外壳, 两套圆角来源**: `Card` (圆角取用户可调的 `metrics.radius`, 内边距 16, 暗色无边), `ListGroup` (固定 `AioaShape.container` 16, 无内边距), `KitBlock` (ListGroup + 内边距 14), `Panel` (圆角 20 + 渐变 + 描边); `Card` / `ListGroup` 用 `RoundedCornerShape`, 玻璃用 `ContinuousRoundedCornerShape`, `SquircleShape` 已有却没用在容器上。页面里另有约 60 个文件写死 `RoundedCornerShape(2~16)`, 最常见 10 与 14。
6. **行高 4 种**: 56 (`HomeRow`, 规范值), 52 (`SettingsKit` `MiscPages`), 48 (`ConnectionPages`), 约 74 (消息列表), hxoa 手拼行约 48; 分隔线 0.5 (`HomeRow` `RowDivider`) 与 1 (消息列表, `SpaceTabs`, `SubBar`) 并存。
7. **双层容器**: `Card { SettingRow }` (资源页), `Card { SwitchRow }` (`HostPanel`), `Card { 行 }` (数据源) 让行的 16 内边距叠在卡的 16 上 (文字离屏边 32); hxoa, 收藏, 待办把行手拼成卡 (`clip + background + padding`), 绕过 `ListGroup`。
8. **全屏 Dialog 叠页**: 域, 合并转发, 全局搜索, 事件预览, 网页预览, hxoa, 周报对话框都是 FD, 违反 `README.md` 第 3 节 "只有终端这种沉浸式页面例外"; 返回动画, 预测性返回, 玻璃取样都要另做一份 (`DialogBackdrop`)。
9. **M3 残留在布局层**: `ChatScreen.Header` / `ViewHint`, `FavoritesPage`, `TerminalDialog`, 网盘搜索框, 待办板仍用 `MaterialTheme` 颜色和 `fontSize = 数字.sp`。
10. **底部区各做各的**: 群会话输入栏是 1 线分开的实色条; 云 Agent 多一条 sidebar 底状态行; 待办 FAB 是强调色实底 52; 旧外壳底栏实色。没有一处用玻璃, 列表底部也没有给底部区让位的统一算法。
11. **滚动**: Agent 任务, 资源页用 `verticalScroll` 画可能很长的列表; 顶栏不随滚动变化 (没有 "滚到栏下才出材质")。

## 2. 共同令牌

### 2.1 间距 (4pt)

| 名 | 值 (紧凑) | 用在 |
| --- | --- | --- |
| `gutter` | 16 (12) | 页面左右边距, 所有模板一致; 抽屉内容同值 |
| `section` | 24 (16) | 组与组之间 (组标题算组的一部分) |
| `titleGap` | 8 | 组标题到组卡片 |
| `grid` | 12 (8) | 栅格瓷砖之间, 横滑卡之间 |
| `cardPad` | 16 (12) | 卡片内边距; 分组列表的行左右边距 |
| `stack` | 8 | 卡内上下元素之间 |
| `tight` | 4 | 标题与次行, 图标与文字 |
| `bottomPad` | 底部区高度 + 16 + 导航条 inset | 可滚动内容的末尾留白, 由模板算, 页面不写 |

现有 `AioaMetrics(gap, padding)` 改为承载 `gutter` `section` `grid` `cardPad` 四个值 (紧凑模式整体换档), 页面不再写 16 / 14 / 12 字面量。

### 2.2 圆角 (连续曲率, 同心)

所有容器形状用 `SquircleShape` (平滑度 `APPLE_SMOOTHING`), 玻璃用同半径的 `ContinuousRoundedCornerShape`。嵌套时内层 = `concentric(外层, 间距)`。

| 层 | 半径 | 内层举例 |
| --- | --- | --- |
| 悬浮抽屉 | 32 (kit `Sheet` 的 `SHEET_RADIUS`, 距屏边 8; 收进 `AioaShape.sheet`) | 内容 `gutter` 16 处的分组: `concentric(32, 16)` = 16, 正好等于 `container` |
| 浮层 (菜单, 弹出卡, 横幅) | `AioaShape.overlay` 24 | 菜单项 `menu` 14 = 24 - 10 |
| 对话框 | `dialog` 20 | 对话框按钮 `concentric(20, 8)` = 12 |
| 卡 / 分组列表 | `container` 16 | 卡里贴边 8 的井: `concentric(16, 8)` = 8; 内边距 16 的内容不再画容器 |
| 控件 (按钮, 输入框, 行首图标块 36) | `control` 12 (图标块 10) | - |
| 标签 | `tag` 6 | - |
| 胶囊 (悬浮标签栏, 芯片, 输入栏) | `CAPSULE` | 胶囊里贴边 4 的选中底也是胶囊 |

用户可调圆角 (`Appearance.radius`) 只缩放 `container` 与 `overlay` 两级, 内层按 `concentric` 自动跟随; `Panel` 的 20 并入 `container`。

### 2.3 字号 (只用 `AppleType`)

| 用途 | 档 | 字重 | 色 |
| --- | --- | --- | --- |
| 列表页大标题 (展开) | 34 `LARGE_TITLE` | Bold | `Label.PRIMARY` |
| 详情页主标题 / 数据大数字 | 28 `TITLE1` (数字可 34) | SemiBold / 数字 Light | PRIMARY |
| 详情页页头 (`KitPage`), 抽屉标题 | 22 `TITLE2` | SemiBold | PRIMARY |
| 卡片大标题, 空态标题 | 20 `TITLE3` | SemiBold | PRIMARY |
| 顶栏标题 (收起后), 对话框标题 | 17 `HEADLINE` | SemiBold | PRIMARY |
| 行标题, 正文, 区块标题 | 15 `SUBHEAD` | Normal / 区块 SemiBold | PRIMARY |
| 行次行, 组标题, 说明 | 13 `FOOTNOTE` | Normal | `SECONDARY` |
| 尾注 (时间, 来源), 胶囊 | 12 `CAPTION1` | Normal | SECONDARY |
| 计数角标, 轴刻度 | 11 `CAPTION2` | Medium | SECONDARY / `TERTIARY` |

`Text` 的 `sizeSp` 档位需补 34 / 20 (`client/android/AGENTS.md` 现列 11~28), 文字色从 `textSecondary` 固定灰改走透明度。

### 2.4 尺寸

| 件 | 值 |
| --- | --- |
| 顶栏 | 56 (内容), 左右按钮 44 点按区, 图标 24; 大标题区展开高 52 (34 号字 + 上下 8 / 4) |
| 顶部空间标签 | 40 (外壳专用) |
| 悬浮标签栏 | 胶囊高 64, 左右 `gutter`, 距导航条 8; 每项点按区 ≥ 48 |
| 输入栏 | 胶囊输入框最小 44, 栏最小 56 (含上下 6) |
| 列表行 | 单行 ≥ 56 (`AioaSize.row`), 带 36 图标块 / 双行 ≥ 64, 会话列表 72 (头像 48); 设置行统一 56 |
| 分隔线 | 0.5 (一个物理像素级), 从文字起点开始; 不画 1 |
| 触控 | ≥ 48 (`AioaSize.touch`) |
| 内容限宽 | 列表 / 设置 / 详情 680, 总览 1040 (宽屏居中) |

### 2.5 安全区与系统栏

1. 全应用 edge-to-edge: 去掉 `Shell` 根上的 `safeDrawingPadding`, 壁纸与页面底铺满到状态栏和导航条后面。
2. inset 只由模板消费, 页面里不再出现 `statusBarsPadding` / `navigationBarsPadding` / `systemBarsPadding` / `safeDrawingPadding`:
   - 顶栏: 自身高度 = 56 + `statusBars` inset, 背景 (透明或玻璃) 画满到屏顶。
   - 可滚动内容: `contentPadding.bottom = bottomPad`, 内容可以滚到玻璃底栏下面 (被模糊透出), 末项不被遮。
   - 底部区 (标签栏, 输入栏, 底部动作): 贴 `navigationBars` inset 之上; 有键盘时输入栏走 `WindowInsets.ime.union(navigationBars)`, 只在 L4 和 L7 表单里有。
   - 横屏 / 挖孔: 左右加 `displayCutout` 的水平 inset 到 `gutter` 上。
3. 抽屉: 内容底部自带 `navigationBars` inset (组件做, 调用方不写); 全屏工具 (L6) 自己决定是否隐藏系统栏。
4. 宽屏 (≥ 840): 左侧导航占位后, 内容区按 2.4 限宽居中, inset 规则不变。

### 2.6 层次: 页 < 卡 < 井 < 浮层

| 层 | 无壁纸 | 有壁纸 (`LocalBackdrop` 非空) | 阴影 |
| --- | --- | --- | --- |
| 页 | `Aioa.colors.page` (= background) | 透明, 透出 `WallpaperHost` 的壁纸 (压暗 + 模糊) | 无 |
| 卡 | `surface` (`Card` `ListGroup`) | `Modifier.glass(Regular)` | 暗色无; 亮色极淡 (模糊大, 透明度低) |
| 井 (卡内分区, 输入框, 代码块) | `surfaceAlt` | `surfaceAlt` 半透明, 不再加玻璃 | 无 |
| 浮层 (抽屉, 对话框, 菜单, 横幅) | `popover` 不透明 | 抽屉 / 侧栏 `glass(Thick)`, 菜单与对话框保持 `popover` 不透明 | 有 (`float`) |
| 栏 (顶栏滚动后, 标签栏, 输入栏) | `background` 92% | `glass(Regular)` | 无 |

规则:

- 一屏一个 `HazeState`: 模板把可滚动内容挂 `glassBackdrop`, 栏挂 `glass`; 页面不自己 `rememberGlassState`。
- 不叠卡: 卡里分区用 `stack` 间距, 0.5 分隔线或井; 卡里的行直接用 `HomeRow`, 不再包 `Card`。
- 玻璃不叠玻璃: 抽屉 (Thick) 里的分组用 `surfaceAlt` 实色, 不再挂 glass; 玻璃卡上不放玻璃按钮, 改井色按钮。
- 着色玻璃 (`tint`) 一屏最多一个, 只给主操作 (发送, FAB)。
- 顶栏默认透明, 内容滚到栏下 (`firstVisibleItemScrollOffset > 0` 或 `scroll.value > 0`) 才出材质与 0.5 底线, 用 `HxMotion.color()` 渐变。

## 3. 布局模板

每个模板落成组件库里的一个骨架 (名字是建议, 加进画廊后在 `client/android/AGENTS.md` 组件表登记), 页面只填内容槽。

### L1 总览栅格 (Dashboard)

```
┌──────────────────────────────────────┐ ← 状态栏 (玻璃透到这里)
│ ≡   日常 ⌄                       (⋯) │ 外壳顶栏 56, 滚动后出玻璃
│ 日常  开发  服务器  待办             │ 空间标签 40
├──────────────────────────────────────┤
│ ┌───────────────┐ ┌───────────────┐  │ ← gutter 16
│ │ ▣ CPU    24h ›│ │ ▣ 内存       ›│  │ 瓷砖: 卡 16 圆角, cardPad 16
│ │ 37 %          │ │ 12 / 32 GB    │  │ 主数字 28~34 Light, 单位 13 灰
│ │ ↑4% · 3 主机  │ │ ▁▂▃▅▃▂        │  │
│ └───────────────┘ └───────────────┘  │ grid 12
│ ┌──────────────────────────────────┐ │ 宽瓷砖 (span 2)
│ │ 主机 · 3 在线                   › │ │
│ │ ─────────────────────────────── │ │ 0.5 分隔 (不套子卡)
│ │ alpha   CPU ▮▮▮▯▯  37%   ▁▂▅    │ │
│ └──────────────────────────────────┘ │
│                                      │ section 24
│ 最近活动                        全部 │ 组标题 13 灰 + 动作
│ ┌──────────────────────────────────┐ │ ListGroup + HomeRow 56
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘ bottomPad
```

- 根: `LazyVerticalGrid` (或 `AdaptiveGrid` 改成懒加载版) + 外壳顶栏; 列数按宽度: 手机 2, 中屏 3, 宽屏 4, 最小格宽 150 / 210 (沿用 `AdaptiveGrid`)。
- 瓷砖 = `StatTile` / `StatCard` / 插件 `PanelCard`, 一律 `Card` (有壁纸即玻璃); 结构按数据卡: 头行 -> 主数字 -> 说明 -> 图, 一卡一个强调色。
- 横滑卡带 (Agent 卡): 首项与 `gutter` 对齐, 末项后留 `gutter`, 卡间 `grid`, 卡宽 = (屏宽 - 2 × gutter - grid) / 2.2, 露半张提示可滑。
- 不放大标题 (外壳顶栏已写空间名)。

### L2 列表页 (大标题收起)

```
┌──────────────────────────────────────┐
│ ‹                         [+]  (⋯)  │ 顶栏 56: 返回 / 动作; 收起前标题空
│ 消息                                 │ 大标题 34 Bold, 左对齐 gutter
│ ┌──────────────────────────────────┐ │ 可选: 搜索框 (井色胶囊 36)
│ │ ⌕ 搜索                           │ │
│ └──────────────────────────────────┘ │
│ (全部) 未读 3  工作  家人             │ 筛选芯片, 横滑, 间距 8
├──────────────────────────────────────┤ ← 滚到这里: 大标题淡出, 顶栏中间出 17 号标题 + 玻璃
│ ┌──────────────────────────────────┐ │
│ │ ◼ 群名               12:03       │ │ 行 72 (会话) / 56 (普通)
│ │   最后一条消息…        ③         │ │ 头像 48, 标题 15, 次行 13 灰
│ │ ──────────────────────────────   │ │ 分隔 0.5, 从文字起
│ └──────────────────────────────────┘ │
│                                 [＋] │ 可选 FAB: 着色玻璃 56 胶囊
└──────────────────────────────────────┘
```

- 根: `LazyColumn`, `contentPadding = (gutter, 0, gutter, bottomPad)`; 下拉刷新只给 "进页拉取" 的页面。
- 大标题是列表第一项 (不是固定头): 展开 34 Bold, 高 52; 第一项滚出后顶栏中间渐显 17 SemiBold 标题 (阈值 = 大标题高度的一半), 顶栏同时出玻璃。外壳下的根页 (消息, Agent) 不画大标题, 由外壳顶栏承担。
- 行容器二选一: (a) 分组 `ListGroup` 卡 (设置感, 有边界的集合); (b) 平铺行 (会话列表, 邮件, 订阅): 行贴 `gutter`, 无卡底, 行间 0.5 分隔。同一页只用一种。
- 筛选 / 视图切换在大标题下, 随列表滚走; 需要常驻时放进顶栏下的 40 高吸顶条 (同样玻璃)。
- FAB: 右下, 距右 `gutter`, 底在 `bottomPad - 16` 之上, 56 高, 着色玻璃 (一屏唯一的 tint)。

### L3 详情页

```
┌──────────────────────────────────────┐
│ ‹  仓库名 (滚动后出现)          (⋯) │ 顶栏 56, 透明 → 玻璃
│                                      │
│  ▣  hengxin/aioa                     │ 页头: 图标块 52 (圆角 14)
│     说明一行, 13 灰                  │ 标题 28 SemiBold (KitPage 22 → 28)
│  [ 主操作 ]  [ 次操作 ]               │ 动作行: 最多一个 Default
│                                      │ section 24
│  ┌ 概览 ─ 提交 ─ 分支 ┐               │ 可选 KitTabs (吸顶)
│  ┌──────────────────────────────────┐│
│  │ 事实 KitFacts / 数据卡            ││ 卡 16, cardPad 16
│  └──────────────────────────────────┘│
│  资料                                │ 组标题 13 灰
│  ┌──────────────────────────────────┐│ ListGroup + HomeRow
│  └──────────────────────────────────┘│
│                                      │
│ [ 底部主操作 (可选, 玻璃条) ]         │ 只有 "必须做完一件事" 的页面
└──────────────────────────────────────┘
```

- 根: `KitPage` 升级版 (VS 或 `LazyColumn`, 内容长或含列表时用后者), 页头随内容滚动, 页头滚出后顶栏中间出 17 号标题。
- `KitBackdrop` 只在页头 (现状不变); 页头不是卡, 直接画在页上。
- 资料型详情 (群设置, 插件详情, 成员资料) 的下半部分按 L5 分组排; 数据型详情 (周报, CF 用量, 主机) 的下半部分按 L1 瓷砖排, 但单列。
- 底部主操作条: 高 56 + 导航条 inset, 玻璃, 按钮宽满 `gutter` 内, 内容末尾 `bottomPad` 让位。

### L4 会话页 (消息流 + 输入栏)

```
┌──────────────────────────────────────┐
│ ‹ ③     群名                     (⋯) │ 顶栏 56: 返回 (带未读数), 居中 17 + 副标题 12
│         5 人 · 2 个 Agent            │ 始终玻璃 (消息从栏下滚过)
├ 公告: ……                          ˅ ┤ 可选吸顶条 40, 井色
│                                      │
│ ◼ 名字                               │ 气泡列表: 左右 gutter 16
│   ┌──────────────┐                   │ 气泡 18 圆角 (同组相邻侧 6)
│   │ 消息          │                   │ 同人连续 4, 换人 12
│   └──────────────┘                   │
│                   ┌──────────────┐   │
│                   │ 我的消息      │   │
│                   └──────────────┘   │
│                           [↓ 3 新]   │ 新消息胶囊, 距输入栏 8
│ ╭──────────────────────────────────╮ │
│ │ (+) │ 发消息…            │ (➤)  │ │ 输入栏: 玻璃胶囊, 左右 gutter, 底 8 + ime/导航
│ ╰──────────────────────────────────╯ │ 发送 = 着色玻璃 (唯一 tint)
│   😊   🖼   📷   📎   ⋯               │ 工具行 (可收起), 面板高同键盘
└──────────────────────────────────────┘
```

- 根: `Box` 叠放: 底层反向 `LazyColumn` 挂 `glassBackdrop`, 上层顶栏与输入栏挂 `glass`; 列表 `contentPadding.top = 顶栏高 + 8`, `bottom = 输入栏实测高度 + 8` (输入栏多行增高时随之变)。
- 输入栏: 胶囊 `CAPSULE`, 最小 56; 输入框是胶囊里的井 (`concentric`), 引用条在胶囊上方 (同宽的 16 圆角井条)。键盘弹出时整栏随 `ime ∪ navigationBars` 上移, 列表跟随保持底部对齐。
- 页特有的状态行 (云 Agent 运行中, 后台提醒) 并进输入栏上方的同一块玻璃 (高 32), 不另起一条 sidebar 底色条。
- 邮件 / 订阅这类 "群的展示方式" 没有输入栏时套 L2 平铺行, 顶栏仍是本模板顶栏。

### L5 设置分组 (inset grouped)

```
┌──────────────────────────────────────┐
│ ‹             (滚动后: 我的)          │ 顶栏 56
│ 我的                                 │ 大标题 34 (根) / 子页 34 同规则
│ ┌──────────────────────────────────┐ │
│ │ ◉ 账号名          在线 ·  ›       │ │ 账号卡: 行 72, 头像 48
│ └──────────────────────────────────┘ │
│                                      │ section 24
│ 通用                                 │ 组标题 13 灰, 左缩进 cardPad 16
│ ┌──────────────────────────────────┐ │ ListGroup 16 圆角
│ │ ▣ 外观              深色    ›    │ │ 行 56, 图标块 36 / 图标 20
│ │ ──────────────────────────────   │ │ 分隔 0.5, 从文字起 (16+36+12)
│ │ ▣ 通知                   ( ●)    │ │ 尾部: 值 / 箭头 / 开关, 只选一个
│ └──────────────────────────────────┘ │
│ 说明小字, 13 灰, 左缩进 16             │ footer, 组下 8
└──────────────────────────────────────┘ 限宽 680
```

- 根: 现有 `SettingsPageFrame` 改造 (顶栏 52 → 56, 加大标题收起, 间距 20 → 24), 所有 `SettingsKit` 行 (`NavRow` `SwitchRow` `InfoRow` `InputRow` `ActionRow` `NoteRow`) 合并到 `HomeRow` 的变体, 行高统一 56。
- 危险操作单独成组放最后, 文字 danger 色, 居中或左对齐全页统一 (定: 左对齐)。
- 表单页 (数据源添加, 群资料编辑) 也用本模板: 输入用 `Field`, 一组一卡; 保存放顶栏右侧文字按钮, 不放页底。

### L6 全屏工具 (终端, 网盘, 日志, 预览)

```
┌──────────────────────────────────────┐
│ ‹  alpha · bash ▾        ⌕  ⊞  ⋯     │ 工具栏 48~56: 返回, 标题/面包屑 (可横滑), 图标钮 44
├──────────────────────────────────────┤
│                                      │
│  内容满宽 (终端 / 文件网格 / 日志)   │ 内容区不加 gutter (终端字距自管)
│  或 gutter 12 的密集列表              │ 文件列表 / 网格: 内边距 12, 格间 8
│                                      │
├──────────────────────────────────────┤
│ Esc Tab Ctrl ↑ ↓ ← → 粘贴            │ 工具行: 井色键 36 高, 圆角 8, 间距 6
└──────────────────────────────────────┘ ime ∪ navigationBars
```

- 根: 普通子页 (不再是 FD, 终端除外可保留 FD 以便横屏 / 沉浸); `Column(栏, weight(1f) 内容, 工具行)`, 内容自己管滚动。
- 允许的偏离: 内容区可满宽, 密集列表边距 12 (唯一允许小于 16 的地方), 终端可固定暗色 (令牌 `term*` 进 `Tokens.kt`, 不在页面写 `Color(0x..)`)。
- 工具栏不画大标题; 有面包屑时面包屑即标题。搜索框展开在工具栏下方 (井色胶囊 36), 用 `Field` 的紧凑版, 不再用 M3 `OutlinedTextField`。

### L7 浮层内容 (抽屉, 对话框, 菜单)

```
╭──────────────────────────────────────╮ ← 悬浮, 距屏边 8, 四角 32, 玻璃 Thick
│                 ▬▬                   │ 把手 36 x 5 (TERTIARY 色), 上 6 下 8
│ 标题 22                         (✕) │ 头部: 下 16, 左右 gutter
│ 说明 13 灰                           │
│ ┌──────────────────────────────────┐ │ 内容组: surfaceAlt 实色, 圆角 16
│ │ 选项行 56                        │ │ (不再挂玻璃)
│ └──────────────────────────────────┘ │
│ [   取消   ] [   主操作   ]           │ 动作行: 两钮平分, 间距 12, 高 48
│                                      │ 底 16; 导航条 inset 由 Sheet 处理
╰──────────────────────────────────────╯ 最高 78% 屏高, 超出内部滚动
```

- 抽屉: 统一用 kit `Sheet` (工作区里已有, 未提交), 再给它加标题 / 说明 / 动作行三个可选槽, `ActionSheet` 变成它的一个用法; 内容左右 `gutter` 16, 调用处不再写 `navigationBarsPadding`。`AioaShape.overlay` 24 与 `Sheet` 的 32 两个值并存, 收口时定名 (`sheet` 32 悬浮, `overlay` 24 菜单)。
- 对话框: 只做确认 (`KitConfirm`) 与 1~2 项短输入, 圆角 20, 内边距 24, 按钮圆角 12。
- 菜单: `DropMenu`, 圆角 16, 项 `menu` 14, 项高 44, 不透明 `popover` + 阴影。
- 不允许: 抽屉叠抽屉; 对话框里放列表; 全屏 Dialog 当子页 (改为推入 L2 / L3)。横幅 `MessageBanner` 属浮层, 顶部距 `statusBars` + 8, 左右 `gutter`, 圆角 16。

### 3.8 外壳与标签栏

- 手机新外壳保持 "顶栏 + 空间标签, 无底栏" (见 `home-spaces.md`), 顶栏与空间标签合成一块玻璃, 内容从它下面滚过。
- 若恢复底部导航 (平板竖屏或旧外壳的手机宽度), 只用悬浮玻璃胶囊: 高 64, 左右 `gutter`, 距导航条 8, 选中项浅底胶囊 + 图标强调色; 子页盖住它 (`README.md` 第 3 节)。`README.md` 第 2 节 "底栏 64, 标题栏 52" 以本文为准改成 "悬浮标签栏 64, 顶栏 56"。
- 外壳给子模板的唯一约定: 通过 `LocalShellBar` 告诉页面 "顶栏已有页名, 不画大标题", 通过新的 `LocalBottomChrome` (高度) 告诉列表 `bottomPad` 要加多少。

## 4. 页面 → 模板 与迁移步骤

### 4.1 先做组件库 (每步独立可合入)

1. 令牌: `AioaMetrics` 换成 `gutter / section / grid / cardPad`; `Card` `ListGroup` `GlyphBox` 改 `SquircleShape`; `Panel` 退役并入 `Card`; `Text` 档位补 34 / 20; 分隔线统一 0.5。
2. 安全区: `Shell` 去掉根 `safeDrawingPadding`, 新增 `Modifier.chromePadding()` 等 inset 工具只在骨架里用; `LayoutLintTest` 禁止页面出现 `*BarsPadding` / `safeDrawingPadding`。
3. 骨架: 新增 `ListPage` (L2), `DetailPage` (由 `KitPage` 升级, L3), `ThreadPage` (L4), `GroupedPage` (由 `SettingsPageFrame` 升级, L5), `ToolPage` (L6), `Sheet` (L7) 与共享的 `TopBar` (56, 透明 → 玻璃, 收起标题); 画廊各加一页, 亮暗截图。
4. 门禁: `LayoutLintTest` 加 "页面不得自定义顶栏 Row 高 52 / 56", "不得写 `RoundedCornerShape(数字.dp)`", "`Card` 里不得出现 `Card` / `SettingsKit` 行"。

### 4.2 逐页迁移

| 页面 | 模板 | 迁移步骤 |
| --- | --- | --- |
| 总览 日常 / 服务器 / 插件空间 | L1 | `PageColumn` → 懒加载栅格; `OverviewV2` 的 `Panel` → `Card`; `Boards.kt` 字面量 10 删掉; Agent 横滑带按 L1 宽度公式; 末尾 8 → `bottomPad` |
| 资源 | L1 | 同上; `Card{SettingRow}` 改成一组 `ListGroup` ("添加主机", "Docker" 两行); `HostPanel` 里的 `SwitchRow` 改 `HomeRow` 变体, 去掉双层内边距 |
| 插件页面 app.page | L3 (卡片型 L1) | `KitPage` → `DetailPage`; 去掉调用处 `imePadding` (骨架处理) |
| 待办空间 | L2 | 边距 14 → 16; 组卡 14 → `ListGroup`; `AxisSwitch` 换 `KitTabs` / 分段; FAB → 着色玻璃 56, 列表底 88 → `bottomPad`; `fontSize` → `Text` |
| 云 Agent 空间 | L2 | VS → `ListPage`; `CaAccountList` 字面量圆角删掉, 行用 `HomeRow` |
| 消息列表 | L2 | 边距 14 → 16; 行 → 会话行 72 (`HomeRow` 会话变体); 分隔 1 → 0.5; 芯片圆角 9 / 10 / 11 → `Chip`; 旧外壳 M3 `Header` 删除 (大标题由骨架画) |
| Agent | L2 | `PageColumn` VS → `ListPage` 懒加载 `TaskCard` |
| 收藏 | L2 | 私有栏 → `TopBar`; M3 色与 `fontSize` 清掉; 手拼卡 → `Card` |
| 域, 合并转发 | L2 | FD → 推入子页 (`ListPage`), 去掉 `DialogBackdrop` 与自补 inset; `SubBar` → `TopBar` |
| 群内搜索, 成员与 Agent | L2 | 私有栏 → `TopBar`; 边距 12 / 14 → 16; 圆角 6 / 10 / 12 → 令牌 |
| 全局搜索 | L2 | FD → 全屏推入页, 搜索框放顶栏位置 (自动聚焦); 结果按组 `HomeSection` |
| 邮件列表, 订阅 | L2 (嵌在 L4 顶栏下) | 平铺行; 搜索条 / 筛选芯片按 L2 大标题下的位置; 卡 14 / 16 → `container`; 标签间 22 → `KitTabs` |
| GitHub 列表 / 我的 | L2 | `SubPage` (Chip 返回) → `ListPage` |
| hxoa | L2 (工作区 L6) | FD → 子页; 手拼行卡 10 → `ListGroup` + `HomeRow`; 边距 12 → 16 |
| 网盘 回收站 / 分享 / 传输 | L2 | 私有栏 → `TopBar`; 边距 12 → 16 |
| 群会话 | L4 | `Column + SubBar + 1 线输入栏` → `ThreadPage`; 输入栏 → 玻璃胶囊, 发送着色; 面板与键 10 / 14 → 令牌; `Header` / `ViewHint` 的 M3 换 `Text`; 气泡列表边距 8 → 12 (气泡内侧) 并对齐 `gutter` |
| 云 Agent 会话 | L4 | `ChatHeader` + `SessionBar` → `TopBar` (标题 = 账号, 副标题 = 会话, 点开切换); sidebar 状态行并进输入栏上方玻璃 |
| 邮件详情 | L3 | 私有栏 → `TopBar`; 页头 = 主题 22 + 发件人行; 边距 4 / 8 / 12 / 18 → `gutter` / `stack` |
| 群设置 | L3 + L5 | `GiParts` 私有 56 栏 → `TopBar`; 头部 `Panel` → 页头 (不是卡); 下方 `HomeSection` 保留, 间距 10 → `section` |
| 插件详情 | L3 | `SettingsPageFrame` + 页内 18 号标题 → `DetailPage` (标题 28, 图标块); README 卡 14 → `container`; 下半部分按 L5 |
| GitHub 仓库, 周报 | L3 | `SubPage` → `DetailPage`; 周报 `Panel` → `Card`, 图表圆角 2 / 3 → 令牌 |
| Docker | L3 | 已是 `KitPage`, 换 `DetailPage` 即可; 列表段用 `ListGroup` |
| CF 用量 | L3 | `SettingsPageFrame + Card` → `DetailPage` + L1 单列瓷砖 |
| 我的, 设置子页, 数据源, 定时巡群设置, 插件列表 | L5 | `SettingsPageFrame` → `GroupedPage`; `SettingsKit` 行 → `HomeRow` 变体 (行 56); `ConnectionPages` 48 / `MiscPages` 52 → 56; `SubPage` (数据源) 换掉; `Panel` (Agent 设置) → `ListGroup`; 插件列表边距 12 → 16 |
| 网盘 | L6 | 面包屑栏 → `ToolPage` 工具栏; M3 搜索框 → `Field` 紧凑; 网格间距 10 → 8, 圆角 6 / 10 / 14 / 16 → 令牌 |
| 网盘 预览 | L6 | 边距 12 / 16 / 24 → 内容满宽 + 信息区 `gutter` |
| 终端 | L6 (保留 FD) | 色值与 `fontSize` → 令牌 `term*` 与 `Text`; 标签 / 键圆角 6 → 8; 工具行键高 36 |
| 资料卡, 云 Agent 账号 / 会话 / hxoa 抽屉, 待办编辑, 邮件动作 / 偏好 / 翻译, 发件人, 分享, 笔记, 订阅预览, 空间管理 / 图标, 引导 | L7 | 完成 MBS → `Sheet` (工作区里进行中); 内容内边距 4~20 七种 → `gutter`; 删掉调用处残留的 `navigationBarsPadding`; 抽屉内分组 `surfaceAlt` 圆角 16, 不挂玻璃 |
| 事件预览, 网页预览, 邮件速览 | L7 | FD → `Sheet` (可上拉全屏); 网页内容区满宽 |
| 接入 Agent, 群名 / 加入, 群设置各对话框, 网盘与主机对话框 | L7 | 短输入留 `ConfirmDialog`; 接入 Agent 是群成员 + 打开的大模态, 只能点关闭 (#534) |

### 4.3 顺序与验收

1. 组件库 4.1 的 1~3 (含画廊与截图), 不动页面。
2. 外壳 edge-to-edge + 根页 (总览, 消息, Agent, 资源) 换 L1 / L2: 这四页切换时左缘不跳, 是第一眼能看到的变化。
3. 群会话与云 Agent 会话换 L4。
4. 我的与全部设置子页换 L5 (一次性, 都走 `SettingsPageFrame`, 改骨架即可覆盖大半)。
5. FD 子页 (域, 合并转发, 搜索, hxoa, 预览) 改推入, 同步 `docs/client/android/navigation.md` 入口表与 `TabNavTest`, `pages.json` 改容器类型后跑 `gen.py`。
6. 抽屉统一 `Sheet`, 最后清 L6。

每步验收: 亮暗两张手机宽度截图 (对照图只给暗色), `:ui:desktopTest`, `:app:testDebugUnitTest` (含 `LayoutLintTest` 新门禁); 自查清单: 左缘是否都在 16, 组间是否都是 24, 一屏是否只有一个着色件, 有没有卡套卡, 滚到底末项是否完整露出在底部区之上。

## 5. 待定

- 设置页危险操作对齐 (本文暂定左对齐), 与 iOS 居中不同, 需主人确认。
- 会话列表是否也改成 `ListGroup` 卡 (现定平铺, 跟微信 / Telegram 一致)。
- 紧凑模式是否保留 (保留则按 2.1 括号值整体换档)。
- 本文登记到 `docs/README.md` 与 `ui-spec/README.md` 的链接, 及 `README.md` 第 2 节尺寸行的改写, 随第一批实现一起提交。
