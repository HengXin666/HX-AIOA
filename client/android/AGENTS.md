# 安卓端 (client/android) Agent 规范

先读根目录 `AGENTS.md`; 本文件只写安卓端特有的约定, 与代码对不上时以代码为准并当场改本文件。设计规范见 `docs/design/ui-spec/README.md`, 返回键见 `docs/client/android/navigation.md`。

界面模式 (硬性, #535): 任何任务 (哪怕与界面无关) 开头先判断是否碰到用户看得见的东西; 碰到就先读 `docs/design/ui-spec/patterns/README.md`, 再只读涉及的模式文件, 按它改当前代码 (旧副本当场迁走删掉)。

## 模块

- `ui/`: 组件库 (Compose Multiplatform, 安卓与桌面共用), 包名 `com.hengxin.aioa.kit`, 下文路径都相对 `ui/src/commonMain/kotlin/com/hengxin/aioa/kit/`。
- `gallery/`: 桌面预览画廊 (`docs/client/android/ui-gallery.md`)。
- `app/`: 安卓 App; 页面在 `app/src/main/java/com/hengxin/aioa/ui/`。
- `app/src/proto/kotlin/`: 不依赖安卓的协议代码 (包 `com.hengxin.aioa.proto`: 项目模型 `Projects.kt` 与解码 `ProjectsDecode.kt`, 管理页的纯逻辑与表单 `ProjectAdmin.kt` (#310: 能建项目的工作区, 待审批, 邀请可选工作区), 提醒判定 `notifyOf`, `Mentions`), App 与 `:ui` 桌面单测共编, 单测在 `ui/src/desktopTest/kotlin/com/hengxin/aioa/proto/`。项目状态 `app/.../ui/ProjectsState.kt` (`ChatModel.projects`); 管理 (#310) 的接口在 `ui/bus/ProjectApi.kt`, 页面 `ui/bus/ProjectSettings.kt` (域, 新建群与移动群在 `ui/bus/ProjectDomains.kt`, 首页 ⊕ 新建域与域 / 群长按的 在这里建群, 移入群, 移动群复用其中的对话框与弹层, #461; 项目邀请码, 凭码加入与新建群对话框在 `ui/bus/ProjectInvite.kt`, 码的解析在 `proto/ProjectInvites.kt`, #366) `ui/bus/NewProject.kt` (对话框) `ui/settings/WorkspacesPage.kt` (列表) `ui/settings/WorkspaceSettings.kt`, 入口只看服务端的 `create` / `manage`。提醒 (#308): `ui/NotifyState.kt` (`ChatModel.notify`) 把项目视图, 群资料 `notify` 与设置 `notifyAll` 拼成 `NotifyRules` (`proto/NotifyRules.kt`), 写进 `data/LinkFiles.kt` 的 `NotifyRulesStore` 给 `:link` 响铃, 列表角标 (`GroupRowData.alerts`) 也按它算; 群与域的三态菜单在 `ui/NotifySheet.kt`, 写 `PUT /me/notify`。
- 铃铛 (#270): 首页右岛弹层 `ui/bus/DockSheets.kt` 的 `BellSheet` 顶部 `KitTabs` 协作 | 数据; 分道, 数据道分组置顶与角标只调 `proto/Lane.kt` (`laneOf` `dataGroups` `bellCount`, 与协议 `protocol/src/v1/lane.ts` 同表, 单测 `LaneTest`); 协作道是 `ui/bus/NeedMe.kt` 的 `Need`, 数据道 (#431, 对齐 Web #430) 先是来源小看板: 每个数据来源一行 `SourceLine` (主机, 非主机指标, CF, GitHub, 插件空间, `app.page` 界面; 没有告警也列, 有告警置顶, 没数据写未上报), 规则在 `proto/DataStrip*.kt` (与 Web `data-strip*.ts` 同阈值, 单测 `DataStripTest` 同 `data-strip.check.ts` 输入), 来源在弹层打开时由 `ui/bus/BellSources.kt` 各取一次, 只在不属于项目时列全部来源; 下面是未处理事件 (`ui/bus/BellData.kt`, 一条一张 `DataCard`, 点开算确认); 标签数是有告警的来源行数; 截图 `AppShotsTest` 的 05-bell-sheet / 05-bell-data, `BellDataShotTest` 有告警 / 无告警 x 两张壁纸。
- 接入向导的默认任务与接入语任务段标记 (#313 P2) 来自 `GET /api/v1/client-prompts`: 解码与提示判断 `proto/ClientPrompts.kt`, 进程内缓存 `ui/agents/ClientPromptsState.kt`; 安卓不存副本, 截图 `AppShotsInnerTest` 的 33 / 34。
- 提示词页 (#489, 只有主账号, 只读, 对齐 Web `#/me/prompts`): 我 → 管理 → 提示词, `ui/settings/PromptsPage.kt`; 数据 `GET /api/v1/prompts` 进 `ui/settings/PromptsState.kt`, `prompts` 帧 (`ServerFrame.Prompts`) 按 id 换掉那一条; 解码与分组在 `proto/Prompts.kt` (组名照服务端给的, 顺序按第一次出现, 单测 `PromptsTest`); 改写只在 Web; 截图 `AppShotsInnerTest` 的 35 / 36。
- 三种 Agent (#399 #436 #534, 与 Web `ui/chat/agent-kinds.ts` 同词): 本地 Agent (成员电脑上的 Codex 等, 外接令牌) / 云 Agent · 用户触发 (外接令牌) / 云 Agent · 定时巡群 (群主用群密钥, 原 "群 Agent"); 种类表 (名字, tab, 一行说明, 凭据, 权限上限) 与产品 `CtxProduct` 照协议 `agent-kinds.ts` 移植在 `proto/AgentKinds.kt`, 消息标 "本地 Agent · 谁的" / "云 Agent · 谁的", 页头在读行, 群资料 "我的本地 Agent" 说明也在这里 (单测 `AgentKindsTest` 逐字核对协议); `Constants.CLOUD_AGENT` 与 `ui/ctx` 的 `CTX_TAG` 引它。令牌页仍叫 "外接令牌"。接入 Agent 只有群资料成员横排末尾的 + (`groupinfo/GiParts.kt` `AddTile`: 邀请成员 / 接入本地 Agent / 接入云 Agent) → `groupinfo/AgentConnect.kt` (本地选产品与名字, 云 Agent `KitTabs` 用户触发 | 定时巡群, 定时巡群的表单 `agents/PollForm.kt`) → 一句话结果 `ctx/CtxIssued.kt` (只有 "严格按照 <url> 把我配置" 与复制); 截图 `AppShotsCtxTest` 41 / 42, `AppShotsInnerTest` 33。@ 选择分组同 Web `mention-groups.ts` (全体无组头, 云 Agent 备注 "群主接入", 本地 Agent 备注只写 "谁 颁发", 成员按工作区 (一人多工作区各出现一次) + "其他成员", 工作区没取到时成员一组, 每组最多 6 个) 在 `proto/MentionGroups.kt` (单测也在 `AgentKindsTest`), 工作区成员在 @ 第一次弹出时取 (`ui/chat/MentionWorkspaces.kt`)。
- 会话内未读 (#399, 同 Web #408): 打开群按打开前的已读位置 (本机与群资料较大者, `ChatGroups.opened`) 停在第一条未读, 上方 "以下为新消息"; 未读开头不在本地时停在底部, 右上 "n 条未读" (页前条数由服务端按已读位置数, 同 Web #445 `unreadAfter`, 回来前先用本机库数; 数到上限带 +), 点了往前取页 (最多 10 页) 再跳; 深链接 (`openAt`) 优先。纯逻辑 `proto/Unread.kt` (单测 `UnreadTest`, 同 Web `unread.check.ts`), App 侧 `ui/chat/UnreadLanding.kt`; 组件库 `ChatRoomState.unreadLine` / `unreadAbove` / `land`, 右下浮条离底时 "回到最新", 有别人的新消息时 "n 条新消息" (`ChatUnreadTest`); 截图 `AppShotsTest` 04-group-unread / 04-group-unread-above。
- 外接令牌对齐 Web (#474): 群顶状态行本地 Agent 写 "处理中", 人写 "正在输入" (`proto/PresenceLine.kt`, 同 Web `bot-presence.ts` `typingLine`, 单测 `PresenceLineTest`); 主人在 我 → 外接令牌 令牌页签底部改实例设置 `ctxIssuerPrefix` / `ctxTtlDays` (`ui/ctx/CtxInstanceBlock.kt`, 读法 `proto/CtxInstance.kt` 同服务端, 单测 `CtxInstanceTest`); 群资料 "本地 Agent" 段 (`ui/ctx/CtxGroup.kt`) 第一行是说明, 下面列本群在读的; 颁发只在群成员的 + (#534), 我 → 外接令牌 不能颁发。
- 插件界面 (plugin-view, #209) 的通用渲染在组件库 `PluginView*.kt` (只做节点 -> Kit 件映射), App 只负责取数与动作 (`app/.../ui/pview/`)。插件专属界面不写在安卓里, 缺组件就在协议 `protocol/src/v1/plugin-view.ts` 加通用组件, 两端一起加。
- 插槽宿主 (#214, `protocol/src/v1/ui-slots.ts`) 在 `app/.../ui/pview/PluginSlot.kt`, 宿主画外框, 插件只给内容树。两个接口分开用: 挂载清单 `GET plugin-contrib/mounts` (只有声明, 不渲染界面; `PluginMounts.cache`, 随 `PluginContrib` 加载 / 刷新 / 清掉, 读用 `rememberMounts(slot)`) 用来列入口与选卡片; 要画的界面走批量接口 `GET plugin-slot/{slot}` (`rememberSlot`, 带 ETag, `plugin=` 只要一个插件, `only=` 只要这几项挂载, 插件更新时重取, 页面不可见不取)。每处只留一层轮询。
  - `app.page`: 我的 → 插件 顶上 "插件页面" 一组从挂载清单来, 点进 `KitPage` 子页 (`PluginSlotPage`, 没给图标是品牌字标) 才单取那一个界面 `plugin-view/{插件}/{界面}?slot=app.page&ctx={"path":子路径}` (子路径空时不带 ctx); 子页状态 (挂载, 插件, 子路径) 在 `PluginsPage` 里 + `BackHandler`。深链 / 通知用 `PluginPageNav.open(挂载, 子路径, 插件)` 或 `PluginPageNav.parse("plugins/<插件>/<挂载>/<子路径>")`, 切到插件页由调用方负责。
  - `plugin.detail`: 插件详情页选项下方, 批量接口带 `plugin=`, 每个挂载一段 `KitFold`; 下面是 "界面诊断" 折叠段 (`ViewDiag.kt`, `GET plugin-view-diag/{插件}`, 只给主账号, 有内容才显示, 错误 danger 色, 告警次要色)。
  - `overview.card`: 总览内置区块之后的 "插件卡片" 区 (`OverviewCards.kt`), 没有挂载时整区不显示; 右上 "添加卡片" 打开底部抽屉 `ActionSheet` 勾选, 勾选的挂载 id 存本机偏好 (`OverviewCardPrefs`), 只用批量接口 `only=` 取勾选的几张。轮询只在批量接口这一层 (`slotPollSec`: 界面 `refresh.everySec` 的最小值, 不低于 60 秒, 都没写就不轮询), 卡片自己不轮询, 不在前台不轮询。
  - 跳转目标 (提醒直达): `link/NavTarget.kt` (与 Web / 服务端同形 `{"to":"chat"|"plugin"|"agent-gui"|"url",..}`, `NavCodec.parse` / `parseHref` 反解 `data.url`) + `link/NavRouter.kt`; 通知 Intent 带 `EXTRA_NAV`, `MainActivity.handleLink` -> `NavRouter.open`, 外壳 `ui/NavDispatch.kt` 切页 (插件: app.page 挂载优先, 否则空间 `widgets:<插件>`, 否则总览), path 交给插件界面 `registerNavHandler(插件)` (未就绪先挂着); 聊天气泡 `Msg.nav` 有值时显示 "打开"。
  - `host.detail`: 资源站主机详情 (`ui/res/ResHostPage.kt`) 的 "插件" 分段, `PluginSlotBlocks(SLOT_HOST_DETAIL, views, mapOf(SLOT_CTX_HOST to id))`。
- 一键更新全部探针 (#488 #519, 对齐 Web `ProbeUpdateBar` / `core/probe-updates.ts`, 只给主账号): 资源站主机区顶上 `ui/res/ProbeUpdateBar.kt`, 状态 `MetricsState.run`, 收起 `MetricsState.hideBar` (按 `UpdOffer.key` / `UpdRun.key`, 进行中收起后结果再出现); 提示态 `UpdOffer` 分 可一键更新 / 离线 / 早期探针 三组点名, 主机名一律 `hostLabel` (与主机卡同写法), 主机卡小标 `ProbeHost.mark`; 更新探针与自动更新入口只给主账号; 发更新与重试在 `MetricsPage` (`POST probes/{id}/update`, 单台 "更新探针" 也走同一份进度); `probe_update_status` 帧的解码, 每台阶段, 整体进度, 超时与 `PROBE_VERSION` 在 `proto/ProbeUpdates.kt` (单测 `ProbeUpdatesTest` 核对协议常量); 批量时阶段只在提示条上, 单台才弹 Capsule; 截图 `AppShotsResTest` 的 res-07 到 res-12 (提示, 进行, 完成, 长按菜单, 单台, 非主账号)。

## 界面只用这些组件 (硬性)

| 用途 | 组件 | 文件 |
| --- | --- | --- |
| 页面与插件渲染 (首选) | AIOA Kit: `KitPage` `KitBackdrop` `KitBrandMark` `KitBlock` `KitFold` `KitTabs` `KitStats` `KitFacts` `KitRowGroup` `KitRow` (`KitRow.kt`) `KitTree` `KitNotice` `KitQuiet` `KitSteps` `KitActions` `KitForm` `KitText` `KitTable` `KitMedia` `KitLink` (目录 `protocol/src/v1/ui-kit.ts`, 两端同名; 参数类型 `KitTone` `KitFact` `KitStat` `KitTag` `KitTab` `KitButton` `KitField` `KitNode`); `KitBackdrop` 只在 `KitPage` 页头 | `AioaKit.kt`, `AioaKitMore.kt`, `AioaKitBrand.kt`, `AioaKitTypes.kt` |
| 主题与令牌 | `AioaTheme`, `Aioa.colors` / `Aioa.metrics` / `Aioa.tokens` (深色主色 = `accent`, 第三色 `tertiary`; 安卓 12+ 由 `Appearance.dynamic` = `DynamicPalette` 跟系统 Monet); 形状 / 尺寸 / 动效 `AioaShape` / `AioaSize` / `AioaMotion` (规范 `docs/design/ui-spec/android-components.md`, 不再写数字圆角); 默认主题 `Minimal`, 色板 `Graphite` / `MatColor` / `LiuliColor`, 语义令牌 `ThemeToken`, 取色 `Aioa.colors[token]`, 语气 `KitTone` (tone 表, 与 Web 同表, #499) 与主题插件旧名表 `THEME_LEGACY` 由 `design/theme.json` 生成 (`pnpm run gen:theme`, #230), 端内不另写 `KitTone`; `Tokens.kt` `Liuli.kt` `ChartPalette.kt` 不写色值也不直接取 `HxUi` (`pnpm run check:theme` 守); 主题插件 `ThemeOverride.of` 经 `paletteTokens` 展开 (契约 1.1 语义令牌名直接用, 1.0 旧名经 `THEME_LEGACY`, `surface` = 卡片 + 浮层, 同 Web), 合成顺序 `themed` 与协议 `composeTheme` 读同一份用例 `protocol/fixtures/theme/compose.json` (`ThemeComposeTest`) | `Tokens.kt`, `ThemeTokens.kt`, `Spec.kt` |
| 文字 | `Text` (单行, 等宽数字), `Paragraph` (多行) | `Card.kt`, `States.kt` |
| 图标 | `Icon(name, tint, size)` (lucide 名) | `Icons.kt`, `LucideIcons.kt` |
| 分组列表 (外框) | `HomeSection` (小标题 + 一组), `ListGroup` (只要那张圆角板), `SectionTitle`, `Hairline` (分隔线, 缩进用 padding), `Glyph` / `GlyphBox`; 行一律用下一行的 `KitRow`, `HomeRow` 只剩转给 KitRow 的旧名 (画廊与截图在用, 新代码不用) | `HomeBlocks.kt` |
| 来源行 (单行小看板, 铃铛数据道) | `SourceLine` + `SourceFig` (状态点, 图标, 名字 15 / 多久前 12, 至多 3 个重点数字 (值 13 等宽 / 标签 11), 实线走势 `MiniSpark(plain = true)`, 告警数 `CountChip`; 有告警时下面一行说明, 推断的前面 `SoftTag` "推断"), 放在 `MetaGroup` 里 | `SourceLine.kt` |
| 列表行与设置项 (唯一一种行, #535, `docs/design/ui-spec/patterns/list-row.md`) | `KitRow` (40 玻璃图标块 `lead` + 标题 15 / 灰次行 12 `sub` `subLines` + 右侧 `value` 15 / `status` 12 + `tags`, 尾部 `end` (开关, `MetaChevron`), `onClick` / `onLong`, 就地展开 `open` + `detail`, 常驻下方 `below`, 行间不画线, `pressTint` 按下铺主色圆角块), `KitRowGroup` (一组的板), `GlassGlyph` / `GlassBox` (40 图标块与底座); App 页面不另写 `XxxRow` 拼 Row (`tools/check-list-row.ts` 守, 存量在它的 `ANDROID_ALLOW`) | `KitRow.kt` |
| 卡片 | `Card`, `CardHeader`, `StatCard`, `Panel`, `StatTile` (一格数字, 图标可空, `valueColor` 给语义色); 数据卡 `DataCard` (refs/grok-cards.png: 头行图标 + 名称, 右上范围单位, 读数 22 按 `DataTone` (Ok / Warn / Critical / Neutral, `dataToneOf` 按阈值) 上语义色, 变化胶囊只在坏事时给警示色, 说明行, 右侧或 `chartBelow` 下方语义图表, `loading` 骨架 / `empty` 空态); 活动卡件 `BigReadout` `TickMeter` `TickLegend` `Readouts` (refs/activity-card.png: 分段刻度条按来源分色, 等宽读数行; 读数要分状态时 `BigReadout(sizeSp = DATA_VALUE_SP, tone = ..)` 同数据卡上色, 细格 `TickMeter(gap = STATUS_GAP)` 同状态格密度) | `Card.kt`, `HomeCharts.kt`, `HomeBlocks.kt`, `DataCard.kt`, `TickMeter.kt` |
| 按钮 | `HxButton` (variant / size 同 HX-UI, `loading` 保留文字转圈, 每屏一个 Default); `Chip` (可点的筛选, 选择; 可带 `icon`); `PillButton` 只是 `TaskCard` 选项的小号 `HxButton` | `HxButton.kt`, `Controls.kt`, `TaskCard.kt` |
| 输入框 | `Field` (标签在上, 浅底, 高 48, 字 16, 错误在下; 单行与多行) | `Field.kt` |
| 等待 | `Spinner`, `DelayedSpinner` (200ms 后出现, 至少留 300ms); 内容加载用 `Skeleton` | `Spinner.kt` |
| 分页 (页内切换) | `Tabs` + `TabItem` (对齐 HX-UI Tabs; 页面与插件里的分页优先用 `KitTabs`, 如 Docker 详情) | `Tabs.kt` |
| 代码块 (只读) | `CodeBlock` (对齐 HX-UI CodeBlock: 标题栏文件名 + 语言, 行号, 不换行横滑, yaml 着色), 如 Docker 页的 compose 文件 | `CodeBlock.kt` |
| 聊天整页 | `ChatRoom` (数据 `ChatRoomState`, 动作 `ChatRoomHandler`; 插槽 banner / empty / composerTop / bottom / body), 气泡里的内容块 `ChatToolCard` (工具调用, `ChatToolState`) 与 `ChatNote` (语义色提示行); 群聊与云 Agent 都只写适配层 (`app/.../ui/chat/GroupRoom*.kt`, `ui/cloudagent/CaRoom.kt`), 不再写 App 私有的聊天件。接入见 `docs/design/ui-spec/chat.md` 第 8 节。气泡是琉璃的 (v9 第二步, #260): 连发分组 `ChatGroup` / `chatGroups` / `chatDividers`, 头像与名字同在组首 (头像贴顶, 名字与标签在它右边), 外形 `LiuliBubbleShape` (圆角 + 顶部尾巴) / `LiuliBubbleClip`, 配色 `liuliChatColors`, 级联入场 `liuliMsgEnter`, 正文行内 Markdown 与 @ `LiuliText` + `parseInline` (剧透按住显示, 点一下保持), 输入区是琉璃浮动输入卡 + 从 + 向上弹出的竖排 "更多" 菜单 (layout.css); 单聊 `ChatRoomState.names = false` 不写名字 | `ChatRoom.kt`, `ChatModel.kt`, `ChatThread.kt`, `ChatBubble.kt`, `ChatComposer.kt`, `ChatContent.kt`, `Orbit.kt`, `LiuliChat.kt`, `LiuliInline.kt` |
| 会话里的 Agent (布局 v2 S04 / S05) | `ChatContextBar` + `ChatContextItem` (上下文条: 可读范围, 处理游标, 待处理), `ChatWorkRail` + `ChatRail` (工作轨: 谁在做什么, 进度), `ChatApprovalCard` + `ChatApproval` / `ApprovalOption` / `ApprovalRisk` (审批卡: 命令全文, 目标, 理由, 范围, 风险; 主键 "批准一次", 更大范围在 ⋯ 里且二次确认), `AgentBench` + `AgentBenchData` (工作台整屏: 读数, 计划 / 过程 / 改动, 当前工具调用井); 输入坞芯片 `ComposerChip` (`ChatRoomState.chips` / `chipNote`); 井底 `Modifier.wellSkin`; 画廊 `AgentWorkDemo.kt` | `ChatAgentBars.kt`, `ChatApproval.kt`, `AgentBench.kt`, `ChatComposer.kt` |
| 确认 | `ConfirmDialog` + `ConfirmTone` (对齐 HX-UI ConfirmDialog; `onConfirm` 可挂起, 失败留在框里), 二次确认不再用 material3 `AlertDialog` | `ConfirmDialog.kt` |
| 弹出物 (琉璃, #281) | 对话框卡 `GlassDialog` (内容自排; `AlertDialog` 与 `ConfirmDialog` 都套它), 下拉 / 长按菜单 `GlassMenu` + `GlassMenuItem` / `GlassMenuDivider` (替代 material3 `DropdownMenu`, 放在锚点同一个父布局里), 同窗口浮层 `Modifier.overlayGlass`; 每类弹出物用哪一档材质只在 `OverlayTier` (对话框 Dialog 0.9, 抽屉与输入框 Heavy blur 40, toast Pill 0.82, 菜单 Standard), 数值只在 `Liuli.kt`; 页面不自己拼 popover / 描边 / 投影 | `Overlay.kt`, `Alert.kt`, `Sheet.kt`, `Field.kt`, `Capsule.kt` |
| 标签与计数 | `SoftTag`, `CountChip`, `Dot`, `LiveDot` | `HomeBlocks.kt`, `HomeShell.kt`, `Card.kt`, `HomeCharts.kt` |
| 开关, 进度 | `FlatSwitch`, `ProgressBar`, `ProgressLine`, `CheckBox` | `HomeBlocks.kt`, `TaskCard.kt` |
| 三态 | `StateBody` (加载 / 空 / 错误 / 过期), `Skeleton` | `States.kt`, `Card.kt` |
| 图表 | `Sparkline`, `LineChart`, `AreaChart`, `Ring`, `Meter`, `Heatmap`, `MixChart`, `ComboChart` (额度线 `limit`, 悬停读数 `tipLabel` / `tipValue`, 系列 `offset` / `dashed`, #215), `RadialBars`, 数据卡的语义图表 `TrendChart` (现在竖线, 计划虚线, 目标空心环, `ChartBand` 区间色块, avg 虚线, `ChartTick` 横轴) 与 `FocusBars` (只亮当前柱, 目标虚线), 状态格 `StatusCells` + `CellStatus` + `StatusLegend` (可用率 / 心跳, 一格一个时段, 按 正常 / 降级 / 宕机 / 无数据 上色; 网格 / 空轨 / 压暗 α 与琉璃上的对比度只从 `chartInk()` (`Liuli.kt`) 取), 数据卡家族补的 `HeatCells` + `HeatScale` (热力格与图例, 今天描圈), `StackBars` (堆叠柱, 只亮当前柱, `current = -1` 全亮; 图例 `legend`, 右轴三格, 叠线 `line`, 空态), `RingMeter` (分段环, 中间放 `BigNumber`), `MiniSpark` (迷你火花线), `RankBars` + `RankItem` (排行条: 名称 + 等宽数值 + 细刻度条, `unit`, 空态), 配色 `chartPalette()` / `hxPalette()`; 深色荧光画法 `neonStroke` / `neonFill` / `neonDot` / `neonArc` / `neonBar` (`docs/design/ui-spec/android-components.md` 第 5 节) | `Chart.kt`, `HomeCharts.kt`, `GhCharts.kt`, `ComboChart.kt`, `RadialCharts.kt`, `ChartPalette.kt`, `Neon.kt`, `DataCharts.kt`, `Charts2.kt`, `ChartsMisc.kt` |
| 布局 | `Adaptive` / `AdaptiveGrid` (按宽度排列), `AppScaffold`, `HomeShell` | `Adaptive.kt`, `Nav.kt`, `HomeShell.kt` |
| 手机外壳 (布局 v2 总线根, `docs/design/ui-spec/layouts-v2.md` §3; 手机首页已换成下一行的 v9 件, App 还在用 `TrayProgress` `OfflineStrip` `BusEmpty`) | `BusTopBar` (48, 只读连接状态 + 右上搜索钮 `onSearch`), `LensBar` + `BusLens` (镜头条), `BusDesk` + `BusKey` (总线台: 托盘层 + 平分整行的站键, 不放搜索 (主人 2026-12-03), 带背景源时 T4 玻璃), `TrayStrip` / `TrayHead` / `TrayProgress` / `NeedCount` (托盘, 唯一的强调色计数), `OfflineStrip`, `BusEmpty`; App 侧在 `app/.../ui/bus/` | `BusDesk.kt` |
| v9 项目首页 (琉璃, #255 #256) | `IslandDock` + `Island` / `IslandSpec` / `IslandSize` / `islandOffset` (灵动岛 dock: 中间宽的主岛 (左菜单图标 + 项目名) + 两个圆形小岛, 三块分开的琉璃胶囊), `IslandBadge`; 首页件 `HomeTopBar` (项目名, 上方小字 `overline` 写工作区, 左边 `lead` 是项目图标 `WsFace` (#411, 私聊不给) / 账号头像图, 没有时中性人形; App 侧 `rememberSelfPhoto`, 别处自己的头像用 `SelfAvatar`), `SearchCapsule` (搜索框, 高 48 圆角 10, 无右侧钮, 不描边), `ActivityFold` + `ActivityItem` (进行中折叠条, 默认收起); 会话行 `ConvRow` + `ConvLine` / `PinFold` / `PinPos` (头像 40, 一律圆形; 名 14 / 摘要 12 / 时间 11; `selected` 选中实底; 状态照琉璃 lists.css; `ConvList.kt`); 头像 `KitAvatar(seed, size, face: Face)` / `FaceGlyph` / `PlaceGlyph` (`KitAvatar.kt`; `Face` 必填: `Person` / `Agent` / `Place` / `Other`; 看板娘 `MascotAvatar` / `mascotPainter` / `mascotIndex` 只给云 Agent 账号形象, 图在组件库 `composeResources/drawable/ca_avatar_*`), `BrandAvatar` + `AgentBrand` / `brandOf` (Agent 品牌, `AgentBrand.kt`), 不用通用机器人图标, 不画首字; 名字散列配色 `keyTint`; 切换项目弹层 `WorkspaceTree` + `WsTree` / `WsGroup` / `WsProject` / `WsTab` (项目页签是 工作区 → 项目 的树, #404: 工作区行 56 高 / 圆形图标 40 / 字 17, 项目行缩进 52 / 48 高 / 图标 28 / 字 15; 点工作区展开收起, 收起时只露 星标 + 当前 + 最近 3 个 (`wsFold`), 其余在 "更多" 后; 工作区 ⋯ / 长按 换图标与工作区设置 (`ui/bus/WorkspaceIcon.kt`, 项目设置的 "图标" 行用同一个弹层 `ProjectIconSheet`, #411); 工作区, 项目与域的图标都是 `WsFace` (协议 `icon` 的自选图 > `PlaceGlyph`, 全圆; 域在项目设置域行与首页域标题前); 域头像在项目设置域行 ⋯ 与首页域长按的 "换头像" 改, 同一个弹层 `DomainIconSheet` (#457); 换图标弹层 `WsIconPicker` + `WsIconChoice`; 星标只在项目行; 树由 `proto/ProjectTree.kt` 的 `switchTree` 从 `ProjectsView` 算, App 与截图共用) 与插件页签 `PluginSpaces` + `WsPlugin` (`WorkspaceTree.kt`); 琉璃控件 `LiuliSeg` `LiuliMenuItem` `LiuliBadge` `LiuliHeading` `LiuliStar` (`LiuliControls.kt`), 动效 `LiuliMotion` + `liuliCascade` / `liuliToolIn` / `liuliRise` / `liuliPress` / `liuliBounce` / `liuliToggle` (`LiuliMotion.kt`), `LocalLiuli` 下 `HxButton` / `Card` 用琉璃画法; 琉璃取色 `liuliSource` / `liuliPalette` / `LiuliPalette` / `animateLiuli`, 内置壁纸 `liuliDefaultWallpaper` (`LiuliPalette.kt`, `Appearance.liuli`); 弹层 `Sheet` (琉璃浮层, 圆角 14, 遮罩 0.32, pop-in; `rise = islandOffset(岛)` 时从岛升起) 与面 `SheetSurface`, 弹层件 `SheetHeader` `SheetLabel` `QuickMenu` + `QuickAction`; 材质 `Modifier.liuli(shape, LiuliWeight)` (一种材质, Standard / Pill / Heavy / Dialog / Search 只调 α 与模糊, 不描边, 亮壁纸上 α 由 `liuliFloor` 抬到主字 4.5:1, 模糊按 `cssBlur` 换算, 31 以下退化不透明) 与不模糊的薄涂 `liuliWash(shape, LiuliWeight)` (玻璃上的内嵌件; `LocalLiuli` 里 `Card` 与 `slab` 系容器 `ListGroup` `KitRowGroup` `KitBlock` `StatTile` 用它, `overlaySkin` 用 `liuli`) 与投影 `liuliShadow(shape, float, glow)` 与色值 `Liuli`; 取样源类型 `GlassBackdrop` (页面不 import Haze); 首页列表用 `glassBackdrop(壁纸源, CONTENT_LAYER)` 登记在壁纸的取样源上, 岛才看得见壁纸 + 列表; 减少动画 `LocalReduceMotion`; App 侧 `app/.../ui/bus/Dock.kt` `DockSheets.kt`; 画廊 "v9 项目 dock" | `IslandDock.kt`, `WorkspaceHome.kt`, `ConvList.kt`, `WorkspaceTree.kt`, `LiuliControls.kt`, `LiuliMotion.kt`, `AgentBrand.kt`, `LiuliPalette.kt`, `Liuli.kt`, `Sheet.kt` |
| 页面骨架 | `PageBar` (二级页顶栏, 与首页顶栏同几何: 56 高, `TopBarSquare` 返回, 标题左对齐, 右上 `TopBarRound` 或 `PageAction` 胶囊), `PageFrame` (顶栏 + 一列内容, 页边距 `PAGE_MARGIN`, 限宽 `PAGE_MAX`); App 的 `SettingsPageFrame` / `SubPage` / `FullPage` / `PageColumn` 都套它们, 新页面不再自己画页头; 琉璃页根 `LiuliPage` (下面的 Kit 件用琉璃画法, 有壁纸时页面登记在取样源 `CONTENT_LAYER` 上, 嵌套不重复登记; 设置类页面 `MeHost` / `SettingsPageFrame` / `GiPage` 用它) | `PageBar.kt`, `LiuliPage.kt` |
| 设置页的选择 (#340) | `MenuRow` (KitRow + 行下 `GlassMenu`, 右侧当前值与 ⇅), `CheckItem` (菜单单选 / 多选项, 右侧打勾), `TextDialog` (单字段对话框: 改名, 新建; 可带附加行, 失败留在框里), `PeoplePicker` + `PickPerson` / `filterPeople` (找人弹层内容: 搜索名字或用户名, 多选, 头像由调用方画, footer 放身份与确认); 设置页不平铺表单, 危险行用 `KitRow(titleColor = danger)` + `ConfirmDialog` | `SettingMenus.kt`, `MetaRow.kt` |
| 滑动操作 | `SwipeReveal` + `RevealAction` / `SwipeQuick` (左滑停在按钮处, 点了才执行; 右滑过阈值执行可撤销的快捷操作; 颜色由调用方给令牌色, 字与图标 `onAccent`); 会话行与域行的操作由 `proto/RowActions.kt` 按身份算 (#359), App 侧 `ui/bus/RowActs.kt` | `SwipeReveal.kt` |
| 点按 | `Modifier.pressable` (带回弹), `Modifier.pointerTap` (列表行, 不回弹) | `Card.kt`, `HomeSidebar.kt` |

禁止 (有上面的组件时):

- 头像 (硬性, #394 #462 #469): 人, 群, Agent 一律 kit `KitAvatar`, 画什么由必填的 `Face` 说明 (`Person` 人 / `Agent` / `Place` 群与工作区 / 项目 / 域 / `Other` 非账号来源), 没有默认值; 人与认不出的 Agent 没图画 `FACE_GLYPH` (`FaceGlyph`), 群与工作区 / 项目 / 域画 `PlaceKind` 图形, 与协议 `ui-kit.ts` 同值; 不按哈希配吉祥物 (`MascotAvatar` / `avatarIndex` 只在云 Agent 账号形象), 不写首字, 不画别的人形 / 机器人 / 齿轮 / 文件夹图标。App 里画人只经 `ui/chat/Senders.kt` 的 `PersonFace(uid)` (别人) 与 `Avatars.kt` 的 `SelfAvatar` (自己): 只给 uid, 头像按账号取 (调用方手上的成员头像 > `Me.face` / 打开群时记下的 `AvatarIndex` > 按批问服务端 `GET users/faces`, `data/UserFaces.kt` + `proto/FaceAsk.kt`, #465; 换头像时服务端推 `chat_sync` topic=faces, `:link` 改 `AvatarIndex`, #468); `SenderFace` 遇到真人也交给它; 群与会话头像 `GroupAvatar` / `PlaceAvatar`。聊天室的 `ChatRoomHandler.avatar` 必须实现且非空, 每条消息 (含自己的) 由 App 给头像; 通知大图标 `NotifyFaces` 没图时先画同形的群图形 / 人形, 缺图的真人后台补问并下图 (共用磁盘缓存 `data/AvatarFiles.kt`), 补上后同一条静默重发 (`proto/FaceFill.kt`, #468)。截图测试的假真头像用 `samplePhoto(i)` (程序画的色块, 不是吉祥物)。

- 页面与插件渲染里自己画容器: `Modifier.border(...)` / `background(...)` + `RoundedCornerShape(数字.dp)` 拼出来的卡片, 行, 标签, 按钮。要列表用 `KitRowGroup` + `KitRow`, 要卡片用 `Card`。
- 写死颜色 `Color(0x...)` 与字号 `fontSize = 数字.sp`; 颜色一律取 `Aioa.colors` 的令牌名 (语义色 `success` / `warning` / `danger`), 字号走 `Text` 的 `sizeSp` 档位 (11 / 12 / 13 / 15 / 17 / 22 / 28)。
- `ui/` 与页面里用 material3 的 `AlertDialog` `ModalBottomSheet` `DropdownMenu` `Toast` (见 `docs/design/ui-spec/README.md` 第 6 节); App 里的存量按 issue 清单分批迁。
- 直接用 foundation 的 `BasicText`; 用 `Text` / `Paragraph`。输入框用 `Field`, 不再新写 `BasicTextField` / `OutlinedTextField`; 存量按 #230 分批迁。
- 还没迁走的 material3 件由 App 根上的 `AioaMaterial` (`app/.../ui/MaterialSkin.kt`) 按同一规范换皮, 不在页面里单独传颜色或形状。
- 布局用的 `Row` / `Column` / `Box` / `Spacer`, `padding`, `weight`, 间距 (4 / 8 / 12 / 16 / 24) 可以直接写, 它们不是视觉样式。

## 规则 → 谁在守

| 规则 | 谁在守 |
| --- | --- |
| `KitAvatar` 必须说明画什么, 漏传不能等于 "画人形" (#469) | 类型: `KitAvatar(seed, size, face: Face)` 没有默认值; 头像核对 (`tools/check-avatars.ts`, `pnpm run check:kit`, CI `头像核对` / `安卓构建`) 报 "KitAvatar(..) 没给 Face" |
| App 里画人只经 `PersonFace(uid)` / `SelfAvatar`, 按 uid 取账号头像 (#469) | 头像核对: `app/src` 里 `Face.Person(` 只许在 `ui/chat/Senders.kt` / `Avatars.kt`, 报错写明改用哪个 |
| 聊天室每条消息由 App 给头像, 含自己的 (#462 #469) | 类型: `ChatRoomHandler.avatar` 无默认实现且返回非空; 测试 `HomeAvatarTest` "聊天室里自己和别人的消息都画账号头像" |
| 有账号头像画头像, 没设才画中性人形 (#462) | 测试 `HomeAvatarTest` "人有账号头像画头像_没设才画人形" |
| 兜底图形两端同值, 不按哈希配吉祥物, 不写首字 (#394 #457 #462) | 头像核对 (glyphParity, 吉祥物与首字规则), `HomeAvatarTest` |
| 截图假头像不用吉祥物冒充真头像 (#469) | 截图测试只用 `samplePhoto`; 头像核对的吉祥物规则 |

## 琉璃 (硬性)

- 琉璃 = qqnt-liuli-theme main 分支 1:1 (用户 2026-12-04: "直接用他们的"), 规范 `docs/design/ui-spec/liuli.md`。以主题的有效规则为准: 后加载的 `layout.css` / `lists.css` 覆盖 `liuli.css` / `input-bar.css` 的旧配方, 旧配方不抄。改琉璃件先在主题里找到对应规则与行号, 写进注释。
- 材质比主题通透 (用户 2026-12-04 "感觉可以再透一点"): 底 α 0.34 (主题 0.5), 胶囊 0.5 (主题 0.82), 对话框 0.74, 搜索 0.78, 饱和 1.8; 亮壁纸由 `liuliFloor` 自动加厚, `LiuliContrastTest` 守字的对比度。偏离表见 `docs/design/ui-spec/liuli.md` 第 5 节。要再调透明度只改 `Liuli.kt` 里的底与档差, 别按页面加数。
- 材质只有一处 (#281): α, 模糊, 饱和, 薄涂与遮罩的数字只写在 `Liuli.kt` (`LiuliWeight` 档 + `Liuli` 常量), `Modifier.glass` / `aioaOverlay` 也经它; 页面只用 Kit 件或 `Modifier.liuli` / `liuliWash` 选档。`pnpm run check:kit` 的琉璃守卫: app / gallery 里直接用 Haze, `background(色.copy(alpha))`, material3 容器 (Surface Card AlertDialog ModalBottomSheet DropdownMenu ...), `Color(0x...)` 都报错, 存量见 `docs/design/ui-spec/liuli-audit.md`。
- 只做暗色, 不做亮色; 设置项写死主题默认值。
- 无光条 (未读左缘光条不做)。品牌微光 (0 0 10 brand 0.15) 只照主题出现在停靠卡, 浮层, 未读角标, 选中行与输入卡聚焦, 别处不加; 胶囊 (岛) 只有 `--ll-shadow`。
- 主题比触控规范小的行 (菜单 34, 分段 26) 保留 48 / 32。

## 界面改动 (硬性, #336)

- 动手前读 `docs/design/ui-spec/` 的 `visual-principles.md` (一屏层级), `material.md` (表面档位), `presence.md` 与 `motion.md` (动效), `layouts-v2.md` (§2.5 返回表, §10 盲审记录), 两端组件见 `docs/design/ui-kit.md`。需求只列了字段时, 交互照这些规范定, 不照字段一一画输入框。
- 设置与管理页: 分组行 (`KitRow`) 只显示当前值, 点开用弹层改, 选项用菜单 (`GlassMenu`); 加人是组标题的 + → 弹层里的全员名称搜索选择器 → 菜单选身份; 删除是底部一行带二次确认。不平铺表单, 不在页面上并排放输入框, 分段钮和保存键。
- 截图假数据照需求里的例子造 (如工作区 HX-OA → 项目 产品组 / 开发组 / 测试组), 不沿用旧页面的会话表。项目之间绝对隔离: 进了项目, 页面只出现本项目的域与群; 私聊, Agent 单聊, 别的项目的群, 全局 "进行中" 与跨项目的汇总行 ("总线", "全部") 都不出现在项目里。
- 界面 PR CI 绿后, 交给另一个 agent 盲审: 只给截图, 上面的规范和需求原话, 不给 PR 说明与代码; 致命与主要意见清零才合。盲审按 skill `.agents/skills/hx-aioa-ixd-review` 对照主流 IM, 结果作为 `## 交互评审` 评论发在 PR 上, CI `ixd-gate` 没有它不准合 (#502)。用户给的自动合并授权不跳过盲审; 需求写了 "合并前等用户看图" 的, 盲审过了也等用户。

## 缺组件时

1. 先看上表与画廊里有没有能用的 (加一个可选参数通常就够, 如 `KitRow.subLines`, `StatTile.valueColor`), 改了默认值不变, 老调用方不受影响。
2. 确实没有: 在 `ui/` 加一个通用组件 (列表行不加新件, 给 `KitRow` 加可选参数, #535) (文件头一行写它对齐 HX-UI 的哪个件), 只用令牌; 加进画廊 (`gallery/`) 与截图测试, 再给页面用; 同一个提交在上表登记一行。
3. 不在 App 页面里写一次性的私有替代品。

## 插件界面 (plugin-view) 的排法

渲染器只做节点 -> Kit 件映射, 不自己拼容器: `section` -> `KitBlock` (`fold: true` -> `KitFold`), `stats` -> `KitStats`, `kv` -> `KitFacts`, `list` -> `KitRowGroup` + `KitRow`, `tree` -> `KitTree`, `banner` -> `KitNotice`, `empty` -> `KitQuiet`, `progress` -> `KitSteps`, `actions` -> `KitActions`, `form` -> `KitForm`, `text` -> `KitText`, `table` -> `KitTable`, `image` -> `KitMedia`, `link` -> `KitLink`, `tabs` -> `KitTabs` (选中页按页 id 记在本机)。

- 只给关键信息: 列表行收起时是名称, 次行 (`note`, 没有 note 才 `subtitle`), 行的 `facts` (1.1, 次行下 "标签 值" 横排小字), 右侧当前值与标签; 走势, 变化, 来源, 详情, 报价链接, 开关与操作都在点开后。
- 树: 每个顶层组一张卡, 组头是一行 (汇总 facts 在次行), 子组与行接在同一张卡里缩进。
- `KitStats` 数字中性色, 语义色只点在说明前的圆点上; 按钮 danger -> Destructive, primary -> Default, 其余 Secondary, 行内 Sm。
- `KitNotice` 是中性卡片, 语义色只在图标与标题上; 不出现发光, 渐变色块, 多色装饰。

## 验证

在 `client/android` 下 (需要 JDK 17):

```bash
JAVA_HOME=/usr/lib/jvm/java-17-openjdk ./gradlew :ui:desktopTest -PdesktopOnly=true                       # 组件库单测与截图测试
JAVA_HOME=/usr/lib/jvm/java-17-openjdk ./gradlew :ui:recordRoborazziDesktop -PdesktopOnly=true --tests '*PluginView*'   # 出图到 ui/build/outputs/roborazzi/
./gradlew :app:testDebugUnitTest                                                                        # 需要安卓 SDK, CI 出包前跑 (含 LayoutLintTest)
```

界面改动截亮暗两张手机宽度图自检; 插件界面与应用其它页面的并排对照图由 `PluginViewCompareTest` 出到 `ui/build/outputs/roborazzi/compare/`; Kit 件与页头背景亮暗各一张由 `AioaKitShotTest` 出到 `ui/build/outputs/roborazzi/kit/`, 画廊 "AIOA Kit" 页是同一组件。 App 主要页面 (首页 (只出深色, 铺内置壁纸并按壁纸取色), 进行中展开, 三个岛弹层 新建 / 切换项目 (项目与插件页签) / 需要我, 进入项目的首页, 群聊, 资源站, 主机详情, 参与者站, 我) 由 `AppShotsTest`, 非资源类内部页 (Agent, 云 Agent, 待办, 邮件, 群设置, CF 额度与调试图表, 搜索, 系统事件) 由 `AppShotsInnerTest` 按页面代码的排法用 kit 件复刻, 412x915 dp 亮暗各一张出到 `ui/build/outputs/roborazzi/app/` (页面结构改了同步 `AppPages*.kt`); CI "安卓构建" 的截图 job 装了 Noto Sans CJK, 产物 `app-shots-<run 号>` 与 `screenshots-<run 号>`, 拉取: `gh run download <run id> -n app-shots-<run 号> -D <目录>`。本机截图没有中文字体也会画成方块, 先装 `fonts-noto-cjk`。`:app` 要安卓 SDK: 没有 `local.properties` 时给环境变量 `ANDROID_HOME`。
