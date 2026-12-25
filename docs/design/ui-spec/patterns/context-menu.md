# 模式: 长按与右键菜单 (#535 #536)

什么时候读: 给消息, 会话, 域, 成员, 文件, 主机, 仓库, 插件等列表项加或改操作菜单; 写任何 `onContextMenu`, 长按, 行尾 ⋯。总原则见 [README.md](README.md)。

## 1. 一条规则

一种对象, 一份菜单项, 一个菜单件。

- 菜单只用 `KitMenu` 画 (Web 与安卓同名), 页面不自己挂 HX-UI `ContextMenu`, 指针锚点上的 `DropdownMenu`, 安卓 `GlassMenu` / `DropMenu`。
- 菜单项是数据 (`KitMenuItem` 数组), 每种对象一个函数或钩子产出, 在哪一页打开都是这一份; 不在两处各写一套 JSX。
- 打开方式只看端, 不看页面:

| 端 | 打开 | 位置 |
| --- | --- | --- |
| Web | 右键 | 鼠标处 |
| Web | 行尾 ⋯ (悬停才露, 触屏常显) | 贴着按钮下沿 |
| 安卓 | 长按 | 贴着这一行 (放不下翻到上方) |
| 安卓 | 行尾 ⋯ (只有设置页那种行才放) | 贴着这一行右对齐 |

- 右键与 ⋯ (安卓长按与 ⋯) 打开的是同一份菜单项, 不许 ⋯ 少几项或多几项。
- 菜单不放 "去设置里改" 的跳转来替代就地操作; 能就地改的 (置顶, 提醒, 标签, 身份) 直接在菜单里改。
- 多选中右键 / 长按只切换选中, 不开菜单 (消息行已是这样)。

## 2. 条目怎么排

1. 最常用的在最上面 (打开, 置顶, 标为已读)。
2. 就地改的状态用子菜单或勾选项 (提醒三态, 标签, 身份), 当前值写在条目里 ("提醒 · 默认")。
3. 复制类 (复制群号, 复制链接, 复制路径) 一组。
4. 改名, 移动 一组。
5. 危险项 (删除, 退出, 移出) 永远最后, 红字, 点了再弹 `ConfirmDialog` 确认。
- 用分组线 (`"sep"` / `KitMenuItem.Sep`) 隔组; 不满足条件的条目用 `hidden` 藏掉, 不要灰着摆着 (正在进行中的才 `disabled`)。藏掉后落在头尾或连着的分组线由件自己去掉。
- 菜单顶上可放一行灰色标题 (对象名或 "已选 n 项"), 只在对象名不在眼前时放。
- 谁能看到哪项只看服务端给的权限 (`role`, `manage`, `canMention`), 不在客户端推断。

## 3. 组件

| | Web (`client/web/src/ui/kit/KitMenu.tsx`) | 安卓 (`kit/KitMenu.kt`) |
| --- | --- | --- |
| 菜单项 | `KitMenuItem`: `{ label, icon?, onSelect, danger?, hidden?, disabled?, checked?, hint?, shortcut? }` / 子菜单 `{ label, icon?, items }` / `"sep"` / `{ title }` | `KitMenuItem(label, icon?, danger, enabled, hidden, checked?, onClick)`, 分组线 `KitMenuItem.Sep` |
| 一页一个菜单 | `const menu = useKitMenu(className?)`; 行上 `onContextMenu={menu.open(items)}`, ⋯ 上 `onClick={menu.openFrom(items)}`, 页面里放一次 `{menu.node}`; `menu.shown` 给行保持高亮 | `KitMenuBox(items) { open -> 行.combinedClickable(onLongClick = open) }` |
| 受控 | `<KitMenu at={点或 null} onClose onClosed?><KitMenuItems items /></KitMenu>` (`onClosed`: 关完再跑, 焦点回行或就地改名) | `KitMenu(expanded, onDismiss, items, alignEnd)` |

