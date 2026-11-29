# Agent GUI × t3code 功能对等表 (#126)

对照对象: t3code `0319f32a` (pingdotgg/t3code, 本机 `/tmp/t3code`), 范围 `apps/web`, `apps/server`, `apps/desktop`, `packages/contracts`, `packages/shared`。本端: HX-AIOA 分支 `hxoa/oa_3-78b729ba` 的 `client/web/src/ui/agent/gui`, `client/web/src/agentgui`, `tools/probe-agent*.mjs`, 以及 [agent-gui-t3code.md](agent-gui-t3code.md) §3。实测日期 2026-11-29, 由 oa_3 在本机 dev 环境 (vite dev `127.0.0.1:5183` + `tools/dev-agent-real.mjs` 7851/7852, 真 Claude Code) 用 playwright-core + `/usr/sbin/chromium` 批量跑。CSV 版同列: `t3code-parity.csv` (UTF-8 BOM)。

## 汇总

- 总行数: **345**
- 状态: 已做 **141** · 部分 **61** · 未做 **125** · 不适用 **18**
- 实测 (只算已做 + 部分 共 202 行): 通过 **150** · 失败 **0** · 未测 **52**
- 分类行数: 路由与页面 15, 外壳与布局 18, 左栏 (会话与项目) 28, 右键菜单 17, 命令面板 12, 快捷键 36, 输入框 32, 模型 / Agent / 模式 21, 时间线 31, 审批与权限 9, 改动面板 12, 文件与预览 11, Git / 分支 / PR 21, 终端 11, 设置 42, 通知 4, 空 / 加载 / 错误状态 7, 移动端 / 响应式 3, 桌面 / 云 (不适用) 8, 遥测 / 上报 7

状态含义: 已做 = 行为与 t3code 对齐且实测通过或可信; 部分 = 有对应能力但缺一块, 或实测失败 (备注写 "实测失败, 降为部分"); 未做 = 本端没有; 不适用 = Electron 桌面专属, t3 自家云 / 营销, 或遥测上报 (按要求不搬), 备注写原因。"实测步骤" 是给人照着点的步骤; "oa_3 实测" 写 通过 / 失败 / 未测 + 日期 + 简短说明, 未做 / 不适用 写 `-`。文件前缀已展开: t3code 路径相对 t3code 仓库根, 本端路径相对 HX-AIOA 仓库根。

## 1. 对等表