- `items` 可以传函数, 打开时才算 (条目依赖当时状态时用它)。
- 选了一项先关菜单再执行; 要弹对话框的项直接设对话框状态。
- 图标 Web 用 lucide 组件 (或现成元素), 安卓用 lucide 名字 (`UI_ICONS` / `LucideIcons.kt`)。
- 勾选项两端同一个样子: 图标在左, 勾在右 (主色), 没勾时留同宽空位, 字不跳。

## 4. 各对象的菜单项 (唯一来源)

| 对象 | Web | 安卓 |
| --- | --- | --- |
| 会话 (群 / 单聊) | `chat-list/rows.tsx` `useChatMenu` (消息列表与侧栏 "最近" 共用) | `proto/RowActions.kt` `GroupFacts.menu()` |
| 域 | `chat-list/rows.tsx` `DomainRow` | `DomainFacts.menu()` |
| 消息 | `ui/MessageItem.tsx` 按 `chat/msg-perms.ts` | kit `ChatThread` 按 `GroupHandler.actions` |
| 群成员 | 群信息页成员段 | `chat/RoomMembers.kt` |
| 工作区 / 项目成员 | `ui/project/*` | `settings/WorkspaceSettings.kt`, `bus/ProjectSettings.kt` |
| 项目 / 工作区 (侧栏) | `shell/ProjectTree.tsx` | `bus/ProjectDomains.kt` (域) |
| 主机 | `resources/hostMenu.ts` + `hostActions.tsx` | `MetricsPage.kt` `hostMenu` |
| 仓库 / PR / issue | `kit/linkMenu.ts`, `resources/Github.tsx` (仓库详情) | `GithubRepoPage.kt` |
| 网盘文件 | `drive/DriveContext.tsx` | `drive/*` |
| 终端文件 | `term/FileMenu.tsx` (经 `TreeMenu`) | `term/TermFiles.kt` |
| Agent GUI 会话树 | `agent/gui/SidebarTree.tsx` (经 `TreeMenu`) | 只有 Web |
| 云 Agent 账号 | `cloudagent/AccountMenu.tsx` `accountMenu`; 编辑项 (重命名账号 / 移动到分组 / 新建分组) 是其中的 `accountEditItems`, 接入窗口 "接哪个账号" 的行右键只放这三项 (#741) | `cloudagent/CaBoardSheets.kt` |
| 插件 | `me/plugins/PluginMenu.tsx` | 插件页 |
| 群里的 Agent (群资料 Agent 行, 侧栏 Agent 状态行 #1507) | `chat/AgentList.tsx` `useAgentMenu` (Agent 状态行在 `shell/AgentBoard.tsx` 多一项 打开群 / 议题) | 群资料 Agent 行; 安卓没有 Agent 状态列表 |
| 信息流条目 | `chat/feed/feed-actions.tsx` | `feed/FeedMenu.kt` `feedMenu` |

两端同一种对象的条目应当一样 (只看服务端有没有接口), 差的写进下面迁移状态。

## 5. 主流做法 (对标)

- 微信 / QQ 安卓: 长按会话行, 在按下处弹浮层菜单 (置顶, 标为未读, 删除); 长按消息, 气泡上方横排菜单。电脑版右键与悬停 ⋯ 同一份。
- Telegram: 桌面右键在鼠标处; 手机长按弹菜单, 条目与桌面一致; 危险项红色放最后。
- 飞书 / Slack: 悬停露出快捷条, 末尾 "⋯ 更多" 与右键是同一份菜单; 设置项就地改 (通知, 置顶), 不跳设置页。
- 共同点: 一种对象一份菜单, 打开方式随端, 条目就地生效, 危险项最后且二次确认。

## 6. 和别的模式的边界

- 头像的点按 / 长按归图片模式 ([image.md](image.md), `KitAvatarEdit`): 长按头像 = 更换, 本模式不覆盖; 行的长按菜单里若有 "换头像", 调图片模式的 `saveFace`。
- 消息行的悬停快捷条 (回复, 复制, 转发) 是菜单的子集, 条目来自同一份 `RowAction`。
- 顶栏右上的 ⋯ (页面级操作) 不是对象菜单, 但同样用 `KitMenu` 画。

## 7. 守卫

`pnpm run check:kit` 跑 `tools/check-menus.ts`: Web 只有 `kit/KitMenu.tsx` 能引 `@hx/ui/ui/context-menu`, 不许指针锚点上的 `DropdownMenu`, 不许同一文件里右键打开受控 `DropdownMenu`; 安卓页面 (`app/src`) 不许直接 `GlassMenu(` / `DropMenu(`。存量表 `LEGACY` 已清空, 不许再加行。

## 8. 迁移状态

已迁 (Web):
- [x] `kit/PointMenu.tsx` 改名为 `kit/KitMenu.tsx` (`usePointMenu` → `useKitMenu`, `PointContext` → `KitMenu`), 加子菜单, ⋯ 贴按钮 `openFrom`, `shown`, `onClosed`, 快捷键; 原用户 `ProjectTree` `Sidebar` `overview/Server` `gh/Repos` `resources/Hosts` `resources/Github` `PluginMenu` 跟着改名
- [x] 会话行 + 侧栏 "最近": 指针锚点 `DropdownMenu` + JSX `RowMenu` → `useKitMenu` + `useChatMenu`; 提醒子菜单 `NotifySub` → `notifyItem`
- [x] 域行: 指针锚点 `DropdownMenu` → `useKitMenu`
- [x] 消息行 `ChatRow`: 右键一份 + ⋯ 一份 `DropdownMenu` → 同一个 `KitMenu`
- [x] 邮件行 `MailView`: 指针锚点 `DropdownMenu` → `useKitMenu`
- [x] 云 Agent 账号: `ContextMenu` + `DropdownMenu` 两套渲染 → `accountMenu` + `useKitMenu`
- [x] 网盘: 手写 `ContextMenuItem` → `KitMenuItems` 数据
- [x] Agent GUI 会话树与终端文件树: `TreeMenu` 指针锚点 `DropdownMenu` → 改成 `KitMenu` 的适配 (保留 t3code 的按 id 回调与焦点回行)
- [x] 消息头像右键 `chat/SenderCard.tsx`: 受控 `DropdownMenu` → `useKitMenu` (@TA, 私聊, 复制名字, Agent 设置); 换头像仍归图片模式

已迁 (安卓):
- [x] `app/.../LongMenu.kt` 的 `LongMenuBox` / `LongItem` 删掉, 换成 kit `KitMenuBox` / `KitMenuItem`: `res/ResTiles.kt` (钉住的工具, 主机砖), `GithubPage.kt`, `MetricsPage.kt`
- [x] `term/TermFiles.kt`, `chat/RoomMembers.kt`, `bus/ProjectDomains.kt`, `settings/WorkspaceSettings.kt` (成员, 待审批), `bus/ProjectSettings.kt`: `GlassMenu` → `KitMenu`
- [x] `groupinfo/GiParts.kt` (成员末尾 +), `settings/MarketSourcesPage.kt` (源与导入行 ⋯), `ChatGroupList.kt` (标签排右端 +, 不再挂在整页角上), `bus/TrayViews.kt` (稍后), `browser/BrowserScreen.kt` (⋯, 强制深色是勾选项), `browser/BrowserSitesScreen.kt` (站点行 ⋯, 退出登录放到最后): `GlassMenu` / `DropMenu` → `KitMenuBox`; 守卫 `LEGACY` 清空

迁移中 #535:
- [ ] 安卓会话行 / 域行长按是底部 `ActionSheet` (`ChatListSheets.kt`): 改成 `KitMenuBox` 贴行弹出, 条目仍取 `GroupFacts.menu()`
- [ ] 安卓云 Agent 账号 / 分组长按是底部单 (`CaBoardSheets.kt`): 同上
- [ ] 安卓消息长按 kit `ChatThread.kt` 的 `MessageMenu` (气泡上方浮层, 对标微信): 换成 `KitMenu` 画条目或在本文件登记为消息专用形态
- [ ] 会话菜单两端条目对齐 (以服务端接口为准): Web 还没有 群设置 / 移动群