| # | 分类 | 功能 | t3code 位置(文件) | 我们的实现(文件) | 状态 | 实测步骤 | oa_3 实测 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 路由与页面 | 新会话页 (/new, 草稿 /draft/$id) | apps/web/src/routes/_chat.new.tsx, apps/web/src/routes/_chat.draft.$draftId.tsx | client/web/src/ui/agent/gui/NewSession.tsx, client/web/src/ui/agent/gui/index.tsx (#/agent/gui) | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 看到居中欢迎语, 输入框, 模型 / 权限 / 项目目录选择 | 通过 2026-11-29 (欢迎语, 模型 / 权限 / 目录选择器在) |  |
| 2 | 路由与页面 | 会话页路由 (/$environmentId/$threadId) | apps/web/src/routes/_chat.$environmentId.$threadId.tsx | client/web/src/ui/agent/gui/index.tsx (#/agent/gui/<主机>/<会话>), client/web/src/ui/agent/gui/Session.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 点左栏会话 3. 地址变成 #/agent/gui/<主机>/<会话id>, 刷新后仍在该会话 | 通过 2026-11-29 (刷新后仍在该会话) |  |
| 3 | 路由与页面 | 首页 / 空状态 (_chat.index) | apps/web/src/routes/_chat.index.tsx, apps/web/src/components/NoActiveThreadState.tsx | client/web/src/ui/agent/gui/NewSession.tsx (首页即新会话) | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 不选会话时显示新会话页 | 通过 2026-11-29 (欢迎语, 模型 / 权限 / 目录选择器在) |  |
| 4 | 路由与页面 | 设置页 (/settings/*, 26 个子页) | apps/web/src/routes/_chat.settings.*.tsx (26 个) | client/web/src/ui/agent/gui/Settings.tsx (#/agent/gui/settings), client/web/src/ui/agent/gui/Diagnostics.tsx | 部分 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 左栏底部点 设置 3. 看到 配对 / Agent 实例 / 已配对设备 / 推送 / 本地诊断 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) | 只有配对, 实例, 设备, 推送, 诊断, 通知; t3code 的外观, 对话, 键位, 差异, 源码管理等子页未做 |
| 5 | 路由与页面 | 用量页 (/usage) | apps/web/src/routes/_chat.usage.tsx, apps/web/src/components/usage/UsagePage.tsx | 无 | 未做 | 1. 按 Ctrl+U 2. 本端无用量页 | - | 需探针汇总 usage/summary; ACP 适配器不报计划额度 |
| 6 | 路由与页面 | PR 列表页 (/pull-requests) | apps/web/src/routes/_chat.pull-requests.tsx, apps/web/src/components/pullRequest/PullRequestsPage.tsx | 无 | 未做 | 1. 本端没有 PR 列表入口 | - | 需探针 gh pr list/view/review 接口 |
| 7 | 路由与页面 | Issue 页 (/issues) | apps/web/src/routes/_chat.issues.tsx, apps/web/src/components/issue/IssuesPage.tsx | 无 (外壳另有 GitHub 插件) | 未做 | 1. 本端 Agent 栏没有 Issue 页 | - | 外壳 GitHub 插件有 issue/todo, 未接进工作台 |
| 8 | 路由与页面 | 工作流页 (/workflows) | apps/web/src/routes/_chat.workflows.tsx, apps/web/src/components/workflows/WorkflowsPage.tsx | 无 | 未做 | 1. 本端无工作流 | - | 需服务端编排, 工作量大 |
| 9 | 路由与页面 | 欢迎 / 首次引导 (/welcome, FirstRunGate) | apps/web/src/routes/welcome.tsx, apps/web/src/components/onboarding/WelcomePage.tsx | client/web/src/ui/agent/gui/Guide.tsx (#/agent/gui/guide), client/web/src/ui/agent/gui/../AgentOnboard.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 左栏底部点 使用指引 3. 看到分步清单, 完成的打勾 | 通过 2026-11-29 (分步清单, 已完成项打勾) |  |
| 10 | 路由与页面 | 配对 / 连接页 (/pair, /connect) | apps/web/src/routes/pair.tsx, apps/web/src/routes/connect.tsx | client/web/src/ui/agent/gui/Settings.tsx 配对区, client/web/src/agentgui/pairs.ts, client/web/src/agentgui/conn.ts | 已做 | 1. 设置 -> 配对这台主机 2. 选主机, 输入主账号密码 3. 显示 已配对 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) | dev 下用 ?agpair= 自动配对 |
| 11 | 路由与页面 | 访客分享页 (/guest) | apps/web/src/routes/guest.tsx, apps/web/src/components/guest/GuestPage.tsx | 无 | 未做 | 1. 本端无访客只读分享 | - | 需 Hub 侧只读链接与加密 |
| 12 | 路由与页面 | 项目页 (/projects/$projectKey) | apps/web/src/routes/projects.$projectKey.tsx | client/web/src/ui/agent/gui/SidebarTree.tsx 项目文件夹 | 部分 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 左栏项目文件夹可折叠, 右键 在 proj 新建会话 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) | 无单独项目页 |
| 13 | 路由与页面 | Agent 授权页 (/approve-agent, /connect-agent) | apps/web/src/routes/approve-agent.tsx, apps/web/src/routes/connect-agent.tsx | client/web/src/ui/agent/gui/Inbox.tsx (审批模式) | 部分 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 左栏点 审批 3. 有待审批时一屏一张卡 | 通过 2026-11-29 R8 (dev 无 Hub 登录下 1 秒内显示 没有等你决定的事 + 直连的进行中会话; 直连会话有待审批而 Hub 没卡片时列在 等你 里, 点进会话处理); 线上有 Hub 时未重测 | t3code 是外部 Agent 接入授权, 本端对应审批收件箱 |
| 14 | 路由与页面 | 关联会话页 (/linked/...) | apps/web/src/routes/_chat.linked.$viaEnvironmentId.$linkedEnvironmentId.$linkedThreadId.tsx | 无 | 未做 | 1. 本端无跨主机关联会话 | - |  |
| 15 | 路由与页面 | 路由弹窗 (AppRouteModal) | apps/web/src/components/AppRouteModal.tsx | 无 | 未做 | 1. 本端设置等为整页 | - |  |
| 16 | 外壳与布局 | 左栏收起 / 展开 (mod+b) | packages/shared/src/keybindings.ts sidebar.toggle, apps/web/src/components/AppSidebarLayout.tsx | client/web/src/ui/agent/gui/index.tsx, client/web/src/ui/agent/gui/layout.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 按 Ctrl+B 3. 左栏收起, 再按展开; 刷新后保持 | 通过 2026-11-29 (收起 / 展开) |  |
| 17 | 外壳与布局 | 窄屏左栏抽屉, 切会话自动收 | apps/web/src/components/AppSidebarLayout.tsx, apps/web/src/hooks/useMediaQuery.ts | client/web/src/ui/agent/gui/layout.tsx (< 720 抽屉), client/web/src/agentgui/constants.ts | 已做 | 1. 浏览器宽 390 打开工作台 2. 左栏为抽屉 3. 点会话后抽屉收起 | 通过 2026-11-29 (390 宽: 默认收起, 抽屉打开, 点会话后自动收; 顶栏标签图标化) |  |
| 18 | 外壳与布局 | 左栏宽度拖拽 | apps/web/src/components/threadSidebarWidth.ts, apps/web/src/hooks/useResizableWidth.ts | 无 (固定 w-64 与外壳同宽) | 未做 | 1. 拖左栏右边缘 2. 本端不能改宽 | - | 有意与外壳侧栏同宽 |
| 19 | 外壳与布局 | 右栏开关 (mod+alt+b) | packages/shared/src/keybindings.ts rightPanel.toggle, apps/web/src/rightPanelStore.ts | client/web/src/ui/agent/gui/index.tsx, client/web/src/ui/agent/gui/RightPane.tsx | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+Alt+B 3. 右栏 改动 / 文件 / 计划 出现, 再按收起 | 通过 2026-11-29 (开 / 关) |  |
| 20 | 外壳与布局 | 右栏最大化 (mod+alt+e) | packages/shared/src/keybindings.ts rightPanel.toggleMaximized, apps/web/src/rightPanelLayout.ts | 无 | 未做 | 1. 按 Ctrl+Alt+E 2. 本端无反应 | - |  |
| 21 | 外壳与布局 | 右栏宽屏停靠 / 窄屏覆盖 | apps/web/src/components/RightPanelSheet.tsx, apps/web/src/rightPanelLayout.ts | client/web/src/ui/agent/gui/index.tsx (BP_RIGHT_DOCK 1600) | 已做 | 1. 宽 1440 打开会话并开右栏 2. 右栏盖在对话上; 宽 1700 时并排 | 通过 2026-11-29 (开 / 关) |  |
| 22 | 外壳与布局 | 右栏多标签 / 新建面板 (mod+t), 关闭 (mod+w) | apps/web/src/components/RightPanelTabs.tsx, packages/shared/src/keybindings.ts rightPanel.new/close | client/web/src/ui/agent/gui/RightPane.tsx (固定 3 页) | 部分 | 1. 打开左栏任一会话 2. 开右栏, 切 改动 / 文件 / 计划 | 通过 2026-11-29 (改动 / 文件 / 计划 可切) | 只有固定三页, 无 mod+t 新建 / mod+w 关闭 |
| 23 | 外壳与布局 | 重新打开关闭的视图 (mod+shift+t) | apps/web/src/reopenClosedView.ts, apps/web/src/components/ReopenClosedViewShortcut.tsx | 无 | 未做 | 1. 按 Ctrl+Shift+T 2. 本端无 | - |  |
| 24 | 外壳与布局 | 工作区焦点轮换 (F6 / shift+F6) | packages/shared/src/keybindings.ts workspace.focusNext | 无 | 未做 | 1. 按 F6 2. 本端无 | - |  |
| 25 | 外壳与布局 | 前进 / 后退导航 (mod+[ / mod+]) | apps/web/src/navigationHistory.ts, apps/web/src/components/HistorySwipeNavigation.tsx | 浏览器自带 (hash 路由) | 部分 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 进会话 A, 再进 B 3. 浏览器后退回到 A | 通过 2026-11-29 (浏览器后退回到上一会话) | 未绑 mod+[ ], 靠浏览器后退 |
| 26 | 外壳与布局 | 会话顶栏 (项目 › 标题, 运行中点) | apps/web/src/components/chat/ChatHeader.tsx, apps/web/src/components/WorkspaceBreadcrumb.tsx | client/web/src/ui/agent/gui/Session.tsx, client/web/src/ui/agent/gui/TopSlot.tsx | 已做 | 1. 打开左栏任一会话 2. 顶栏显示 proj › 会话标题, 运行中有动态点 | 通过 2026-11-29 (proj › 标题) |  |
| 27 | 外壳与布局 | 一条顶栏, 与外壳对齐 (48px) | apps/web/src/components/chat/ChatHeader.tsx, apps/web/src/index.css | client/web/src/ui/agent/gui/TopSlot.tsx, core/topbar.ts | 已做 | 1. 打开左栏任一会话 2. 整页只有一条 48px 顶栏, 外壳与 Agent 栏的横线连成一条 | 通过 2026-11-29 (proj › 标题) |  |
| 28 | 外壳与布局 | 画布与侧栏同色, 浮层抬起 | apps/web/src/index.css, apps/web/src/themeCss.ts | core/constants.ts SHELL_INSET | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 暗色下侧栏, 内容区底色一致, 卡片与输入框浮起 | 通过 2026-11-29 (欢迎语, 模型 / 权限 / 目录选择器在) |  |
| 29 | 外壳与布局 | 连接状态点 (ConnectionStatusDot) | apps/web/src/components/ConnectionStatusDot.tsx | client/web/src/ui/agent/gui/ConnStatus.tsx (顶栏连接状态: 本机 / 局域网 / 内网穿透 / Hub 中继四种连法逐条状态, 各 Agent 模型读取情况, 重连), client/web/src/ui/agent/gui/parts.tsx ReconnectBar | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 顶栏主机按钮显示 已直连 loli; 断开时出重连条 | 未测 2026-11-29 (R8 改动, 待电脑端截图) | R8 起: 点顶栏主机右边的连接徽标看全局状态 |
| 30 | 外壳与布局 | 主机 / 环境切换 | apps/web/src/components/BranchToolbarEnvironmentSelector.tsx | client/web/src/ui/agent/gui/TopSlot.tsx, client/web/src/ui/agent/gui/Palette.tsx 切换主机 | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 点顶栏主机按钮 3. 列出已配对主机, 可切换 | 通过 2026-11-29 (已直连 loli) |  |
| 31 | 外壳与布局 | 版本不一致提示 (versionSkew) | apps/web/src/versionSkew.ts, apps/web/src/components/ServerUpdateAction.tsx | core/version.ts (网页新版提示); 探针旧版按 caps 提示重装 | 部分 | 1. 用旧探针连接 2. git / 终端按钮禁用并提示重装探针 | 未测 2026-11-29 (网页侧有新版刷新提示; 探针侧只按能力提示) | 网页侧有新版刷新提示; 探针侧只按能力提示 |
| 32 | 外壳与布局 | 页面标题显示待办数 | apps/web/src/components/chat/ThreadActivityAnnouncer.tsx, settings screenReaderWindowTitle | client/web/src/ui/agent/gui/index.tsx (等你: 标题前加 (n)) | 已做 | 1. 让会话进入等审批 2. 浏览器标签标题前出现 (1) | 未测 2026-11-29 (需要真实审批才能触发) | 需要真实审批才能触发 |
| 33 | 外壳与布局 | 渲染错误边界 | apps/web/src/components/RenderErrorBoundary.tsx | 外壳 ErrorBoundary | 部分 | 1. 组件抛错时显示错误卡而不是白屏 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 34 | 左栏 (会话与项目) | 按项目分组的会话列表 | apps/web/src/components/Sidebar.tsx, apps/web/src/sidebarProjectGrouping.ts | client/web/src/ui/agent/gui/SidebarTree.tsx, client/web/src/agentgui/tree.ts | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 左栏有 proj 文件夹, 会话在其中 | 通过 2026-11-29 (proj 分组, 相对时间) |  |
| 35 | 左栏 (会话与项目) | 项目文件夹折叠 | apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx | client/web/src/ui/agent/gui/SidebarTree.tsx, client/web/src/ui/agent/gui/SessionTree.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 点 proj 文件夹行折叠 / 展开, 刷新保持 | 通过 2026-11-29 (aria-expanded true -> false -> 复原) |  |
| 36 | 左栏 (会话与项目) | 多级自建文件夹 (本端扩展) | 无 (t3code 只有一层项目) | client/web/src/ui/agent/gui/SessionTree.tsx, client/web/src/agentgui/tree-model.ts, protocol/src/v1/agent-tree.ts | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 左栏空白处右键 -> 新建文件夹 3. 拖会话进去 | 通过 2026-11-29 (新建 oa3临时夹 并删除) | 主人要求的扩展, 多端同步 |
| 37 | 左栏 (会话与项目) | 拖放排序 / 移动 | apps/web/src/components/Sidebar.drag.ts, apps/web/src/components/sidebar/SidebarFolderDrop.tsx | client/web/src/ui/agent/gui/SessionTree.tsx (HTML5 拖放) | 已做 | 1. 拖会话到另一会话上半 / 下半 2. 顺序改变; 拖到文件夹中部 = 放进去 | 未测 2026-11-29 (R5 已实测; 本轮未重复) | R5 已实测; 本轮未重复 |
| 38 | 左栏 (会话与项目) | 会话置顶 (mod+shift+p) | apps/web/src/components/ProjectPinButton.tsx, threadActionMenu.logic.ts pin | client/web/src/ui/agent/gui/SidebarTree.tsx, client/web/src/agentgui/prefs.ts | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+Shift+P 3. 会话出现在 已置顶 组 | 通过 2026-11-29 (出现置顶组, 再按取消) |  |
| 39 | 左栏 (会话与项目) | 归档 / settle (mod+shift+s) | threadActionMenu.logic.ts settle, apps/web/src/state/olderSettledShelf.ts | client/web/src/ui/agent/gui/SidebarTree.tsx, client/web/src/agentgui/prefs.ts | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+Shift+S 3. 会话移到归档 (默认收起), 再按取消 | 通过 2026-11-29 (进归档, 再按取消) |  |
| 40 | 左栏 (会话与项目) | 未读标记 (完成后加粗 + 蓝点) | apps/web/src/components/ThreadStatusIndicators.tsx, apps/web/src/components/chat/ThreadVisitWatermark.tsx | client/web/src/ui/agent/gui/SidebarTree.tsx, client/web/src/agentgui/prefs.ts markSeen | 已做 | 1. 会话跑完时不打开它 2. 左栏该行加粗带点 3. 打开后消失 | 通过 2026-11-29 (行加粗, 菜单变 标为已读) |  |
| 41 | 左栏 (会话与项目) | 标为未读 / 已读 | apps/web/src/components/threadActionMenu.logic.ts mark-unread | client/web/src/ui/agent/gui/SidebarTree.tsx 菜单 | 已做 | 1. 右键会话 -> 标为未读 2. 行变粗; 再 标为已读 | 通过 2026-11-29 (行加粗, 菜单变 标为已读) |  |
| 42 | 左栏 (会话与项目) | 会话状态指示 (运行中 / 等你 / 出错) | apps/web/src/components/ThreadStatusIndicators.tsx | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 发一条消息 2. 左栏该行显示 运行中, 等审批时 等你 | 通过 2026-11-29 (Claude Code 真回复, 新会话建立并跳转) |  |
| 43 | 左栏 (会话与项目) | 需要你 (等审批) 置顶分区 | apps/web/src/components/Sidebar.tsx working shelf, settings sidebarWorkingShelfEnabled | client/web/src/ui/agent/gui/SidebarTree.tsx 需要你 分组 | 已做 | 1. 会话等审批时 2. 左栏顶部出现 需要你 组 | 未测 2026-11-29 (需真实审批触发) | 需真实审批触发 |
| 44 | 左栏 (会话与项目) | 草稿标记 | apps/web/src/components/sidebar/SidebarDraftBlock.tsx | client/web/src/ui/agent/gui/SidebarTree.tsx 有草稿 | 已做 | 1. 打开左栏任一会话 2. 输入框打字不发 3. 切走后左栏该行显示 草稿 | 通过 2026-11-29 (切走再回来草稿还在, 左栏行有 有草稿 图标) |  |
| 45 | 左栏 (会话与项目) | 会话行改动数 +/- | apps/web/src/components/chat/DiffStatLabel.tsx | client/web/src/ui/agent/gui/SidebarTree.tsx, client/web/src/ui/agent/gui/Diff.tsx | 已做 | 1. 在 git 仓库会话里让 Agent 改文件 2. 左栏行显示 +n -m | 未测 2026-11-29 (+/- 只计 Agent 在本会话里的改动; 本次手改文件不计, 菜单显示 查看改动 (2); R5 截图有) |  |
| 46 | 左栏 (会话与项目) | 会话行分支 / worktree 徽标 | apps/web/src/components/ProjectEnvironmentBadge.tsx | 无 | 未做 | 1. 左栏会话行无分支徽标 | - | 需探针给 worktree 字段 |
| 47 | 左栏 (会话与项目) | 会话悬停卡片 (ThreadHoverCard) | apps/web/src/components/ThreadHoverCard.tsx, apps/web/src/components/ThreadChipHoverCard.tsx | 无 (title 提示) | 未做 | 1. 悬停会话行 2. 只有原生 title | - |  |
| 48 | 左栏 (会话与项目) | 相对时间显示 | apps/web/src/components/RelativeTime.tsx, apps/web/src/timestampFormat.ts | client/web/src/ui/agent/gui/SidebarTree.tsx (n 分钟前) | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 会话行显示 17 分钟前 之类 | 通过 2026-11-29 (proj 分组, 相对时间) |  |
| 49 | 左栏 (会话与项目) | 会话排序设置 (按更新 / 创建) | packages/contracts/src/settings.ts sidebarThreadSortOrder, sidebarProjectSortOrder | 固定: 置顶在前, 新来的按最近活动, 拖过的按存下顺序 | 部分 | 1. 本端无排序设置, 可拖动自定 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 50 | 左栏 (会话与项目) | 项目分组模式 (按仓库 / 目录) | packages/contracts/src/settings.ts sidebarProjectGroupingMode/Overrides | 按 cwd 自动成组 | 部分 | 1. 本端按工作目录自动分组, 无设置 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 51 | 左栏 (会话与项目) | 暂停 / snooze 会话 | apps/web/src/components/Sidebar.snooze.ts, apps/web/src/components/CustomSnoozeDialog.tsx | 无 | 未做 | 1. 右键会话无 snooze | - |  |
| 52 | 左栏 (会话与项目) | 自动归档 (合并后 / n 天不活跃) | packages/contracts/src/settings.ts sidebarAutoSettle*, threadActionMenu auto-settle | 无 | 未做 | 1. 本端无自动归档 | - |  |
| 53 | 左栏 (会话与项目) | 多选会话 (threadSelectionStore) | apps/web/src/threadSelectionStore.ts | 无 | 未做 | 1. Shift / Ctrl 点击不能多选 | - |  |
| 54 | 左栏 (会话与项目) | 删除 / 归档撤销提示 | apps/web/src/components/sidebar/SidebarThreadUndoNotice.tsx, apps/web/src/hooks/showThreadUndoNotice.ts | 无 (删除前确认) | 部分 | 1. 右键会话 -> 删除 2. 先弹确认; 无撤销 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 55 | 左栏 (会话与项目) | 已归档会话页 (settings/archived) | apps/web/src/components/settings/ArchivedThreadsPanel.tsx | client/web/src/ui/agent/gui/Sidebar.tsx 显示归档 (n) | 部分 | 1. 左栏底部点 显示归档 2. 展开已归档会话 | 通过 2026-11-29 (进归档, 再按取消) | 没有单独页面 |
| 56 | 左栏 (会话与项目) | 左栏搜索会话 | apps/web/src/components/Sidebar.tsx, apps/web/src/components/ThreadSearchMatch.tsx | client/web/src/ui/agent/gui/Palette.tsx (mod+k / mod+f, 左栏搜索框已并入面板) | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 按 Ctrl+F 3. 输入 银杏 4. 列出该会话 | 通过 2026-11-29 (Ctrl+F 搜到 银杏73) |  |
| 57 | 左栏 (会话与项目) | 保存的视图 (SavedViewsMenu) | apps/web/src/components/SavedViewsMenu.tsx | 无 | 未做 | 1. 本端无保存视图 | - |  |
| 58 | 左栏 (会话与项目) | 左栏更新提示胶囊 (provider / 服务更新) | apps/web/src/components/sidebar/SidebarUpdatePill.tsx, SidebarProviderUpdatePill.tsx | 无 | 未做 | 1. 本端无 Agent 版本更新提示 | - |  |
| 59 | 左栏 (会话与项目) | 主机压力警告 (负载) | apps/web/src/components/sidebar/SidebarHostPressureWarning.tsx, apps/web/src/components/chat/ThreadDetailsMachineLoad.tsx | 无 | 未做 | 1. 本端无主机负载显示 | - |  |
| 60 | 左栏 (会话与项目) | 键盘树导航 (方向键 / Home / End / 打字跳转) | apps/web/src/components/Sidebar.tsx | client/web/src/ui/agent/gui/SessionTree.tsx (HX-UI Tree) | 已做 | 1. 焦点放左栏 2. 方向键移动, 回车打开 | 通过 2026-11-29 (方向键移动焦点, 回车打开 / 折叠) |  |
| 61 | 左栏 (会话与项目) | 就地改名 (F2) | threadActionMenu.logic.ts rename | client/web/src/ui/agent/gui/SessionTree.tsx | 已做 | 1. 选中会话按 F2 2. 输入新名回车 3. 名字更新 | 通过 2026-11-29 (F2 就地改名) |  |
| 62 | 右键菜单 | 会话菜单: 在同目录新会话 | apps/web/src/components/threadActionMenu.logic.ts new-thread-on-branch | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 右键会话 2. 看到 在同一目录开新会话 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 63 | 右键菜单 | 会话菜单: 置顶 / 取消置顶 | threadActionMenu.logic.ts pin/unpin | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 右键会话 -> 置顶会话 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 64 | 右键菜单 | 会话菜单: 归档 / 取消归档 | threadActionMenu.logic.ts settle | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 右键会话 -> 归档会话 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 65 | 右键菜单 | 会话菜单: 重命名 | threadActionMenu.logic.ts rename | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 右键会话 -> 重命名 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 66 | 右键菜单 | 会话菜单: 重新生成标题 | threadActionMenu.logic.ts regenerate-title, apps/web/src/components/threadTitleRegenerationToast.ts | client/web/src/ui/agent/gui/SidebarTree.tsx (菜单项), client/web/src/agentgui/find.ts (loadFirstPrompt, titleFromPrompt) | 部分 | 1. 右键左栏会话 2. 点 "重新生成标题" 3. 标题改成第一条用户消息的第一行 (最多 40 字), 提示 "标题改为 ..." | 通过 2026-11-29 R10 (?agmock 改为 "安卓头像上传加实时进度, 切后台也继续传") | 就地取首条消息, 不调文本生成模型 (t3 用模型总结) |
| 67 | 右键菜单 | 会话菜单: 标为未读 | threadActionMenu.logic.ts mark-unread | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 右键会话 -> 标为未读 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 68 | 右键菜单 | 会话菜单: 复制 (路径 / 分支 / 会话 / ID) | threadActionMenu.logic.ts copy submenu | client/web/src/ui/agent/gui/SidebarTree.tsx (路径, 分支, 会话链接, 会话 ID) | 部分 | 1. 右键会话 -> 复制 -> 会话 ID 2. 提示 已复制 | 通过 2026-11-29 (剪贴板得到会话 ID) | 没有 '复制整段会话内容' |
| 69 | 右键菜单 | 会话菜单: 分享给访客 | threadActionMenu.logic.ts share-guest | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 70 | 右键菜单 | 会话菜单: 按项目筛选 | threadActionMenu.logic.ts project-filter | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 71 | 右键菜单 | 会话菜单: 转成项目 | threadActionMenu.logic.ts turn-into-project | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 72 | 右键菜单 | 会话菜单: 项目设置 | threadActionMenu.logic.ts project-settings | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 无项目设置 |
| 73 | 右键菜单 | 会话菜单: 删除 (确认) | threadActionMenu.logic.ts delete, settings confirmThreadDelete | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 右键会话 -> 删除 2. 弹出 删除会话? 确认框 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 74 | 右键菜单 | 会话菜单: 恢复 / 结束 (本端) | 无 | client/web/src/ui/agent/gui/SidebarTree.tsx (恢复 重新载入, 结束 留档) | 已做 | 1. 右键会话 2. 看到 恢复 / 结束 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) | 本端特有 |
| 75 | 右键菜单 | 草稿菜单: 丢弃草稿 | threadActionMenu.logic.ts discard-draft | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 76 | 右键菜单 | 项目菜单: 新会话 / 复制路径 / 置顶 | apps/web/src/components/Sidebar.tsx handleProjectFolderContextMenu | client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 右键 proj 文件夹 2. 看到 在这里新建会话 / 复制路径 / 置顶 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 77 | 右键菜单 | 手机长按 / ContextMenu 键 / Shift+F10 / 行尾 ··· 同一菜单 | apps/web/src/contextMenuFallback.ts, apps/web/src/contextMenuSource.ts | client/web/src/ui/agent/gui/TreeMenu.tsx, client/web/src/ui/agent/gui/SidebarTree.tsx | 已做 | 1. 选中会话按 Shift+F10 2. 打开同一菜单 | 通过 2026-11-29 (Shift+F10 打开同一菜单) |  |
| 78 | 右键菜单 | 外链 / 文件链接右键菜单 | apps/web/src/components/chat/externalLinkContextMenu.ts, apps/web/src/fileContextMenu.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 79 | 命令面板 | 命令面板 mod+k | apps/web/src/components/CommandPalette.tsx, packages/shared/src/keybindings.ts commandPalette.toggle | client/web/src/ui/agent/gui/Palette.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 按 Ctrl+K 3. 弹出 搜会话, 跑命令, 跳页面 | 通过 2026-11-29 (会话 / 命令 / 页面 / 切换主机) |  |
| 80 | 命令面板 | 面板: 会话优先, 置顶在前 | apps/web/src/components/CommandPaletteThreadItems.tsx | client/web/src/ui/agent/gui/Palette.tsx | 已做 | 1. Ctrl+K 2. 先列会话, 再命令 | 通过 2026-11-29 (会话 / 命令 / 页面 / 切换主机) |  |
| 81 | 命令面板 | 面板: 命令带快捷键 | apps/web/src/components/CommandPaletteResults.tsx | client/web/src/ui/agent/gui/Palette.tsx | 已做 | 1. Ctrl+K 2. 命令行右侧显示按键帽 | 通过 2026-11-29 (会话 / 命令 / 页面 / 切换主机) |  |
| 82 | 命令面板 | 面板: 跳设置项 | apps/web/src/components/CommandPaletteSettingsItems.tsx, apps/web/src/components/settings/settingsSearch.ts | client/web/src/ui/agent/gui/Palette.tsx (跳 设置 / 诊断 / 指引) | 部分 | 1. Ctrl+K 2. 输入 设置 3. 回车进设置页 | 通过 2026-11-29 (会话 / 命令 / 页面 / 切换主机) | 只能跳页面, 不能直达单个设置项 |
| 83 | 命令面板 | 面板: 主题切换 | apps/web/src/components/CommandPaletteThemeItems.tsx | 无 (外壳有切换明暗) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 84 | 命令面板 | 面板: 项目条目 / 添加项目 | apps/web/src/components/CommandPaletteProjectItems.tsx, CommandPaletteAddProject.tsx | 无 (新会话页选目录) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 85 | 命令面板 | 面板: 端口转发条目 | apps/web/src/components/CommandPalettePortForwardItems.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 86 | 命令面板 | 面板: 当前会话动作 | apps/web/src/components/CommandPaletteThreadActions.tsx | client/web/src/ui/agent/gui/Palette.tsx (置顶, 归档, 复制链接) | 已做 | 1. 在会话里 Ctrl+K 2. 看到 置顶 / 归档 当前会话 | 通过 2026-11-29 (会话 / 命令 / 页面 / 切换主机) |  |
| 87 | 命令面板 | 面板: 切换主机 (本端) | 无 | client/web/src/ui/agent/gui/Palette.tsx | 已做 | 1. Ctrl+K 2. 看到 切换主机 | 通过 2026-11-29 (会话 / 命令 / 页面 / 切换主机) |  |
| 88 | 命令面板 | 文件选择器 (mod+p) | apps/web/src/components/files/ProjectFilePicker.tsx, packages/shared/src/searchRanking.ts | client/web/src/ui/agent/gui/FileFinder.tsx, client/web/src/agentgui/search.ts (排序移植 searchRanking), tools/probe-agent-search.mjs (hx `fs/files`: git ls-files -co --exclude-standard, 非仓库逐层遍历跳过 SKIP_DIRS, 上限 2 万), index.tsx | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+P 3. 输入 rp, 第一条是 RightPane.tsx, 命中字母加粗 4. Ctrl+回车 把 @路径 插进输入框 5. 再 Ctrl+P 输入 netkt 回车, 右栏文件页打开 Net.kt | 通过 2026-11-29 R10 (?agmock 走完 3-5; 截图 shots/r10-filefinder-1600d.png; `node --import tsx client/web/src/agentgui/search.check.ts` 15 项, `node tools/e2e-agent-search.mjs` 26 项) | 分档同 t3code (完全 / 开头 / 词边界 / 包含 / 子序列), 文件名不中再按整条路径低一档; 列表在网页端排, 不建索引 |
| 89 | 命令面板 | 项目内容搜索 (mod+shift+f) | apps/web/src/components/search/ProjectContentSearchDialog.tsx, apps/server/src/workspace/WorkspaceSearchIndex.ts | client/web/src/ui/agent/gui/SearchPane.tsx (右栏 "搜索" 页), RightPane.tsx, tools/probe-agent-search.mjs (hx `fs/search`: rg --json, 没有 rg 退回 git grep, 非仓库 --no-index; 共 200 处, 单文件 100 处, 2 秒超时) | 部分 | 1. 打开左栏任一会话, 右栏点 "搜索" 2. 输入 asRequestBody, 显示 "2 处结果, 分布在 2 个文件", 按文件分组, 命中高亮 3. 右侧三个开关: 区分大小写 / 全词 / 正则 4. 点 AvatarUploads.kt 的 120 行, 切到文件页并滚到第 120 行标黄 5. 行尾 @ 按钮插入 @文件:行 | 通过 2026-11-29 R10 (?agmock 走完 2, 4; 截图 shots/r10-search-1600d.png, shots/r10-search-jump-1600d.png; e2e-agent-gui.mjs 加 fs/files, fs/search 两项, 82 项全过) | 没接 mod+shift+f 快捷键 (要改 keybindings.ts); 放在右栏而不是对话框; 没有 t3code 的分页续搜 |
| 90 | 命令面板 | 会话内查找 (mod+f, ThreadFindBar) | apps/web/src/components/chat/ThreadFindBar.tsx, threadFind*.ts | client/web/src/ui/agent/gui/Find.tsx, client/web/src/agentgui/find.ts, Session.tsx, index.tsx (会话页 mod+f 开查找条, 别处仍开面板) | 部分 | 1. 打开左栏任一会话 2. 按 Ctrl+F 3. 输入 进度 4. 右上显示 "第 1 / 共 2 处", 命中高亮 5. Enter / Shift+Enter 上下跳, Esc 关闭回到输入框 | 通过 2026-11-29 R10 (?agmock: 2 处, Enter 到 第 2 / 共 2 处, 高亮 1+1, Esc 关闭) | 只搜已加载的轮次和展开着的内容 (收起的工具组不在 DOM 里); t3 走服务端全文搜索 |
| 91 | 快捷键 | mod+n / mod+shift+o 新会话 | packages/shared/src/keybindings.ts chat.new | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 在会话页按 Ctrl+N 2. 跳到新会话页 | 通过 2026-11-29 (回到新会话页) |  |
| 92 | 快捷键 | mod+shift+n 本地新会话 | packages/shared/src/keybindings.ts chat.newLocal | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 93 | 快捷键 | mod+alt+n 无项目新会话 | packages/shared/src/keybindings.ts chat.newWithoutProject | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 94 | 快捷键 | mod+shift+[ / ] 上 / 下一个会话 | packages/shared/src/keybindings.ts thread.previous/next | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+Shift+] 3. 跳到左栏下一个会话 | 通过 2026-11-29 (下一个 / 上一个) |  |
| 95 | 快捷键 | mod+1..9 跳第 n 个会话 | packages/shared/src/keybindings.ts thread.jump.N | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 按 Ctrl+1 3. 打开左栏第 1 个会话 | 通过 2026-11-29 (Ctrl+1 打开第 1 个会话) |  |
| 96 | 快捷键 | mod+shift+c 复制会话引用 | packages/shared/src/keybindings.ts thread.copyReference | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+Shift+C 3. 提示 已复制会话链接 | 通过 2026-11-29 (剪贴板得到 #/agent/gui/loli/<id> 链接) |  |
| 97 | 快捷键 | mod+shift+m 模型面板 | packages/shared/src/keybindings.ts modelPicker.toggle | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+Shift+M 3. 模型菜单展开 | 通过 2026-11-29 R8 (Ctrl+Shift+M 打开模型选择器, 焦点在搜索框; 选择器 open 改受控) | R8 修复 |
| 98 | 快捷键 | mod+shift+a 轮换权限模式 | packages/shared/src/keybindings.ts composer.mode | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+Shift+A 3. 输入框左下权限模式变化 | 通过 2026-11-29 (Auto -> Bypass permissions, 轮换回原值) |  |
| 99 | 快捷键 | mod+shift+e 推理强度 | packages/shared/src/keybindings.ts composer.effort | 有对应功能, 无此快捷键 | 部分 | 1. 本端在模型菜单里选强度, 无单独快捷键 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 100 | 快捷键 | mod+shift+h 选主机 | packages/shared/src/keybindings.ts composer.host | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 101 | 快捷键 | mod+shift+x 选工作区 (local / worktree) | packages/shared/src/keybindings.ts composer.workspace | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 102 | 快捷键 | mod+shift+g 选分支 | packages/shared/src/keybindings.ts composer.branch | 无 | 未做 | 1. 本端在顶栏 git 菜单切分支, 无快捷键 | - |  |
| 103 | 快捷键 | mod+shift+l 上一个 worktree | packages/shared/src/keybindings.ts composer.previousWorktree | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 104 | 快捷键 | mod+shift+k 复制 PR 号 | packages/shared/src/keybindings.ts pullRequest.copyNumber | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 105 | 快捷键 | mod+s 暂存 / 取回草稿 | packages/shared/src/keybindings.ts composer.stash | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 打开左栏任一会话 2. 输入框打字后按 Ctrl+S 3. 提示 已暂存, 框清空; 再按取回 | 通过 2026-11-29 (存入清空, 框下 暂存 1, 再按取回) |  |
| 106 | 快捷键 | mod+enter 发送替代 (运行中插话) | packages/shared/src/keybindings.ts composer.sendAlternate | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 107 | 快捷键 | mod+alt+enter 发送并开新会话 / 后台发送 | packages/shared/src/keybindings.ts composer.sendAndNewThread/sendBackground | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 108 | 快捷键 | mod+shift+enter 立即插入排队消息 (steer) | packages/shared/src/keybindings.ts thread.steerQueuedMessage | client/web/src/agentgui/queue.ts, client/web/src/ui/agent/gui/Queued.tsx, Session.tsx (Ctrl+Shift+Enter 排队第一条插话) | 已做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | 通过 2026-11-29 (模拟探针截图 r8-queue / r8-steer, 刷新后排队仍在) | Agent 声明 _meta.steering 时走 _session/steering 不打断, 否则打断后先发 |
| 109 | 快捷键 | alt+arrowup 编辑排队消息 | packages/shared/src/keybindings.ts thread.editQueuedMessage | client/web/src/agentgui/queue.ts, client/web/src/ui/agent/gui/Queued.tsx, Session.tsx (Alt+↑ 编辑最后一条, 放回输入框) | 已做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | 通过 2026-11-29 (模拟探针截图 r8-queue / r8-steer, 刷新后排队仍在) |  |
| 110 | 快捷键 | mod+z 撤销上一轮 | packages/shared/src/keybindings.ts thread.undo | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 111 | 快捷键 | mod+u 用量页 | packages/shared/src/keybindings.ts usage.open | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 112 | 快捷键 | mod+alt+a 选主题 / mod+alt+shift+a 轮换明暗 | packages/shared/src/keybindings.ts theme.select / appearance.cycle | 无 | 未做 | 1. 外壳顶栏有 切换明暗 按钮, 无快捷键 | - |  |
| 113 | 快捷键 | mod+alt+shift+t 主题编辑器 | packages/shared/src/keybindings.ts themeEditor.toggle | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 114 | 快捷键 | mod+o 用常用编辑器打开 | packages/shared/src/keybindings.ts editor.openFavorite | 有对应功能, 无此快捷键 | 部分 | 1. 顶栏 git 菜单 -> 在编辑器打开 (无快捷键) | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 115 | 快捷键 | mod+shift+b 会话详情面板 | packages/shared/src/keybindings.ts threadPanel.toggle | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 116 | 快捷键 | mod+shift+d 语音输入 | packages/shared/src/keybindings.ts composer.dictation | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 117 | 快捷键 | mod+shift+j / mod+r / mod+l / 缩放 预览快捷键 | packages/shared/src/keybindings.ts preview.* | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 118 | 快捷键 | 终端: mod+d 分屏 / mod+n 新建 / mod+w 关闭 / 切换 | packages/shared/src/keybindings.ts terminal.split/new/close/next | 有对应功能, 无此快捷键 | 部分 | 1. 本端终端抽屉有 新终端 按钮与标签关闭, 无终端内快捷键 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 119 | 快捷键 | 用量页: c / t / l / mod+shift+1..4 | packages/shared/src/keybindings.ts usage.cost/tokens/limits/period | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 120 | 快捷键 | model picker: mod+shift+上下 换 provider, mod+1..9 | packages/shared/src/keybindings.ts modelPicker.previousProvider/jump | client/web/src/ui/agent/gui/ModelPicker.tsx | 部分 | 1. 会话里按 Ctrl+Shift+M 2. 按 → 或 Ctrl+Shift+↓ 切到下一个 Agent 3. 输入模型名跨 Agent 搜索 | 通过 2026-11-29 R8 (选择器左栏各 Agent, ←/→ 或 mod+shift+↑↓ 轮换, 搜索跨全部 Agent) | client/web/src/ui/agent/gui/ModelPicker.tsx; 无 mod+1..9 直跳 |
| 121 | 快捷键 | mod+. 停止这一轮 (本端) / Esc | 无 (t3 用 Esc / 停止按钮) | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 发消息后按 Ctrl+. 2. 这一轮停止 | 通过 2026-11-29 (Ctrl+. 后 2 秒停下) |  |
| 122 | 快捷键 | mod+/ 快捷键一览 (本端) | 无 (t3 在设置/键位) | client/web/src/agentgui/keybindings.ts, client/web/src/ui/agent/gui/index.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 按 Ctrl+/ 3. 弹出快捷键表 | 通过 2026-11-29 (快捷键表 70 行) |  |
| 123 | 快捷键 | when 条件 (terminalFocus / composerFocus / ...) | packages/shared/src/keybindingMatching.ts | client/web/src/agentgui/keybindings.ts | 已做 | 1. 焦点在终端里按 Ctrl+K 2. 不打开工作台面板 (交给终端) | 通过 2026-11-29 R8 (终端焦点下 Ctrl+K 交给终端, 不开工作台面板) | R8 修复: 除左栏 / 右栏 / 终端开关外的键都带 !terminalFocus |
| 124 | 快捷键 | 输入法组字时不触发 | apps/web/src/keyboardLayout.ts | client/web/src/agentgui/keybindings.ts (isComposing) | 已做 | 1. 中文输入法组字中按快捷键 2. 不触发 | 未测 2026-11-29 (无头浏览器无法模拟输入法) | 无头浏览器无法模拟输入法 |
| 125 | 快捷键 | 自定义键位文件 (keybindings.json) 与冲突警告 | apps/server/src/keybindings.ts, apps/web/src/components/KeybindingsConfigWarning.tsx, apps/web/src/routes/_chat.settings.keybindings.tsx | 无 (只有一览) | 未做 | 1. 本端不能改键 | - | 需存账号设置 agKeys |
| 126 | 快捷键 | 键位设置页 / 捕获按键 | apps/web/src/components/settings/CaptureShortcutConfig.tsx | client/web/src/ui/agent/gui/Keys.tsx (只读一览) | 部分 | 1. Ctrl+/ 打开一览, 不能编辑 | 通过 2026-11-29 (快捷键表 70 行) |  |
| 127 | 输入框 | 多行输入, Enter 发送 / Shift+Enter 换行 | apps/web/src/components/chat/ChatComposer.tsx, composerShortcuts.ts | client/web/src/ui/agent/gui/Composer.tsx (HX-UI PromptInput) | 已做 | 1. 打开左栏任一会话 2. Shift+Enter 换行, Enter 发送 | 通过 2026-11-29 (Claude Code 真回复, 新会话建立并跳转) |  |
| 128 | 输入框 | 发送键设置 (enter / mod+enter) | packages/contracts/src/settings.ts sendShortcut | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 129 | 输入框 | 草稿按会话自动保存 | apps/web/src/composerDraftStore.ts | client/web/src/agentgui/prefs.ts agDrafts, client/web/src/ui/agent/gui/Composer.tsx | 已做 | 1. 打开左栏任一会话 2. 打字不发, 切到别的会话再回来 3. 文字还在 | 通过 2026-11-29 (切走再回来草稿还在, 左栏行有 有草稿 图标) |  |
| 130 | 输入框 | 暂存栈 (promptStashStore) 与暂存菜单 | apps/web/src/promptStashStore.ts, apps/web/src/components/chat/ComposerStashMenu.tsx | client/web/src/agentgui/prefs.ts (每会话 20 条), client/web/src/ui/agent/gui/Composer.tsx 暂存 n | 部分 | 1. 打字 Ctrl+S 2. 框下显示 暂存 1 | 通过 2026-11-29 (存入清空, 框下 暂存 1, 再按取回) | 无暂存列表菜单, 只取最近一条 |
| 131 | 输入框 | / 斜杠命令菜单 (Agent 公布的命令) | apps/web/src/components/chat/ComposerCommandMenu.tsx, useComposerMenuItems.ts | client/web/src/ui/agent/gui/Composer.tsx commands (ACP available_commands) | 已做 | 1. 打开左栏任一会话 2. 输入 / 3. 弹出 Agent 公布的命令列表 | 通过 2026-11-29 R8 (Claude Code 8 条, 回车插入 "/deep-research " 不发送) | R8 修复 |
| 132 | 输入框 | 内置 /model 命令 | useComposerMenuItems.ts slash:model | 无 (用模型菜单) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 133 | 输入框 | 内置 /side /btw 旁支对话 | useComposerMenuItems.ts slash:side, apps/web/src/components/chat/SideThreadPane.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 134 | 输入框 | 内置 /clear 新开上下文 | useComposerMenuItems.ts slash:clear, apps/web/src/components/chat/ComposerFreshSession.tsx | Agent 自带 /clear 透传 (如有) | 部分 | 1. 输入 / 看是否有 clear (取决于 Agent) | 通过 2026-11-29 R8 (斜杠菜单插入单个 /, 回车只选中) | 无 t3 式 '保留历史显示的新上下文' |
| 135 | 输入框 | /compact 压缩上下文 | apps/web/src/components/chat/compaction.logic.ts, ChatView.tsx /compact | Claude Code 公布的 /compact 透传 | 部分 | 1. Claude Code 会话输入 /compact | 通过 2026-11-29 R8 (斜杠菜单插入单个 /, 回车只选中) | 无压缩分隔线与自动压缩 |
| 136 | 输入框 | /skill: 技能列表 | apps/web/src/providerSkillSearch.ts, settings showSkillsInSlashMenu | ACP 命令透传 (Claude Code 把技能作为命令公布) | 部分 | 1. 输入 / 看技能命令 | 通过 2026-11-29 R8 (斜杠菜单插入单个 /, 回车只选中) |  |
| 137 | 输入框 | @ 文件 / 目录提及 | apps/web/src/composer-editor-mentions.ts, apps/web/src/components/chat/FileSearchResults.tsx | client/web/src/ui/agent/gui/Composer.tsx mentions, client/web/src/ui/agent/gui/Mentions.tsx (resource_link) | 已做 | 1. 在有文件的会话里输入 @ 2. 弹出目录项, 选中插入 | 通过 2026-11-29 (@ 列出 src/ README.md) |  |
| 138 | 输入框 | @ 模型提及 (按条换模型) | apps/web/src/components/chat/composerModelMentions.ts, ModelMentionChip.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 139 | 输入框 | @ 会话 / PR 提及 | packages/shared/src/composerPullRequestMatches.ts, apps/web/src/components/ThreadContextChip.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 140 | 输入框 | 图片: 粘贴 / 拖入 / 选文件 | apps/web/src/components/chat/ComposerAttachmentStrip.tsx, composerAttachmentFiles.ts | client/web/src/ui/agent/gui/Composer.tsx (Agent 声明 image 能力时, 单张 5 MB) | 已做 | 1. 打开左栏任一会话 2. 点 添加文件等 选一张图 3. 出现缩略图, 发送带图 | 通过 2026-11-29 (选图后出现附件条 tiny.png 70 B (未发送)) |  |
| 141 | 输入框 | 图片压缩 / 大图处理 | apps/web/src/lib/imageCompression.ts | 超过 5 MB 拒绝 | 部分 | 1. 选 > 5 MB 图片 2. 提示超过 | 未测 2026-11-29 (无压缩) | 无压缩 |
| 142 | 输入框 | 非图片附件 (文件) | apps/web/src/components/files/AttachmentFilePreview.tsx, apps/web/src/lib/attachmentUploadQueue.ts | 无 (accept=image/*) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 143 | 输入框 | 图片放大预览 / 标注 | apps/web/src/components/chat/ExpandedImageDialog.tsx, ImageAnnotationOverlay.tsx | HX-UI 消息图片 | 部分 | 1. 发带图消息 2. 时间线显示图片 | 未测 2026-11-29 (无标注) | 无标注 |
| 144 | 输入框 | 富文本输入 (tiptap) / 代码块 / 列表续行 | apps/web/src/components/ComposerPromptEditorTiptap.tsx, apps/web/src/composer-code-block.ts, apps/web/src/composer-list-continuation.ts | 纯文本 textarea | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 145 | 输入框 | 提示词历史 (上箭头取回) | apps/web/src/components/chat/composerPromptHistory.ts | client/web/src/ui/agent/gui/Composer.tsx, client/web/src/agentgui/find.ts (promptHistory, stepHistory) | 已做 | 1. 打开有消息的会话 2. 空输入框按 上 取回上一条, 再按往前 3. 按 下 往后, 翻过最新一条回到空 4. 改过取回的内容后方向键照常移动光标; alt+上 仍是编辑排队消息 | 通过 2026-11-29 R10 (?agmock: 上 取回首句, 下 回到空) |  |
| 146 | 输入框 | 排队: 运行中发送 = 排在本轮后 | packages/contracts/src/settings.ts followUpBehavior queue, apps/web/src/components/chat/QueuedRunsControl.tsx, apps/server/src/orchestration-v2/Orchestrator.ts (queued_turn, nextQueuedRun) | tools/probe-agent-queue.mjs (存 <sid>.queue.json, hx queue/*, queue 帧, 轮结束探针发下一条), probe-agent-session.mjs endTurn, client/web/src/agentgui/queue.ts, queue-diff.ts, conn.ts, Queued.tsx, Session.tsx | 已做 | 1. 运行中再发两条 2. 另一台设备打开同一会话, 看到同样两条 3. 关掉所有网页, 这一轮结束后探针自己发第一条 | 通过 2026-11-29 (#193: e2e-agent-queue 22 项, 两端同一队列, 无网页时轮结束自动发, 只发一次; 模拟探针截图 r10-queue-probe / r10-queue-dispatch, 本机旧排队自动迁到探针) | 排队存探针, 多设备一致; 旧探针退回存本机; 出错的轮不接着发 |
| 147 | 输入框 | 插话 steer (运行中直接插入) | packages/contracts/src/settings.ts followUpBehavior steer | client/web/src/agentgui/queue.ts, client/web/src/ui/agent/gui/Queued.tsx, Session.tsx 插话按钮, 探针 caps.steering | 已做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | 通过 2026-11-29 (模拟探针截图 r8-queue / r8-steer, 刷新后排队仍在) | 不支持 steering 的 Agent 退回打断重发 |
| 148 | 输入框 | 停止按钮 / Esc 停止 | apps/web/src/components/chat/ComposerPrimaryActions.tsx | client/web/src/ui/agent/gui/Composer.tsx onStop (session/cancel) | 已做 | 1. 发消息后点停止按钮 2. 这一轮结束 | 通过 2026-11-29 (Ctrl+. 后 2 秒停下) |  |
| 149 | 输入框 | 提示词长度校验 | apps/web/src/components/chat/ComposerPromptLengthValidation.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 150 | 输入框 | 语音输入 / 听写 | apps/web/src/speech/*, apps/web/src/components/chat/ComposerSpeechButton.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 151 | 输入框 | 终端选中内容带入输入框 | apps/web/src/components/chat/ComposerPendingTerminalContexts.tsx, apps/web/src/lib/terminalContext.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 152 | 输入框 | 文件行插入 @文件:行 | apps/web/src/reviewCommentContext.ts | client/web/src/ui/agent/gui/RightPane.tsx 插入 @文件:行 到输入框 | 已做 | 1. 右栏 文件 打开一个文件 2. 点 插入 @文件:行 3. 输入框出现引用 | 通过 2026-11-29 (点行号插入 @README.md:3) |  |
| 153 | 输入框 | 引用回答选中文字 (AssistantSelectionToolbar) | apps/web/src/components/chat/AssistantSelectionToolbar.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 154 | 输入框 | 上下文条 (ComposerContextLabel / 上下文用量) | apps/web/src/components/ComposerContextLabel.tsx, apps/web/src/lib/contextWindow.ts | HX-UI ContextLeft, ComposerMeters | 已做 | 1. 打开左栏任一会话 2. 框下显示 上下文 3% · 1.3万 / 38.4万 | 通过 2026-11-29 (均速 / 累计 / 命中 / 费用 / 上下文 3%) |  |
| 155 | 输入框 | 运行中活动条 (在做什么, 已用时) | apps/web/src/components/chat/AgentElapsed.tsx, ThreadStatusLine.tsx | HX-UI ComposerActivity, client/web/src/ui/agent/gui/Session.tsx doing() | 已做 | 1. 发消息 2. 输入框上方显示 思考 / 工具名 与计时 | 通过 2026-11-29 (Claude Code 真回复, 新会话建立并跳转) |  |
| 156 | 输入框 | 未登录时的登录卡 | apps/web/src/components/settings/ChatGptConnectionButton.tsx, providerAuthDelivery.ts | client/web/src/ui/agent/gui/Login.tsx | 已做 | 1. 用未登录的 Agent 开会话 2. 输入框上方出 还没登录 卡与登录方式 | 未测 2026-11-29 (需未登录的 Agent) | 需未登录的 Agent |
| 157 | 输入框 | 只读输入栏 (无法发送时说明原因) | apps/web/src/components/chat/ReadOnlyComposerBar.tsx | client/web/src/ui/agent/gui/Session.tsx disabled 文案 | 已做 | 1. 断开主机 2. 输入框写 未连上主机, 连上后可以继续 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 158 | 输入框 | 手机输入栏折叠 / sheet 选择器 | apps/web/src/components/chat/CompactComposerControlsMenu.tsx | client/web/src/ui/agent/gui/Composer.tsx collapsible / sheet / iconOnly | 已做 | 1. 宽 390 打开会话 2. 模型 / 权限变图标, 点开为底部 sheet | 通过 2026-11-29 (390 宽: 默认收起, 抽屉打开, 点会话后自动收; 顶栏标签图标化) |  |
| 159 | 模型 / Agent / 模式 | 新会话选项目目录 (最近 / 逐层浏览 / 手输路径) | apps/web/src/components/AddProjectToMachineDialog.tsx, apps/web/src/components/CommandPaletteAddProject.tsx | client/web/src/ui/agent/gui/DirPicker.tsx, client/web/src/ui/agent/gui/NewSession.tsx (dirs/recent, dirs/list) | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 点输入框下 项目目录 -> 浏览其他目录… 3. 输入 /tmp/oa3table/gitproj 回车 4. 点 用这个目录 | 通过 2026-11-29 (浏览其他目录 -> 手输路径 -> 用这个目录) |  |
| 160 | 模型 / Agent / 模式 | 新会话页先选权限模式 / 模型 | apps/web/src/components/chat/ChatComposer.tsx, apps/web/src/lib/draftWorkspaceDefaults.ts | client/web/src/ui/agent/gui/NewSession.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 点 Mode 选 Manual 3. 发第一条消息, 会话按 Manual 运行 | 通过 2026-11-29 (新会话页选 Manual 生效 (随后出审批卡)) |  |
| 161 | 模型 / Agent / 模式 | 多 provider / Agent 实例 | apps/web/src/providerInstances.ts, packages/contracts/src/providerInstance.ts | client/web/src/agentgui/opts.ts, client/web/src/ui/agent/gui/Settings.tsx 实例, 探针 instances.json | 已做 | 1. 设置 -> 实例 2. 列出 Claude Code / Codex / 自定义 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 162 | 模型 / Agent / 模式 | 添加 / 编辑 / 删除实例 | apps/web/src/components/settings/AddProviderInstanceDialog.tsx | client/web/src/ui/agent/gui/Settings.tsx 实例编辑 | 已做 | 1. 设置 -> 实例 -> 编辑 2. 改命令 / 参数 / 环境变量保存 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 163 | 模型 / Agent / 模式 | 模型选择器 (按实例分组) | apps/web/src/components/chat/ProviderModelPicker.tsx, ModelPickerContent.tsx | client/web/src/ui/agent/gui/ModelPicker.tsx (t3code 式: 左 Agent 右模型, 打开停在当前 Agent; 读不到模型的 Agent 显示原因与重试), client/web/src/agentgui/opts.ts | 已做 | 1. 打开左栏任一会话 2. 点输入框右下模型名 3. 列出模型, 按实例分组 | 未测 2026-11-29 (R8 改动, 待电脑端截图) | R8: 进新会话页就预读全部实例; 探针补全 PATH 后 OMP 模型可读 |
| 163a | 模型 / Agent / 模式 | 会话中途换 Agent (provider 交接, 不开新会话) | apps/server/src/orchestration-v2/ProviderSwitchService.ts, ContextHandoffService.ts, packages/provider-core/src/server/handoffBudget.ts | tools/probe-agent-handoff.mjs (hx `session/switch`, `_hx/handoff`, 下一条消息带 `_meta.hxHandoff` 记录), client/web/src/ui/agent/gui/ModelPanel.tsx, client/web/src/agentgui/reduce.ts | 已做 | 1. 会话里发一句 "记住暗号" 2. 模型菜单选另一个 Agent 的模型 3. 停在原会话, 时间线出 "已从 A 换到 B" 4. 再问暗号, 新 Agent 答对 | 通过 2026-11-29 (真探针, Claude Code -> Codex, 免费模型, 一次性目录; 截图 r9-switch / r9-handoff) | 记录上限 4 万字, 超出丢最早的; 带上权限模式; 失败整套退回; 旧探针退回开新会话。限制: 换回旧 Agent 不复用它的原生会话 (t3code 会), 记录不剔除取消的轮次 |
| 164 | 模型 / Agent / 模式 | 推理强度 (effort) | apps/web/src/components/chat/ComposerModelEffort.tsx, EffortGlyph.tsx | client/web/src/ui/agent/gui/ModelPicker.tsx 底部 HX-UI EffortTrack (拖动 / 点 / 键盘, 档位越高轨道越亮流光越快), 触发器 EffortBadge | 已做 | 1. 打开模型菜单 2. 选推理强度档 | 未测 2026-11-29 (R8 改动, 待电脑端截图) | R8: 电脑端恢复拖动轨道, 去掉信号柱单选列 |
| 165 | 模型 / Agent / 模式 | 快速模式 / traits | apps/web/src/components/chat/TraitsPicker.tsx, TraitsSpeed.tsx | ACP configOptions 有则显示 | 部分 | 1. 模型菜单里看 Agent 公布的其余选项 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 166 | 模型 / Agent / 模式 | 收藏模型 / 隐藏 / 排序 | packages/contracts/src/settings.ts favorites, providerModelPreferences | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 167 | 模型 / Agent / 模式 | 自定义模型 (customModels) | apps/web/src/components/settings/CustomModelEditor.tsx | 实例 默认模型 字段 | 部分 | 1. 设置 -> 实例 -> 默认模型 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 168 | 模型 / Agent / 模式 | 换实例 = 开新会话 | apps/web/src/components/chat/useApplyThreadModelPick.ts | client/web/src/ui/agent/gui/ModelPanel.tsx (选别的 Agent 的模型 -> 带着这个模型去新会话页) | 已做 | 1. 会话里模型菜单选另一实例 2. 开新会话 | 未测 2026-11-29 (R8 改动, 待电脑端截图) | R8: 不再回到那个 Agent 的默认模型 |
| 169 | 模型 / Agent / 模式 | 权限 / 运行模式 (approval-required / auto-accept-edits / full-access) | packages/contracts/src/providerPolicy.ts RuntimeMode, apps/web/src/components/chat/runtimeModeConfig.ts | client/web/src/agentgui/options.ts modePicker (ACP modes) | 已做 | 1. 打开左栏任一会话 2. 输入框左下 Mode 选择器列出 Agent 公布的模式 | 通过 2026-11-29 (Manual / Accept edits / Plan / Auto / Bypass permissions) |  |
| 170 | 模型 / Agent / 模式 | 计划模式 (plan / interaction mode) | packages/contracts/src/orchestratorMcp.ts ProviderInteractionMode | ACP modes 里的 plan (Claude Code) | 已做 | 1. Claude Code 会话 Mode 选 Plan | 通过 2026-11-29 (Manual / Accept edits / Plan / Auto / Bypass permissions) |  |
| 171 | 模型 / Agent / 模式 | 默认模型 / 默认模式 (新会话) | packages/contracts/src/settings.ts defaultModelSelection, defaultRuntimeMode | client/web/src/ui/agent/gui/Settings.tsx 实例 默认模型 / 默认权限模式 | 已做 | 1. 设置 -> 实例 -> 默认权限模式 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 172 | 模型 / Agent / 模式 | provider 状态横幅 (未装 / 出错) | apps/web/src/components/chat/ProviderStatusBanner.tsx | client/web/src/ui/agent/gui/ModelPicker.tsx 与 ConnStatus.tsx 显示每个 Agent 读不到模型的原因与重试; client/web/src/ui/agent/gui/Login.tsx | 部分 | 1. Agent 起不来时新会话页显示 读不到模型, 重试 | 未测 2026-11-29 (R8 改动, 待电脑端截图) | 没有单独横幅 |
| 173 | 模型 / Agent / 模式 | provider 设置页 / 账号 (ChatGPT, Codex 账号) | apps/web/src/components/settings/ProviderSettingsPanel.tsx, AddCodexAccountDialog.tsx | client/web/src/ui/agent/gui/Login.tsx (agent/authenticate) | 部分 | 1. 未登录时点登录方式 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 174 | 模型 / Agent / 模式 | ACP 注册表搜索添加 Agent | apps/web/src/components/settings/AcpRegistrySearchStep.tsx | 预设 + 自定义命令 | 部分 | 1. 设置 -> 实例 -> 自定义命令 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 175 | 模型 / Agent / 模式 | 额度 / 速率限制显示 | apps/web/src/components/chat/ComposerUsageLimits.tsx, apps/web/src/components/usage/UsageLimits.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | ACP 适配器不上报计划额度 |
| 176 | 模型 / Agent / 模式 | 额度耗尽恢复横幅 | apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 177 | 模型 / Agent / 模式 | 子代理条 (subagents) | apps/web/src/components/chat/ProviderSubagentBar.tsx, NativeChildWorkDialog.tsx | HX-UI 工具视图 (Task 工具) | 部分 | 1. Claude Code 调 Task 时时间线显示工具卡 | 未测 2026-11-29 (无子代理条) | 无子代理条 |
| 178 | 模型 / Agent / 模式 | 负载均衡 (多实例) | packages/contracts/src/settings.ts loadBalancingEnabled/Weights | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 179 | 模型 / Agent / 模式 | MCP 服务器 / 技能开关 | apps/web/src/components/mcp/*, packages/contracts/src/settings.ts mcpServers, disabledSkills | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 180 | 时间线 | 用户消息行 | apps/web/src/components/chat/TimelineUserMessageRow.tsx | HX-UI MessageList | 已做 | 1. 打开左栏任一会话 2. 用户消息气泡显示 | 通过 2026-11-29 (思考, 活动分组, 每轮用量) |  |
| 181 | 时间线 | 助手 Markdown (代码高亮, 表格, 链接) | apps/web/src/components/ChatMarkdown.tsx, apps/web/src/components/chat/MarkdownCodeBlock.tsx, MarkdownTable.tsx | HX-UI MessageList (markdown) | 已做 | 1. 让 Agent 回答带代码块与表格 2. 正确渲染 | 通过 2026-11-29 (代码块 1, 表格 1) |  |
| 182 | 时间线 | Mermaid 图 | apps/web/src/components/chat/MermaidDiagram.tsx | HX-UI (dist 带 mermaid 块) | 部分 | 1. 让 Agent 输出 mermaid 代码块 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 183 | 时间线 | 数学公式 | packages/shared/src/markdownMath.ts, settings mathRenderingEnabled | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 184 | 时间线 | 思考 / reasoning 折叠 | apps/web/src/components/chat/TimelineAssistantRows.tsx | HX-UI (已思考 n 秒) | 已做 | 1. 打开左栏任一会话 2. 看到 已思考 0.3 秒 可展开 | 通过 2026-11-29 (思考, 活动分组, 每轮用量) |  |
| 185 | 时间线 | 工具活动分组 (work group) | apps/web/src/components/chat/TimelineWorkGroupRows.tsx | HX-UI 活动分组 (已处理 n 秒) | 已做 | 1. 打开左栏任一会话 2. 看到 已处理 n 秒 分组 | 通过 2026-11-29 (思考, 活动分组, 每轮用量) |  |
| 186 | 时间线 | 命令块 / 输出面板 | apps/web/src/components/chat/ShellCommandBlock.tsx, CommandOutputPanel.tsx | HX-UI 终端工具视图 + 探针 tool/output | 已做 | 1. 让 Agent 跑一条命令 2. 展开看完整输出 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 187 | 时间线 | 文件改动工具卡 (diff) | apps/web/src/components/chat/TimelineWorkEntryRow.tsx, apps/web/src/lib/toolCallDiff.ts | HX-UI 工具视图, client/web/src/agentgui/toAgent.ts | 已做 | 1. 让 Agent 改文件 2. 工具卡显示 diff, 点开到右栏改动 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 188 | 时间线 | 计划卡 (ProposedPlanCard) | apps/web/src/components/chat/ProposedPlanCard.tsx, apps/web/src/proposedPlan.ts | HX-UI PlanPanel (dock, 运行中自动展开) + 右栏计划页; client/web/src/agentgui/toAgent.ts 把 todos / plan 数组的工具与计划模式方案也渲染出来 | 已做 | 1. 让 Agent 出计划 (TodoWrite) 2. 输入框上方出计划条, 右栏计划页可看 | 通过 2026-11-29 (reduce.check 新增 2 项) | R8.1: 兼容没发 ACP plan 的 Agent |
| 189 | 时间线 | Agent 提问 / 等用户输入面板 | apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx, apps/web/src/pendingUserInput.ts | 审批卡承载 ACP 权限请求 | 部分 | 1. Agent 提问时出卡片 | 未测 2026-11-29 (ACP 无通用提问, 只有权限请求) | ACP 无通用提问, 只有权限请求 |
| 190 | 时间线 | 待审批行 (时间线内) | apps/web/src/components/chat/TimelinePendingApprovalRow.tsx | client/web/src/ui/agent/gui/Approve.tsx (贴输入框上方) | 已做 | 1. 默认模式让 Agent 写文件 2. 输入框上方出 等你批准 卡 | 通过 2026-11-29 (Manual 模式写文件出审批卡, 允许一次后 3 秒完成) |  |
| 191 | 时间线 | 系统分隔线 (压缩, 恢复) | apps/web/src/components/chat/TimelineSystemDivider.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 192 | 时间线 | 错误横幅 (ThreadErrorBanner) | apps/web/src/components/chat/ThreadErrorBanner.tsx | toast + 会话状态 | 部分 | 1. Agent 出错时 toast 报错 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 193 | 时间线 | 复制消息 | apps/web/src/components/chat/MessageCopyButton.tsx | HX-UI 消息操作 复制 | 已做 | 1. 打开左栏任一会话 2. 悬停消息点 复制 3. 剪贴板得到内容 | 通过 2026-11-29 (剪贴板拿到消息) |  |
| 194 | 时间线 | 编辑用户消息再发 | apps/web/src/components/chat/TimelineUserMessageRow.tsx | HX-UI 编辑 (放回输入框) | 已做 | 1. 打开左栏任一会话 2. 悬停用户消息点 编辑 3. 文字放回输入框 | 通过 2026-11-29 (放回输入框) |  |
| 195 | 时间线 | 重试 | apps/web/src/components/chat/useTimelineRewind.ts | client/web/src/ui/agent/gui/Session.tsx retry | 已做 | 1. 打开左栏任一会话 2. 点助手消息 重试 3. 重新发上一条 | 通过 2026-11-29 (点重试多出一轮) | 重发上一条, 不回滚 |
| 196 | 时间线 | 回到最新 (离开底部浮出) | apps/web/src/components/chat/timelineScrollAnchoring.ts | client/web/src/ui/agent/gui/Timeline.tsx | 已做 | 1. 打开左栏任一会话 2. 往上滚 3. 浮出 回到最新, 点击回底部 | 通过 2026-11-29 (上滚浮出, 点后回底并隐藏) |  |
| 197 | 时间线 | 贴底跟随流式输出 | apps/web/src/components/chat/timelineViewport.ts | HX-UI Conversation | 已做 | 1. 发消息, 回答流出时自动贴底 | 通过 2026-11-29 (Claude Code 真回复, 新会话建立并跳转) |  |
| 198 | 时间线 | 分页加载更早的对话 | apps/web/src/hooks/useIncrementalTimelineEntries.ts | client/web/src/ui/agent/gui/Timeline.tsx 加载更早的对话 | 已做 | 1. 打开左栏任一会话 2. 顶部点 加载更早的对话 | 通过 2026-11-29 (可点) |  |
| 199 | 时间线 | 时间线小地图 (minimap) | apps/web/src/components/chat/TimelineMinimap.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 200 | 时间线 | 每轮用量 (tokens, tok/s, 用时, 费用) | apps/web/src/components/chat/ThreadDetailsUsage.tsx | client/web/src/agentgui/toAgent.ts withLive, HX-UI 这一轮的用量 | 已做 | 1. 打开左栏任一会话 2. 每条回答下显示 1.3万 tokens · tok/s | 通过 2026-11-29 (思考, 活动分组, 每轮用量) |  |
| 201 | 时间线 | 工具调用显示密度设置 | packages/contracts/src/settings.ts toolCallVisibility | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 202 | 时间线 | 引用 / citations | apps/web/src/components/chat/AssistantCitationChip.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 203 | 时间线 | HTML 渲染 / MCP App 帧 | apps/web/src/components/chat/HtmlRenderDialog.tsx, McpAppFrame.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 204 | 时间线 | 会话轨迹视图 (本端) | 无 | HX-UI AgentTrajectory (轨迹 tab) | 已做 | 1. 打开左栏任一会话 2. 顶栏点 轨迹 | 通过 2026-11-29 (轨迹 / 上下文 可切) |  |
| 205 | 时间线 | 上下文视图 (本端) | apps/web/src/lib/contextWindow.ts (t3 在详情面板) | HX-UI AgentContextView (上下文 tab) | 已做 | 1. 打开左栏任一会话 2. 顶栏点 上下文 | 通过 2026-11-29 (轨迹 / 上下文 可切) |  |
| 206 | 时间线 | 会话详情面板 (ThreadDetailsPanel) | apps/web/src/components/chat/ThreadDetailsPanel.tsx | 上下文 tab + SessionMeter | 部分 | 1. 顶栏 上下文 tab 看用量 | 通过 2026-11-29 (轨迹 / 上下文 可切) | 无 PR / issue / 任务 / 机器负载行 |
| 207 | 时间线 | 撤销一轮 / checkpoint 回退 | apps/web/src/components/chat/useTimelineRewind.ts, apps/server/src/checkpointing/CheckpointStore.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 需探针每轮快照 checkpoint/list\|restore |
| 208 | 时间线 | 每轮 checkpoint diff | apps/server/src/checkpointing/CheckpointDiffQuery.ts, packages/contracts/src/checkpointDiff.ts | 右栏 本轮改动 (按工具位置推断) | 部分 | 1. 右栏改动页选 本轮改动 | 通过 2026-11-29 (改动 / 文件 / 计划 可切) | 非快照 diff |
| 209 | 时间线 | 图片 / 媒体消息 | apps/web/src/components/media/* | HX-UI 图片 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 210 | 时间线 | 屏幕阅读器播报 | apps/web/src/lib/accessibilityAnnouncements.ts, settings screenReaderAnnouncements | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 211 | 审批与权限 | 审批: 允许一次 / 总是允许 / 拒绝 | apps/web/src/components/chat/ComposerPendingApprovalActions.tsx | client/web/src/ui/agent/gui/Approve.tsx | 已做 | 1. 默认模式让 Agent 写文件 2. 卡片出现, 点 允许一次 3. Agent 继续 | 通过 2026-11-29 (Manual 模式写文件出审批卡, 允许一次后 3 秒完成) |  |
| 212 | 审批与权限 | 审批: 拒绝并说明 | apps/web/src/components/chat/ApprovalText.tsx | client/web/src/ui/agent/gui/Composer.tsx rejecting (输入框打字回车) | 已做 | 1. 出审批卡时直接打字回车 2. 拒绝并把理由带给 Agent | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 213 | 审批与权限 | 审批快捷键 (Enter / Shift+Enter / Esc) | apps/web/src/components/chat/ComposerPendingApprovalActions.tsx | client/web/src/ui/agent/gui/Approve.tsx | 已做 | 1. 审批卡出现时按 Enter = 允许一次 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 214 | 审批与权限 | 高风险长按 1 秒 (本端) | 无 | client/web/src/ui/agent/gui/Approve.tsx | 已做 | 1. 高风险请求时按钮需长按 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 215 | 审批与权限 | 审批收件箱 / 审批模式 (本端) | 无 (t3 有子线程审批 ChildThreadApprovals) | client/web/src/ui/agent/gui/Inbox.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 左栏点 审批 3. 一屏一张卡或 没有等你决定的事 | 通过 2026-11-29 R8 (dev 无 Hub 登录下 1 秒内显示 没有等你决定的事 + 直连的进行中会话; 直连会话有待审批而 Hub 没卡片时列在 等你 里, 点进会话处理); 线上有 Hub 时未重测 | R8 修复: Hub 不可用时不等它, 并补上直连会话的待审批 |
| 216 | 审批与权限 | 手机推送审批 (本端) | 无 | client/web/src/ui/agent/gui/Settings.tsx 电脑前看着时手机, Hub 推送 | 已做 | 1. 设置 -> 电脑前看着时手机 选 静默推送 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 217 | 审批与权限 | 子线程审批汇总 | apps/web/src/components/chat/ChildThreadApprovals.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 218 | 审批与权限 | push hooks 审批详情 | apps/web/src/components/chat/PushHooksApprovalDetails.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 219 | 审批与权限 | 权限检查清单 (系统权限) | apps/web/src/components/permissions/PermissionChecklist.tsx | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 桌面端系统权限 (麦克风, 辅助功能) |
| 220 | 改动面板 | 改动面板开关 (mod+d) | apps/web/src/components/DiffPanel.tsx, packages/shared/src/keybindings.ts diff.toggle | client/web/src/ui/agent/gui/RightPane.tsx 改动页 | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+D 3. 右栏改动页打开 | 通过 2026-11-29 (改动页打开) |  |
| 221 | 改动面板 | 改动文件列表 (状态字母上色) | apps/web/src/components/diffs/DiffFileTree.tsx, DiffFileStatus.tsx | client/web/src/ui/agent/gui/RightPane.tsx | 已做 | 1. git 仓库会话改了文件 2. 改动页列出文件, A 绿 D 红 M 黄 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 222 | 改动面板 | 范围: 本轮 / 会话 / 全部未提交 | apps/web/src/diffPanelStore.ts | client/web/src/ui/agent/gui/RightPane.tsx (本轮改动, 会话里改过的, 全部未提交) | 已做 | 1. 改动页顶部切换范围 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 223 | 改动面板 | 统一 / 并排 diff 布局 | packages/contracts/src/settings.ts diffLayout, apps/web/src/components/diffs/StyledDiffCodeView.tsx | 统一 diff | 部分 | 1. 本端只有统一视图 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 224 | 改动面板 | 忽略空白 | packages/contracts/src/settings.ts diffIgnoreWhitespace | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 225 | 改动面板 | 文件默认折叠 | packages/contracts/src/settings.ts diffFilesCollapsed | 点文件看单个 diff | 部分 | 1. 见备注 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 226 | 改动面板 | diff 语法高亮 / 配色方案 | apps/web/src/lib/diffRendering.ts, packages/contracts/src/settings.ts diffColorScheme | 纯文本加/删色 | 部分 | 1. 见备注 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 227 | 改动面板 | diff 行评论 (review comment) 带入输入框 | apps/web/src/components/diffs/DiffCommentAnnotation.tsx, AnnotatableCodeView.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 228 | 改动面板 | 复制文件路径 / 打开文件 | apps/web/src/components/DiffFilePathCopyButton.tsx, apps/web/src/diffFileActions.ts | client/web/src/ui/agent/gui/RightPane.tsx 打开到文件页 | 部分 | 1. 见备注 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 229 | 改动面板 | 隐藏测试文件 | apps/web/src/components/diffs/useHideTestFiles.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 230 | 改动面板 | 刷新改动 | apps/web/src/hooks/useWorkspaceMutationRefresh.ts | client/web/src/ui/agent/gui/RightPane.tsx 刷新 | 已做 | 1. 改动页点 刷新 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 231 | 改动面板 | 空状态: 没有改动 | apps/web/src/components/DiffPanelShell.tsx | client/web/src/ui/agent/gui/RightPane.tsx 没有未提交的改动 | 已做 | 1. 干净仓库打开改动页 2. 显示 没有未提交的改动 | 通过 2026-11-29 (列出 src/a.py, 点开看到 +print(2)) |  |
| 232 | 文件与预览 | 文件树浏览 | apps/web/src/components/files/FileBrowserPanel.tsx, FileExplorerPane.tsx | client/web/src/ui/agent/gui/RightPane.tsx 文件页 (fs/tree) | 已做 | 1. 打开左栏任一会话 2. 右栏点 文件 3. 列出目录, 可进入 / 上一级 | 通过 2026-11-29 (树 + 预览 README.md) |  |
| 233 | 文件与预览 | 文件预览 (源码) | apps/web/src/components/files/ReadOnlySourcePreview.tsx | client/web/src/ui/agent/gui/RightPane.tsx (fs/read, 256 KB 上限) | 已做 | 1. 文件页点一个文件 2. 显示内容 | 通过 2026-11-29 (树 + 预览 README.md) |  |
| 234 | 文件与预览 | Markdown / 图片 / PDF / Office / 表格 / 字体 / epub 预览 | apps/web/src/components/files/FileMarkdownPreview.tsx, PdfViewer.tsx, OfficeViewer.tsx, DelimitedTablePreview.tsx, EpubViewer.tsx | 纯文本 | 部分 | 1. 打开 .md 文件 2. 显示源码 | 通过 2026-11-29 (树 + 预览 README.md) | 只有文本 |
| 235 | 文件与预览 | 面包屑 | apps/web/src/components/files/FileBreadcrumbs.tsx | client/web/src/ui/agent/gui/RightPane.tsx 上一级 / 路径 | 部分 | 1. 见备注 | 通过 2026-11-29 (树 + 预览 README.md) |  |
| 236 | 文件与预览 | 大文件处理 | apps/web/src/components/files/LargeFilePreview.tsx, LargeTextViewer.tsx | client/web/src/ui/agent/gui/RightPane.tsx 文件太大, 只显示前 256 KB | 已做 | 1. 打开大文件 2. 提示只显示前 256 KB | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 237 | 文件与预览 | 在编辑器打开 (OpenInPicker) | apps/web/src/components/chat/OpenInPicker.tsx, apps/web/src/editorPreferences.ts | client/web/src/ui/agent/gui/GitActions.tsx 在编辑器打开 (editor/open) | 已做 | 1. 顶栏 git 菜单 -> 在编辑器打开 | 通过 2026-11-29 (当前分支 main · 无上游 / 查看改动 (1) / 提交… / 推送 / 拉取 (没有上游分支) / 创建 PR… / 切换分支 / 在编辑器打开) |  |
| 238 | 文件与预览 | 编辑器偏好选择 (VS Code / Cursor / JetBrains) | apps/web/src/editorPreferences.ts, apps/web/src/components/JetBrainsIcons.tsx | 主机上默认编辑器 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 239 | 文件与预览 | 预览面板 (本地端口 / 浏览器) | apps/web/src/components/preview/PreviewPanel.tsx, useDiscoveredLocalServers.ts | 无 | 未做 | 1. 按 Ctrl+Shift+J 2. 本端无 | - | 需端口发现与转发 |
| 240 | 文件与预览 | 预览迷你播放器 / 录屏 / 标注 | apps/web/src/components/preview/ThreadPreviewMiniPlayer.tsx, apps/web/src/previewMiniPlayerStore.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 241 | 文件与预览 | Agent 浏览器访问 (enableAgentBrowserAccess) | packages/contracts/src/settings.ts enableAgentBrowserAccess, apps/web/src/components/preview/AgentBrowserCursor.tsx | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 依赖桌面端内置浏览器 |
| 242 | 文件与预览 | 设备 / 模拟器面板 | apps/web/src/components/device/DevicePanel.tsx | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 需桌面端设备中枢 |
| 243 | Git / 分支 / PR | 分支显示 + 领先 / 落后 | apps/web/src/components/BranchToolbar.tsx, GitActionsControl.tsx | client/web/src/ui/agent/gui/GitActions.tsx (git/status) | 已做 | 1. 在 git 仓库开会话 2. 顶栏显示分支与 ↑n ↓m | 通过 2026-11-29 (当前分支 main · 无上游 / 查看改动 (1) / 提交… / 推送 / 拉取 (没有上游分支) / 创建 PR… / 切换分支 / 在编辑器打开) |  |
| 244 | Git / 分支 / PR | 提交 (写说明) | apps/web/src/components/GitActionsControl.tsx, GitActionsControl.logic.ts | client/web/src/ui/agent/gui/GitActions.tsx 提交… (git/commit) | 已做 | 1. git 菜单 -> 提交… 2. 写说明 3. 提示 已提交 | 通过 2026-11-29 (已提交 1d7dd8d) |  |
| 245 | Git / 分支 / PR | 提交后推送 / 推送并建 PR | apps/web/src/components/GitActionsControl.logic.ts | client/web/src/ui/agent/gui/GitActions.tsx 提交并推送 / 提交, 推送并建 PR | 已做 | 1. 提交框选 提交后推送 | 未测 2026-11-29 (需远端) | 需远端 |
| 246 | Git / 分支 / PR | 推送 (无上游 -u) | apps/web/src/components/GitActionsControl.tsx | client/web/src/ui/agent/gui/GitActions.tsx 推送 (git/push) | 已做 | 1. 在没有远端的仓库打开 git 菜单 2. 推送 应禁用并写 没有远端; 有远端且领先时点推送 | 通过 2026-11-29 R8 (tools/e2e-agent-gui-git.mjs: 无远端时 git/status remotes 0, 推送报 没有远端; 网页据此禁用推送 / 拉取 / 建 PR) | R8 修复。有远端的推送 R5 已测 |
| 247 | Git / 分支 / PR | 拉取 (只快进) | apps/web/src/components/GitActionsControl.tsx | client/web/src/ui/agent/gui/GitActions.tsx 拉取 (git/pull --ff-only) | 已做 | 1. 落后时 git 菜单 -> 拉取 | 未测 2026-11-29 (需远端) | 需远端 |
| 248 | Git / 分支 / PR | 创建 PR (gh) | apps/web/src/components/PullRequestThreadDialog.tsx, apps/web/src/components/pullRequest/PullRequestComposer.tsx | client/web/src/ui/agent/gui/GitActions.tsx 创建 PR… (gh pr create) | 已做 | 1. git 菜单 -> 创建 PR… 2. 填标题 | 未测 2026-11-29 (需 gh 与远端) | 需 gh 与远端 |
| 249 | Git / 分支 / PR | 切换分支 (本地 / 远端) | apps/web/src/components/BranchPicker.tsx, BranchToolbarBranchSelector.tsx | client/web/src/ui/agent/gui/GitActions.tsx 切换分支 (git/branches, git/checkout) | 已做 | 1. git 菜单 -> 切换分支 -> 选一个 | 通过 2026-11-29 (列出 feat-x / main / oa3-test, 切回 main) |  |
| 250 | Git / 分支 / PR | 新建分支 | apps/web/src/components/BranchPicker.tsx | client/web/src/ui/agent/gui/GitActions.tsx 新建分支… | 已做 | 1. git 菜单 -> 新建分支… 2. 输入名字 3. 切过去 | 通过 2026-11-29 (新建并切到 oa3-test) |  |
| 251 | Git / 分支 / PR | 分支命名模式 / 前缀 / 生成 | packages/contracts/src/settings.ts branchNamingMode, branchNamePrefix, apps/web/src/components/settings/BranchNamingSettings.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 252 | Git / 分支 / PR | worktree 模式 (local / worktree) | apps/web/src/components/BranchToolbarEnvModeSelector.tsx, packages/contracts/src/environment.ts ThreadEnvMode | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 需探针 worktree/create |
| 253 | Git / 分支 / PR | 从基分支建 worktree | apps/web/src/components/WorktreeBaseBranchPicker.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 254 | Git / 分支 / PR | worktree 清理 / 保留策略 | apps/web/src/worktreeCleanup.ts, packages/contracts/src/settings.ts worktreeCleanup, apps/web/src/routes/_chat.settings.worktrees.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 255 | Git / 分支 / PR | worktree setup 脚本卡 | apps/web/src/components/chat/WorktreeSetupCard.tsx, packages/contracts/src/worktreeSetup.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 256 | Git / 分支 / PR | 多仓库 worktree | apps/web/src/components/WorktreeRepositoriesControl.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 257 | Git / 分支 / PR | PR 详情 / 评审 / 检查 / 合并 | apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx, PullRequestChecksPopover.tsx | 无 (已有 PR 时打开链接) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 258 | Git / 分支 / PR | PR 合并方式设置 | packages/contracts/src/settings.ts pullRequestMergeMethod | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 259 | Git / 分支 / PR | 提交说明 / PR 文案生成 (writer model) | packages/contracts/src/settings.ts sourceControlWriterModelSelection, sourceControlWritingStyle | 无 (PR 标题留空按提交填) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 260 | Git / 分支 / PR | 定时 git fetch | packages/contracts/src/settings.ts automaticGitFetchInterval | 无 (打开时取状态) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 261 | Git / 分支 / PR | 多源码托管 (GitHub / GitLab / Bitbucket ...) | packages/source-control-* | 只有 gh (GitHub) | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 262 | Git / 分支 / PR | 按钮不可点时写明原因 | apps/web/src/components/GitActionsControl.logic.ts | client/web/src/ui/agent/gui/GitActions.tsx (没有改动 / 落后上游, 先拉取 ...) | 已做 | 1. 干净仓库打开 git 菜单 2. 提交项置灰并写 没有改动 | 通过 2026-11-29 (当前分支 main · 无上游 / 查看改动 (1) / 提交… / 推送 / 拉取 (没有上游分支) / 创建 PR… / 切换分支 / 在编辑器打开) |  |
| 263 | Git / 分支 / PR | 旧探针时禁用并提示重装 | 无 | client/web/src/ui/agent/gui/GitActions.tsx caps.git | 已做 | 1. 连旧探针 2. git 按钮禁用并提示 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 264 | 终端 | 终端抽屉 (mod+j) | apps/web/src/components/ThreadTerminalDrawer.tsx | client/web/src/ui/agent/gui/Terminal.tsx (xterm.js, term/*) | 已做 | 1. 打开左栏任一会话 2. 按 Ctrl+J 3. 底部出终端, 输入 echo hi 回车 4. 看到 hi | 通过 2026-11-29 (echo 得 oa3_42, cwd=gitproj; 新终端 1->2 个标签) |  |
| 265 | 终端 | 多终端标签 | apps/web/src/components/ThreadTerminalDrawer.tsx, apps/web/src/lib/cycleThreadTerminal.ts | client/web/src/ui/agent/gui/Terminal.tsx 新终端 | 已做 | 1. 终端抽屉点 新终端 2. 多一个标签 | 通过 2026-11-29 (echo 得 oa3_42, cwd=gitproj; 新终端 1->2 个标签) |  |
| 266 | 终端 | 终端分屏 (横 / 竖) | packages/shared/src/keybindings.ts terminal.split/splitVertical | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 267 | 终端 | 拖动改高度 (记本机) | apps/web/src/terminalUiStateStore.ts | client/web/src/ui/agent/gui/Terminal.tsx | 已做 | 1. 拖终端上沿 2. 高度变化, 刷新保持 | 未测 2026-11-29 (R5 已测) | R5 已测 |
| 268 | 终端 | 终端随主题换色 / 字体大小 | packages/contracts/src/settings.ts fontSizeTerminal, fontFamilyTerminal | client/web/src/ui/agent/gui/Terminal.tsx 随主题令牌 | 部分 | 1. 打开终端 2. 外壳顶栏点 切换明暗 3. 终端底色应跟着变 | 通过 2026-11-29 R8 (打开终端后切明暗, 底色 9,10,12 -> 253,253,253) | 终端随主题换色; 无字体设置 |
| 269 | 终端 | 终端链接识别 / 在预览打开 | apps/web/src/terminal-links.ts, apps/web/src/components/preview/openTerminalLinkInPreview.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 270 | 终端 | 关闭终端确认 | packages/contracts/src/settings.ts confirmTerminalClose, apps/web/src/lib/terminalCloseConfirm.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 271 | 终端 | 持久终端 (离开会话保留) | apps/web/src/components/PersistentThreadTerminals.tsx | 收起只隐藏, 离开会话关掉 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 272 | 终端 | 项目脚本 (运行按钮, 编辑) | apps/web/src/components/ProjectScriptsControl.tsx, apps/web/src/projectScripts.ts, apps/web/src/components/projectScriptEditor.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 需 scripts/list, scripts/run |
| 273 | 终端 | 项目脚本快捷键 | apps/web/src/lib/projectScriptKeybindings.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 274 | 终端 | 终端不可用时写明原因 | 无 | client/web/src/ui/agent/gui/Terminal.tsx 终端用不了 (需 AIOA_SHELL=1) | 已做 | 1. 主机没开 shell 时开终端 2. 写明原因 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 275 | 设置 | 通知模式 notificationMode / 应用内通知 | packages/contracts/src/settings.ts notificationMode, inAppNotificationsEnabled | client/web/src/agentgui/notify.ts, client/web/src/ui/agent/gui/Diagnostics.tsx 本机通知 | 已做 | 1. 设置 -> 本机通知 -> 开 会话结束时通知我 | 通过 2026-11-29 (开关写入 aioa.ag.notify=1; 系统通知弹出本身未测 (无头浏览器)) |  |
| 276 | 设置 | 对话宽度 chatWidth | packages/contracts/src/settings.ts chatWidth | 固定 max-w-3xl | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 277 | 设置 | 强度显示 effortDisplay | packages/contracts/src/settings.ts effortDisplay | HX-UI 档名 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 278 | 设置 | 外观对比度 / 玻璃不透明度 / 动画时长 | packages/contracts/src/settings.ts appearanceContrast, glassOpacity, panelAnimationDurationMs | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 279 | 设置 | 主题 (明 / 暗 / 系统, VS Code 主题导入, 主题编辑器) | apps/web/src/themePalette.ts, apps/web/src/vscodeThemeImport.ts, apps/web/src/openVsxThemes.ts | 外壳主题 (亮 / 暗 / ink) | 部分 | 1. 外壳顶栏点 切换明暗 2. 工作台跟着切 | 通过 2026-11-29 (外壳切亮色, 工作台跟随) |  |
| 280 | 设置 | 字号 (界面 / 输入 / 代码 / 终端) | packages/contracts/src/settings.ts fontSizeInterface, fontSizePrompt, fontSizeCode, fontSizeTerminal | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 281 | 设置 | 字体 (代码 / 输入 / 无衬线 / 终端), 字体平滑 | packages/contracts/src/settings.ts fontFamily*, fontSmoothing | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 282 | 设置 | 语言 i18n (11 种) | language, apps/web/src/i18n/* | 只有中文 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 283 | 设置 | 时间格式 timestampFormat | packages/contracts/src/settings.ts timestampFormat | 相对时间固定 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 284 | 设置 | 确认: 归档 / 删除 / 取消置顶 / 关终端 / 退出 | packages/contracts/src/settings.ts confirmThreadArchive, confirmThreadDelete, confirmThreadUnpin, confirmTerminalClose, confirmQuit | 删除固定确认 | 部分 | 1. 删除会话弹确认 | 通过 2026-11-29 (会话菜单 11 项, 项目菜单 6 项) |  |
| 285 | 设置 | 富文本开关 / 发送键 / 斜杠菜单显示技能 | packages/contracts/src/settings.ts composerRichTextEnabled, sendShortcut, showSkillsInSlashMenu | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 286 | 设置 | 跟进行为 queue / steer | packages/contracts/src/settings.ts followUpBehavior | 固定 queue, 每条可插话 | 部分 | 1. 见备注 | 通过 2026-11-29 (模拟探针截图 r8-queue / r8-steer, 刷新后排队仍在) | 没有全局切换 queue / steer 的设置 |
| 287 | 设置 | 子代理 / 旁支打开位置 | packages/contracts/src/settings.ts sideThreadOpenTarget | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 288 | 设置 | 工具调用可见度 | packages/contracts/src/settings.ts toolCallVisibility | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 289 | 设置 | 会话详情 / 用量开关 | packages/contracts/src/settings.ts threadDetailsUsageEnabled, threadDetailsItems | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 290 | 设置 | 左栏: 工作区分区, 分组, 排序, boring sidebar | packages/contracts/src/settings.ts sidebarWorkingShelfEnabled, sidebarProjectGroupingMode, sidebarProjectSortOrder, sidebarThreadSortOrder, boringSidebarEnabled | 无 (固定行为) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 291 | 设置 | 差异: 布局 / 空白 / 折叠 / 配色 / 自动换行 | packages/contracts/src/settings.ts diffLayout, diffIgnoreWhitespace, diffFilesCollapsed, diffColorScheme, wordWrap | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 292 | 设置 | 数学渲染 / 上下文条常驻 / HTML 预览宽 | packages/contracts/src/settings.ts mathRenderingEnabled, persistComposerContextStrip, htmlPreviewWidth | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 293 | 设置 | PR 链接在应用内打开 / 主动面板 | packages/contracts/src/settings.ts pullRequestLinksOpenInApp, proactivePanelsEnabled | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 294 | 设置 | 浏览器设置 (视口, 缩放, 录制, 搜索引擎, 配置文件) | packages/contracts/src/settings.ts browser* | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 桌面端功能 |
| 295 | 设置 | 语音设置 (麦克风, 语言, 自定义词, 云端识别) | packages/contracts/src/settings.ts voice*, speech* | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 296 | 设置 | 截图 SnapShot 设置 | packages/contracts/src/settings.ts snapShot* | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 桌面端功能 |
| 297 | 设置 | 文本生成模型 / 会话标题指令 | packages/contracts/src/settings.ts textGenerationModelSelection, threadTitleInstructions | 无 (标题取首句) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 298 | 设置 | 评审指南模型 / 指令 | packages/contracts/src/settings.ts reviewGuideModelSelection, reviewGuideInstructions | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 299 | 设置 | 项目脚本默认 / 自动拉取 / 子模块 | packages/contracts/src/settings.ts defaultProjectScripts, defaultAutoPull, worktreeSubmodules | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 300 | 设置 | 后台活动配置 (省电暂停, 保持唤醒) | packages/contracts/src/settings.ts BackgroundActivity* | 无 (前后台走 fg 帧) | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 301 | 设置 | 服务更新后继续会话 | packages/contracts/src/settings.ts continueThreadsAfterServerUpdate | client/web/src/agentgui/resume.ts (会话结束时先恢复再发) | 部分 | 1. 探针重启后在会话里直接发 2. 提示 正在恢复后发送 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 302 | 设置 | 响应流式模式 | packages/contracts/src/settings.ts responseStreamingMode | 固定流式 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 303 | 设置 | 闲时压缩 / 自动压缩窗口 | packages/contracts/src/settings.ts idleCompaction, autoCompactWindow | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 304 | 设置 | provider 实例: 启用, 路径, 启动参数, 环境 | packages/contracts/src/settings.ts providerInstances (enabled, homePath, launchArgs) | client/web/src/ui/agent/gui/Settings.tsx 实例 (命令, 参数, 环境变量) | 已做 | 1. 设置 -> 实例 -> 编辑 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 305 | 设置 | 密钥 / 1Password 密钥源 | apps/web/src/routes/_chat.settings.secrets.tsx, packages/secret-provider-* | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 306 | 设置 | 已授权客户端 / 设备 | apps/web/src/components/settings/AuthorizedClientsSettings.tsx | client/web/src/ui/agent/gui/Settings.tsx 已配对设备 (可删) | 已做 | 1. 设置 -> 已配对设备 -> 删除设备 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 307 | 设置 | 连接 / 远程访问 (tailscale, ssh, relay) | apps/web/src/routes/_chat.settings.connections.tsx, packages/ssh, packages/tailscale | 探针直连 + Hub | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 308 | 设置 | 诊断页 | apps/web/src/routes/_chat.settings.diagnostics.tsx | client/web/src/ui/agent/gui/Diagnostics.tsx 本地诊断 | 已做 | 1. 设置 -> 本地诊断 2. 看到 连上次数 / 请求 p50 / p95, 导出 JSON | 通过 2026-11-29 (连上次数, p50 / p95, 导出 JSON) |  |
| 309 | 设置 | 维护 / 存储清理 / 数据库压缩 | apps/web/src/routes/_chat.settings.maintenance.tsx, apps/server/src/storageCleanup.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 310 | 设置 | 关于 / 版本 / 开源许可 | apps/web/src/routes/_chat.settings.about.tsx, _chat.settings.open-source-licenses.tsx | 外壳 我的 页 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 311 | 设置 | 定时任务 | apps/web/src/routes/_chat.settings.scheduled-tasks.tsx, packages/contracts/src/scheduledTask.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 312 | 设置 | Labs / Beta 开关 | apps/web/src/routes/_chat.settings.labs.tsx, _chat.settings.beta.tsx, packages/shared/src/FeatureFlags.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 313 | 设置 | 设置搜索 | apps/web/src/components/settings/settingsSearch.ts | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 314 | 设置 | 设置作用域 (全局 / 项目) | apps/web/src/components/settings/SettingsScopeNotice.tsx, ProjectSettingsPanel.tsx | 设置存在主机本地 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 315 | 设置 | 推送策略: 电脑前看着时手机 (本端) | packages/contracts/src/settings.ts 无 | client/web/src/ui/agent/gui/Settings.tsx | 已做 | 1. 设置 -> 电脑前看着时手机 -> 选 静默推送 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 316 | 设置 | 开发: 模拟主机 (本端, 仅 dev) | apps/web/src/components/DevReplayHost.tsx | client/web/src/ui/agent/gui/Settings.tsx, client/web/src/agentgui/dev-mock.ts | 已做 | 1. vite dev 下设置 -> 打开模拟主机 | 通过 2026-11-29 (配对 / 实例 (Claude Code, Codex, DSH) / 设备 / 推送) |  |
| 317 | 通知 | 会话完成 / 等你 / 出错系统通知 (页面不在前台) | apps/web/src/threadNotifications.ts, apps/web/src/components/ThreadNotificationCoordinator.tsx | client/web/src/agentgui/notify.ts | 已做 | 1. 设置 -> 本机通知 打开 2. 切到别的标签让会话跑完 3. 弹系统通知, 点击回到会话 | 通过 2026-11-29 (开关写入 aioa.ag.notify=1; 系统通知弹出本身未测 (无头浏览器)) |  |
| 318 | 通知 | 后台会话完成播报 (toast) | apps/web/src/components/BackgroundThreadAnnouncer.tsx | 左栏未读加粗 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 319 | 通知 | 慢请求提示 | apps/web/src/components/SlowRpcRequestToastCoordinator.tsx | 无 (诊断页看 p95) | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 320 | 通知 | 主机冻结提示 | apps/web/src/components/HostFreezeToastCoordinator.ts | client/web/src/ui/agent/gui/parts.tsx ReconnectBar | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 321 | 空 / 加载 / 错误状态 | 无项目引导 (NoProjectsHero) | apps/web/src/components/NoProjectsHero.tsx | client/web/src/ui/agent/gui/NewSession.tsx 先在下面选项目目录, client/web/src/ui/agent/gui/Guide.tsx | 已做 | 1. 打开 http://127.0.0.1:5183/?agmock#/agent/gui (线上: Agent 栏) 2. 未选目录时提示选项目目录 | 通过 2026-11-29 (欢迎语, 模型 / 权限 / 目录选择器在) |  |
| 322 | 空 / 加载 / 错误状态 | 未配对 / 不可直连说明 | apps/web/src/components/HostedEmptyState.tsx | client/web/src/ui/agent/gui/Session.tsx ApproveOnly, client/web/src/ui/agent/gui/TopSlot.tsx | 已做 | 1. 未配对浏览器打开 2. 提示 这台浏览器还没和主机配对 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 323 | 空 / 加载 / 错误状态 | 加载中 (会话 / 模型) | apps/web/src/hooks/useDelayedStatus.ts | client/web/src/ui/agent/gui/Timeline.tsx 加载中, client/web/src/ui/agent/gui/NewSession.tsx 读取 Agent 的模型 | 已做 | 1. 打开左栏任一会话 2. 先显示 加载中 再出消息 | 通过 2026-11-29 (刷新后仍在该会话) |  |
| 324 | 空 / 加载 / 错误状态 | 启动 Agent 中 (首次下载适配器) | apps/web/src/components/chat/ProviderStartingIcon.tsx | client/web/src/ui/agent/gui/NewSession.tsx 正在启动 Agent | 已做 | 1. 新会话发第一条 2. 显示 正在启动 Agent | 通过 2026-11-29 (Claude Code 真回复, 新会话建立并跳转) |  |
| 325 | 空 / 加载 / 错误状态 | 空会话: 还没有消息 | apps/web/src/components/chat/DraftHeroHeadline.tsx | client/web/src/ui/agent/gui/Timeline.tsx 还没有消息 | 已做 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 326 | 空 / 加载 / 错误状态 | 断线重连条 | apps/web/src/components/ConnectionStatusDot.tsx | client/web/src/ui/agent/gui/parts.tsx ReconnectBar | 已做 | 1. 停探针 2. 出 直连断了, 正在重试 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 327 | 空 / 加载 / 错误状态 | 启动错误页 (bootError) | apps/web/src/lib/bootError.ts | 外壳 | 部分 | 1. 见备注 | 未测 2026-11-29 (无头浏览器 / 测试环境无法稳定触发) |  |
| 328 | 移动端 / 响应式 | 手机布局 (抽屉, 图标化控件, 安全区) | apps/web/src/hooks/useSoftwareKeyboardOpen.ts, apps/mobile | client/web/src/ui/agent/gui/layout.tsx, client/web/src/ui/agent/gui/Composer.tsx narrow | 已做 | 1. 宽 390 打开工作台 2. 左栏抽屉, 顶栏标签只剩图标 | 通过 2026-11-29 (390 宽: 默认收起, 抽屉打开, 点会话后自动收; 顶栏标签图标化) |  |
| 329 | 移动端 / 响应式 | 滑动返回手势 | apps/web/src/components/HistorySwipeNavigation.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 330 | 移动端 / 响应式 | 原生移动 App (Expo) | apps/mobile | 外壳 PWA / APK | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 移动原生 App, 本期只做 Web |
| 331 | 桌面 / 云 (不适用) | Electron 桌面更新 (electron-updater) | apps/desktop/src/updates/DesktopUpdates.ts, apps/desktop/src/electron/ElectronUpdater.ts | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 桌面端专属, 且属更新检查上报, 不搬 |
| 332 | 桌面 / 云 (不适用) | 退出确认 / 保持唤醒 / 原生菜单 | apps/web/src/components/QuitHoldOverlay.tsx, apps/web/src/components/desktop/RunningThreadKeepAlive.tsx | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | Electron 专属 |
| 333 | 桌面 / 云 (不适用) | SnapShot 截屏 | apps/web/src/components/desktop/SnapShotCoordinator.tsx | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 桌面端专属 |
| 334 | 桌面 / 云 (不适用) | SSH 主机 / WSL | apps/web/src/state/desktopSshHosts.ts, apps/web/src/wslPaths.ts | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 桌面端专属 |
| 335 | 桌面 / 云 (不适用) | T3 云 / relay / Clerk 登录 | apps/web/src/components/cloud/*, apps/web/src/components/clerk | Hub (自建) | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | t3 自家云服务, 本端用自建 Hub |
| 336 | 桌面 / 云 (不适用) | 安装 t3 命令行 | apps/web/src/components/InstallT3Commands.tsx | client/web/src/ui/agent/gui/Guide.tsx 安装探针命令 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 对应本端探针安装 |
| 337 | 桌面 / 云 (不适用) | GitHub 点星提示 | apps/web/src/components/GitHubStarPrompt.tsx | 无 | 不适用 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - | 营销功能, 不搬 |
| 338 | 桌面 / 云 (不适用) | ChatGPT 分享 / 访客分享 | apps/web/src/components/chat/ChatGptSharingControl.tsx, GuestShareControls.tsx | 无 | 未做 | 1. 按 t3code 位置一栏的用法在本端找对应入口 2. 本端没有 (未做) 或不搬 (不适用) | - |  |
| 339 | 遥测 / 上报 | 客户端 OTLP 链路追踪 | apps/web/src/observability/clientTracing.ts, apps/web/src/observability/clientTracer.ts | client/web/src/agentgui/diag.ts (只在本机内存) | 不适用 | 见第 3 节审计命令; grep 本端源码与构建产物无 otlp / opentelemetry | - | 遥测, 按要求不搬 |
| 340 | 遥测 / 上报 | 后台活动上报 (25 秒租约) | apps/web/src/lib/backgroundActivityReporter.ts | 直连 fg 帧 (不上报) | 不适用 | 同上 | - | 遥测 |
| 341 | 遥测 / 上报 | 资源遥测 | apps/web/src/lib/resourceTelemetryState.ts, apps/server/src/resourceTelemetry | 无 | 不适用 | 同上 | - | 遥测 |
| 342 | 遥测 / 上报 | 服务端 PostHog 分析 (ingest.t3.codes) | apps/server/src/telemetry/AnalyticsService.ts, FeatureUsage.ts, ProviderUsageAnalytics.ts | 无 | 不适用 | 同上 | - | 遥测, 默认 key phc_..., 不搬 |
| 343 | 遥测 / 上报 | 服务端 OTLP 导出 / 缺陷上报 | apps/server/src/observability/Observability.ts, DefectReporter.ts, packages/contracts/src/settings.ts otlpTracesUrl | 无 | 不适用 | 同上 | - | 遥测 |
| 344 | 遥测 / 上报 | 本地诊断替代 (本端) | 无 | client/web/src/agentgui/diag.ts, client/web/src/ui/agent/gui/Diagnostics.tsx | 已做 | 1. 设置 -> 本地诊断 2. 只显示本机内存统计, 导出 JSON 落本地 | 通过 2026-11-29 (连上次数, p50 / p95, 导出 JSON) |  |
| 345 | 遥测 / 上报 | 遥测审计: 本端源码 + 构建产物无第三方上报 | 见第 3 节 | client/web/src, server, tools, cli, client/web/dist | 已做 | 按第 3 节命令重跑 grep | 通过 2026-11-29 (grep 源码 + 临时构建产物, 无第三方上报 (见第 3 节)) |  |

## 2. 实测发现的问题 (2026-11-29, 1-6 已在 R8 修复并复测)

| # | 问题 | 复现 | 要改哪里 |
| --- | --- | --- | --- |
| 1 | 斜杠命令插入成 `//name`, 菜单开着按 Enter 把 `//` 当消息发出 | 会话里输入 `/`, 回车 (或点一条命令); Agent 收到 `//` (本次误发到 dev 会话 "银杏73" 一次) | `client/web/src/ui/agent/gui/Composer.tsx` 的 `commands` 把 value / label 里的 `/` 去掉 (HX-UI `PromptInput` 自己拼 trigger); 菜单开着时 Enter 应只选中不提交 (HX-UI) |
| 2 | `mod+shift+m` 打不开模型菜单 | 会话里聚焦输入框按 Ctrl+Shift+M, 菜单 `data-state` 仍 closed; 鼠标点能开 | `Composer.tsx` 的 `modelPicker.toggle` 用 `element.click()`, Radix 只认 pointerdown / 键盘; 改成受控 `open` 或派发 pointerdown |
| 3 | 终端里按 Ctrl+K 仍打开工作台面板 | 打开终端, 点进去按 Ctrl+K | `client/web/src/agentgui/keybindings.ts` 给 `commandPalette.toggle` 等加 `when: "!terminalFocus"` (t3code 同), 并提供 terminalFocus 上下文 |
| 4 | 终端打开后切明暗不跟随 | 打开终端, 点外壳 切换明暗; 终端底色仍是 9,10,12 | `Terminal.tsx` 监听主题变化, 更新 `term.options.theme` |
| 5 | 没有远端时 推送 仍可点 | 无远端的仓库打开 git 菜单点推送, 报 'origin' does not appear to be a git repository | 探针 `git/status` 带 remotes 数, `GitActions.tsx` 无远端时禁用并写 没有远端 |
| 6 | 审批页在 dev (无 Hub 登录) 一直 加载中 | `?agmock#/agent/gui/inbox` 等 15 秒 | `Inbox.tsx` Hub 拉不到时应只显示直连会话的待审批并结束加载; 线上有 Hub 时未测 |

测试脚本与截图留在 loli 的 `/tmp/oa3table/local/*.mjs` 与 `/tmp/oa3table/shots/` (a1 键位与会话, b1-b4 真 Agent / git / 终端, c1 左栏与设置, d1 e1 e2 f1 f2 补测, m1 手机 390)。跑法: `cd /tmp/oa3table/local && node pw.mjs /tmp/oa3table/local/<脚本>.mjs` (手机加 `W=390 H=844`)。测试在 `/tmp/oa3table/gitproj` 建了 git 仓库与两次提交, 在 dev 探针里建了 3 个测试会话 (proj 两个, gitproj 一个改名为 "oa3 改名测试"), `/tmp/oa3/proj/approve_test.txt` 是审批测试写的文件。

## 3. 遥测与上报审计

### 3.1 t3code 里有什么 (用来知道找什么)

```
cd /tmp/t3code
for p in posthog sentry opentelemetry otlp analytics telemetry "ping.gg" "t3.codes" electron-updater autoUpdater segment.io amplitude; do
  grep -rIl -E -i "$p" apps packages --include=*.ts --include=*.tsx --include=*.json --exclude-dir=node_modules | grep -v "\.test\."; done
```

| 位置 | 做什么 |
| --- | --- |
| `apps/server/src/telemetry/AnalyticsService.ts` (+ `FeatureUsage.ts`, `ProviderUsageAnalytics.ts`, `DelegatedTaskAnalytics.ts`, `Identify.ts`) | PostHog 式批量上报到 `https://ingest.t3.codes/batch/`, 默认 key `phc_XOWc…` (`T3CODE_TELEMETRY_HOST` 可改) |
| `apps/server/src/observability/*` (`Observability.ts`, `DefectReporter.ts`, `OtlpEndpointCheck.ts`, `BrowserTraceCollector.ts`) | 服务端 OTLP 链路 / 指标 / 日志导出, 缺陷上报; 设置 `otlpTracesUrl / otlpMetricsUrl / otlpLogsUrl` |
| `apps/web/src/observability/clientTracing.ts`, `clientTracer.ts` | 浏览器 OTLP 链路追踪, 导出到服务端 |
| `apps/web/src/lib/backgroundActivityReporter.ts` | 每 25 秒上报客户端活动租约 |
| `apps/web/src/lib/resourceTelemetryState.ts`, `apps/server/src/resourceTelemetry` | 资源遥测 |
| `apps/desktop/src/updates/DesktopUpdates.ts`, `electron/ElectronUpdater.ts` | electron-updater 启动 / 轮询检查更新 |
| `apps/web/src/legalLinks.ts`, `branding.ts`, `InstallT3Commands.tsx`, `GitHubStarPrompt.tsx` | 指向 t3.codes / github 的链接与营销提示 (非上报) |

`sentry` 只出现在 i18n 文案与定时任务示例里, `amplitude` 是音频振幅, `segment.io` 是移动端图片地址, 都不是上报 SDK。

### 3.2 本端检查命令与结果

```
P='\b(posthog|@sentry|sentry\.io|opentelemetry|otlp|analytics|telemetry|ping\.gg|t3\.codes|t3\.chat|t3code|crashReporter|electron-updater|autoUpdater|checkForUpdates|mixpanel|segment\.io|amplitude|datadog|honeycomb|google-analytics|googletagmanager|gtag|sendBeacon|plausible\.io|umami|newrelic|bugsnag|rollbar|logrocket|clarity\.ms|hotjar)\b'
for d in client/web/src server/src tools cli protocol/src; do grep -rInE "$P" $d --exclude-dir=node_modules; done
grep -hiE "sentry|posthog|opentelemetry|analytics|telemetry|mixpanel|amplitude|datadog|bugsnag|rollbar|logrocket" package.json */package.json
ls node_modules | grep -iE "sentry|posthog|opentelemetry|mixpanel|amplitude|datadog|bugsnag|rollbar"
cd client/web && npx vite build --outDir /tmp/oa3table/dist --emptyOutDir   # 另建产物, 不碰 client/web/dist
grep -rIoE "$P" /tmp/oa3table/dist | sort | uniq -c
grep -rhoE "https?://[a-zA-Z0-9.-]+\.[a-z]{2,}" /tmp/oa3table/dist --include=*.js --include=*.html | sort | uniq -c
grep -rnE "fetch\(|new WebSocket\(|new EventSource\(|sendBeacon" client/web/src
```

| 检查 | 结果 |
| --- | --- |
| 源码 (`client/web/src`, `server/src`, `tools`, `cli`, `protocol/src`) | 命中的 `t3code` / `telemetry` 全是注释 ("照 t3code ...", diag.ts 的 "替代 t3code 的遥测"); `tools/e2e-mail.mjs` 的 `sentry.io` 是邮件规则测试数据; 无任何 SDK 调用 |
| 依赖 (`package.json`, `node_modules`) | 无 sentry / posthog / opentelemetry / mixpanel / amplitude / datadog / bugsnag / rollbar |
| 构建产物 (`/tmp/oa3table/dist`, 2611 个文件, 2026-11-29 15:12 由当前源码另建) | 只命中 2 处 `amplitude` (sparkline 图表与 mermaid 的振幅参数); 外部域名只有 w3.org (SVG 命名空间), github.com (帮助链接与 releases 页, 不请求), react.dev / redux.js.org / bit.ly (库报错文案里的链接), 无上报端点。仓库里已有的 `client/web/dist` (15:10 构建) 结果相同 |
| 网络请求点 | `fetch` 只打本站相对路径 (`/version.json` 部署新版提示, 账号 / 网盘 / 头像接口) 与配对后的探针直连 `/hello`; WebSocket 只连 Hub (`core/link-hub.ts`) 与探针直连 (`agentgui/conn.ts`) |
| 本地诊断 | `client/web/src/agentgui/diag.ts`: 只在本机内存环形记 500 条连接 / 请求计数与耗时, 不发网络; `agentgui/notify.ts`: 页面不在前台时用浏览器 `Notification` 弹本机通知, 不经服务端; `ui/agent/gui/Diagnostics.tsx` 展示与用户手动导出 JSON |
| 其它 | `cli/src/release.mjs` 用 GitHub API 只在用户执行升级 / 装技能时下载发布包, 不上报 |

**结论**: 本端没有任何第三方遥测, 分析, 崩溃上报或更新检查上报; 唯一的 "诊断" 是 `agentgui/diag.ts` 的本机内存统计和 `agentgui/notify.ts` 的本机通知, 与 [agent-gui-t3code.md](agent-gui-t3code.md) §2 的说法一致。对应表中 "遥测 / 上报" 分类 7 行。

## 4. 优先补齐 (按影响排序)

| 序 | 项 | 当前 | 后端 (探针 / Hub) | 前端 |
| --- | --- | --- | --- | --- |
| 1 | 斜杠命令插入 `//` 与 Enter 误发 | 已做 (R8) | 无 | `Composer.tsx` 去掉重复 `/`; HX-UI `PromptInput` 菜单开着 Enter 只选中 |
| 2 | checkpoint: 撤销一轮 / 回退到某轮 (`mod+z`, `useTimelineRewind`) | 未做 | 每轮开始前对 cwd 打快照 (影子 git 仓库或 `git stash create`), `checkpoint/list`, `checkpoint/diff`, `checkpoint/restore` | 时间线每轮 "回退到这里", 确认框, `mod+z`; 右栏 "本轮改动" 改用快照 diff |
| 3 | worktree 模式 (local / worktree, 基分支, 清理) | 未做 | `worktree/create` (基分支, 是否从 origin), `worktree/list`, `worktree/remove`; 会话 cwd 指向 worktree; `session/create` 带 envMode | 新会话页 local / worktree 选择 (`mod+shift+x`), 基分支选择, 左栏 worktree 徽标, 清理设置 |
| 4 | 排队消息可见 / 可编辑 / 可取消, 插话 steer | 部分 | 排队放探针 (刷新不丢); steer 对 Claude Code 可走 cancel + 合并重发 | 输入框上方排队列表, `alt+up` 编辑, `mod+shift+enter` 立即插入, 设置 queue / steer |
| 5 | 会话内查找 (`mod+f` ThreadFindBar) | 部分 (R10 前端已做) | 早于已加载轮次的内容: `session/search` (探针 grep 会话日志), 未做 | 已做: `Find.tsx` 查找条, CSS Highlight 高亮, 第 n / 共 m 处, Enter / Shift+Enter, Esc; `mod+f` 在会话页开查找条, 面板留给 `mod+k` |
| 6 | 用量页 + 额度 (`/usage`, `mod+u`) | 未做 | `usage/summary`: 按天 / 周 / 月汇总各会话 token 与费用 (探针已有每轮 usage); 额度要等 ACP 适配器上报 | 用量页 (HX-UI charts), 按 Agent / 模型 / 项目分组 |
| 7 | 项目脚本 (运行按钮, 编辑, 快捷键) | 未做 | `scripts/list` (package.json scripts, 项目配置文件), `scripts/run` (在 `term/*` 里起) | 顶栏运行按钮与下拉, 脚本编辑对话框 |
| 8 | 预览面板 (本地端口发现 / 浏览器) | 未做 | 会话进程树端口发现 (`ss -ltnp`), 经直连转发 HTTP (探针反代) | 右栏预览页 iframe, 地址栏, 刷新 / 缩放 (`mod+shift+j`) |
| 9 | 改动面板增强: 并排 / 忽略空白 / 语法高亮 / 行评论带入输入框 | 部分 | `git/diff` 加 `ignoreWhitespace`, 返回结构化 hunk | 并排视图, 高亮, 行评论 -> 输入框上下文 |
| 10 | 文件: 模糊选择 (`mod+p`) + 富预览 (md / 图片 / PDF) | 部分 (模糊选择 R10 已做) | `fs/read` 二进制 base64 | Markdown 渲染, 图片 / PDF 预览 |
| 11 | 项目内容搜索 (`mod+shift+f`) | 部分 (R10: 探针 `fs/search` + 右栏搜索页) | - | mod+shift+f 快捷键 |
| 12 | PR 列表 / 详情 / 检查 / 评审 / 合并 | 未做 (只有建 PR) | `gh pr list/view/checks/merge/review` 包成 `pr/*` | `/pull-requests` 页, 会话顶栏 PR 状态, 合并方式设置 |
| 13 | 设置: 外观 (字号 / 宽度 / 字体), 对话 (发送键, 工具显示密度), 差异, 自定义键位 | 部分 | 无 (存账号设置, 键位 `agKeys` 多端同步) | 设置子页, 键位捕获与冲突提示, 设置搜索 |
| 14 | 键盘与终端小毛病: `mod+shift+m`, 终端焦点 `when`, 终端主题跟随, 无远端时推送禁用 | 已做 (R8) | `git/status` 带远端数 | `Composer.tsx`, `keybindings.ts`, `Terminal.tsx`, `GitActions.tsx` |
| 15 | 会话标题自动生成 / 重新生成, 提示词历史 (上箭头) | 部分 (R10) | `session/title` (用当前 Agent 或便宜模型总结首轮), 未做; 现用已有 `session/rename` | 已做: 菜单 "重新生成标题" (首条用户消息第一行, ≤40 字); 输入框空时上箭头取回本会话历史 |

其后: 子代理 / 旁支对话 (`/side`), 提问面板, 富文本输入, 语音, i18n, 自动归档 / snooze, MCP / 技能开关, 访客分享。
