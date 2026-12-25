# Agent GUI 对齐 t3code (#126, 仅 Web)

工作台 "照搬 t3code" 的落地清单。t3code 原码在 [pingdotgg/t3code](https://github.com/pingdotgg/t3code) `apps/web`, 本文只记我们搬了什么, 怎么换的, 还差什么。界面方案仍以 [agent-gui-ui.md](agent-gui-ui.md) 为准。

## 1. 已搬 (行为与 t3code 一致)

| t3code | 本端 | 位置 |
| --- | --- | --- |
| 按键 -> 命令 + when 条件 (`packages/shared/src/keybindings.ts`) | 同一模型与默认键位, 只取本端有的命令 | `client/web/src/agentgui/keybindings.ts` |
| 命令面板 `mod+k`: 会话优先, 置顶在前, 命令带快捷键 | 跨主机搜会话, 命令, 切主机; 工作台内盖过全局面板 | `ui/agent/gui/Palette.tsx` |
| 左栏 `mod+b` 收起, 窄屏抽屉 | 收起记在本机; 窄屏 (< 720) 改抽屉, 切会话自动收 | `ui/agent/gui/index.tsx`, `layout.tsx` |
| 会话置顶 `mod+shift+p`, 归档 (settle) `mod+shift+s`, 复制引用 `mod+shift+c` | 右键菜单与快捷键; 归档默认收起, 搜索时也搜 | `ui/agent/gui/SidebarTree.tsx`, `agentgui/prefs.ts` |
| 未读: 完成后没看过的会话加粗 + 蓝点 | 以打开会话时的 `updated` 为已读线 | 同上 |
| 项目文件夹可折叠 (`SidebarProjectFolderHeader.tsx`) | 文件夹树: 项目 (按 cwd 自动成组) + 自建文件夹多级嵌套, 折叠记在本机, 结构存账号设置多端同步, 见 1.2 | `ui/agent/gui/SidebarTree.tsx`, `SessionTree.tsx`, `agentgui/tree*.ts` |
| 会话右键菜单 (`threadActionMenu.logic.ts`), 项目右键菜单 (`Sidebar.tsx` handleProjectFolderContextMenu) | 同样的项与顺序 (本端没有的能力不放), 外加 移动到 / 新建子文件夹 / 删除文件夹; 右键, 手机长按, ContextMenu 键 / Shift+F10, 行尾 ··· 同一个菜单 | `ui/agent/gui/SidebarTree.tsx`, `TreeMenu.tsx` |
| 上下一个会话 `mod+shift+[` `]`, `mod+1..9` 跳第 n 个 | 按左栏顺序 (置顶在前, 跳过归档) | `ui/agent/gui/index.tsx` |
| 草稿按会话自动保存 (composerDraftStore) | 300 ms 合并落盘, 左栏标 "草稿" | `agentgui/prefs.ts`, `Composer.tsx` |
| 暂存 `mod+s` (promptStashStore) | 有字 = 存入, 空 = 取回最近一条, 每会话 20 条 | 同上 |
| `@` 文件提及 | 按层走探针 `fs/tree`, 发送时附 ACP `resource_link` | `ui/agent/gui/Mentions.tsx` |
| 粘贴 / 拖入 / 选图片 | 只在 Agent 声明 `promptCapabilities.image` 时开, 单张 5 MB | `Composer.tsx` |
| 模型面板 `mod+shift+m`, 权限模式 `mod+shift+a`, 打开改动 `mod+d`, 右栏 `mod+alt+b`, 文件 `mod+p` | 同键位 | `index.tsx`, `Session.tsx` |
| 消息复制, 放回输入框改了再发; 回到最新 | 悬停出现; 离开底部时浮出 "回到最新" | `Timeline.tsx` |
| 快捷键一览 | `mod+/` | `Keys.tsx` |
| 会话结束的桌面通知 | 页面不在前台时: 跑完 / 等你 / 出错, 默认关, 设置里开 | `agentgui/notify.ts` |

## 1.1 界面: 照 HX-UI conversation 示例组合, 与外壳对齐

会话页直接照文档站 `#/ui/conversation` 整页示例 (HX-UI `site/src/docs/entries/agent/conversation-page.tsx`) 的组合, 不再自己拼零件:

- 顶栏 `h-12 border-b`: 项目 › 标题 (运行中带 `LiveDot`), 右边 `Tabs` 切 对话 / 轨迹 (`AgentTrajectory`) / 上下文 (`AgentContextView`), 再右是右栏开关 (`IconButton`)。
- 会话: `AgentProvider` (带全部消息, 计划与上下文都从这里取) + `Conversation` + `MessageList` (活动分组, 思考, 内置工具视图; 终端输出展开才向探针要 `tool/output`)。
- 输入区 (示例的 MainChat 底部原样): `PlanPanel` (dock, 默认收起) → 登录卡 / 审批卡 → 生成中的 `ComposerActivity` → `PromptInput` (toolbar: 权限 `ComposerSelect`; status: `ComposerModelMenu`) → 框下一行 分支 · 改动 …… `ComposerMeters` | `ContextLeft`。手机宽度用示例的 sheet / iconOnly / collapsible 写法。
- 模型: `ComposerModelMenu` 的客户端 = Agent 实例 (换实例 = 开新会话), 模型与推理强度来自 ACP 配置 (强度只认 HX-UI 的档名); `mod+shift+m` 打开它。
- 用量: 探针的上下文 / tok/s 与 ACP 的累计费用由 `agentgui/toAgent.ts` 的 `withLive` 并进最后一条助手消息, 已结束的轮按起止时间给均速; 原来手写的统计条删掉了。
- 与外壳对齐: 会话列表宽 `w-64` 与外壳侧栏同宽, 用同一套 `SidebarMenu*` / `SidebarGroup*` / `SidebarInput` (行高, 字号, 选中底色与外壳侧栏一致), 底色与对话区同为 `bg-background`, 只用默认 `border` 分隔; 外壳内容区 (`SidebarInset`) 用 `SHELL_INSET` 把 `background` 令牌改指 `sidebar`, 所以侧栏, 内容区, Agent 各栏是同一底色 (ink 暗色下不再出现纯黑 #000 贴着 #0d0d0d 灰框), 只有卡片, 输入框, 用户气泡用 `card` / `muted` 浮起, 与 t3code "画布与侧栏同色, 浮层抬起" 的做法一致; 会话列表顶行, 会话顶栏, 右栏顶栏都是 `h-12 border-b`, 横线连成一条, 与外壳顶栏同高同字号。亮 / 暗与 ink 皮肤都只走令牌, 跟外壳一起切。
- 右栏: 窗口 ≥ 1600 时并排停靠, 更窄时盖在对话上 (`BP_RIGHT_DOCK`); 计划页用 HX-UI `PlanCard`。
- dev `?agmock` 套上与线上相同的外壳 (侧栏 + 顶栏), 截图能看到页面在外壳里的样子。
- HX-UI 缺口: `COMPOSER_CHIP` 未导出, 缺文本型输入栏小控件, 已提 HengXin666/HX-UI#69; 新会话页的目录 / 模型 / 权限模式在 R6 换成 `ComposerModelMenu` / `ComposerSelect` / 目录对话框 (`Dialog` + `Command`), 不再用输入框。

## 1.2 左栏文件夹树 (R5)

对照 t3code `Sidebar.tsx`, `sidebar/SidebarProjectFolderHeader.tsx`, `threadActionMenu.logic.ts`, `contextMenuFallback.ts`; t3code 只有一层项目文件夹, 主人要多级, 所以项目之外加了自建文件夹, 文件夹也能放进文件夹或项目里。

- 节点: 会话 `s:<sid>`, 项目 `p:<cwd>` (有会话就自动出现, 空了不显示), 自建文件夹 `f:<随机>` (空的也显示)。同级里文件夹在会话前, 置顶的在最前, 没排过的 (新来的) 按最近活动在前, 拖过的按存下的顺序。
- 存储: 账号设置 `agTree:<主机>` (`protocol/src/v1/agent-tree.ts` 的 `parseAgTree` 校验, 服务端 `config.ts` 只存规整后的值), 别的设备改了经 `settings` 帧推过来, 本机缓存 `aioa.ag.tree` 离线可看; 连续改动合并 400 ms 再存。指向已删文件夹或成环的挂回顶层; 拿到完整会话列表时清掉已删会话的位置。会话置顶 / 归档 / 已读与折叠仍记在本机 (同 t3code 本地 UI 状态)。
- 拖放: 整行可拖 (HTML5 拖放, 手机不开), 会话行上半 / 下半 = 插到前 / 后, 文件夹行上 30% / 下 30% = 前 / 后, 中间 = 放进去, 停在收起的文件夹上 600 ms 自动展开; 不能拖进自己或后代。键盘: Alt+上下 在同级挪一格, 菜单 "移动到" 能挪到任意文件夹 (手机也用它)。
- 键盘: 方向键 / Home / End / 打字跳转来自 HX-UI `Tree`; F2 就地改名 (Enter / 失焦保存, Esc 取消), Del 删除 (会话与文件夹都先确认; 删文件夹只把里面的东西挪到上一层), ContextMenu 键 / Shift+F10 打开菜单, 关菜单后焦点回到该行。
- HX-UI 缺口: 没有 ContextMenu, Tree 没有拖放 / 行级钩子 / 就地改名, 已提 HengXin666/HX-UI#72; 先在 `SessionTree.tsx` 外面包一层补, 组件库补齐后换回。

## 2. 遥测与上报: 全部去掉, 换成本地诊断

t3code Web 端有三条上报: `observability/clientTracing.ts` (OTLP 链路追踪, 每秒导出到服务端), `lib/backgroundActivityReporter.ts` (每 25 秒上报客户端活动租约), `lib/resourceTelemetryState.ts` 与设置里的遥测导出。本端一条都不搬:

- 换成 `agentgui/diag.ts`: 只在这台设备的内存里记 连路线 / 连上 / 断开 / hx 请求的方法名, 耗时, 成败, 以及下行帧数与字节; 环形 500 条, 刷新即清。
- 只记主机名与上面这些计数, 不记会话内容, 路径, 命令与地址; 不经 Hub, 不发任何网络请求。设置页 "本地诊断" 看汇总 (p50 / p95, 失败数, 帧率), 用户自己点 "导出 JSON" 才落到本地文件。
- 后台活动租约在本端由已有机制覆盖: 前后台走直连帧 `fg` (决定审批是否静默), 不需要另报。
- 端到端加密: 现在没有任何上报, 所以不需要。以后若要把诊断交给主机或经 Hub 收集, 规则是: 只发给探针走直连 (本来就是设备签名认证的私有链路); 经 Hub 时必须先用配对时记下的主机公钥 (ECDH P-256 + AES-GCM) 加密, Hub 只见密文, 且只发汇总不发明细。

## 3. 对等矩阵 (t3code `apps/web/src`, 2026-11-29 a2332bc1)

状态: 已做 = 行为对齐; 禁用 = 界面已在, 写明缺的接口, 不假装能用; 未做 = 本端还没有。探针 hx 方法: `agent/options`, `dirs/list` (R6), `git/status` (带 upstream / 领先 / 落后), `git/diff`, `git/branches`, `git/checkout`, `git/commit`, `git/push`, `git/pull`, `git/pr`, `editor/open`, `term/open|write|resize|close`, `fs/tree`, `fs/read`, `tool/output`, `dirs/recent` 与会话 / 实例 / 设置管理 (`protocol/src/v1/agent-gui.ts`)。探针在 ready 帧里带 `caps` ({git, term}), 旧探针不带, 网页按钮禁用并提示重装探针。

**R5 起的 git 与终端要重装探针**: 已装主机跑 `curl -fsSL -A hx-aioa-agent/1 https://aioa.woa.qzz.io/install.sh | sh -s -- --agent` (root 装的换 `sudo sh`), 会下载新增的 `probe-agent-git.mjs`, `probe-agent-term.mjs`。终端还要主机开 `AIOA_SHELL=1` (装时加 `--shell`, 或已装 env 里设好)。

| 功能 | t3code 文件 | 本端 | 状态 / 缺什么 |
| --- | --- | --- | --- |
| 外壳与侧栏同底色, 浮层抬起 | `index.css` (dark: canvas 与 sidebar 同色) | `core/constants.ts` `SHELL_INSET` | 已做 |
| 左栏: 项目分组, 会话, 置顶, 归档, 未读 | `components/Sidebar.tsx`, `sidebar/` | `Sidebar.tsx`, `SidebarTree.tsx` | 已做 (R5 改成文件夹树, 多级嵌套, 多端同步) |
| 左栏拖放排序 / 移动 | `Sidebar.tsx` (@dnd-kit), `Sidebar.drag.browser.test.tsx` | `SessionTree.tsx` | 已做 (会话与文件夹都能拖, 文件夹能进文件夹; 手机用 "移动到") |
| 右键菜单: 会话 / 项目 | `threadActionMenu.logic.ts`, `contextMenuFallback.ts` | `SidebarTree.tsx`, `TreeMenu.tsx` | 已做: 新会话 (同分支), 置顶, 归档, 重命名 (就地), 标为未读 / 已读, 复制 (路径, 分支, 链接, ID), 删除 (确认); 项目: 新会话, 复制路径, 置顶。t3code 的 snooze, 重新生成标题, 分享给访客, 转成项目, 自动归档设置, 按项目筛选, 项目设置本端没有对应能力, 不放 |
| 左栏会话的分支 / worktree 徽标 | `ProjectEnvironmentBadge.tsx`, `ThreadStatusIndicators.tsx` | 会话行 +/- 改动 | 部分: 只有改动数; worktree 需探针给 `worktree` 字段 |
| 会话顶栏 | `chat/ChatHeader.tsx`, `WorkspaceBreadcrumb.tsx` | `Session.tsx` 顶栏, `TopSlot.tsx` | 已做 (R6: 整页只有一条 48px 顶栏, Agent 栏内容 portal 进外壳 `TopBar` 槽 `core/topbar.ts`; 主机选择器带直连状态, 外壳的 Hub 状态在线时不再重复) |
| 新会话: Agent 实例 / 模型 / 推理强度 / 权限模式 / 项目目录 | `chat/ProviderModelPicker.tsx`, `ChatComposer.tsx` (按 provider 缓存模型), `AddProjectDialog` | `NewSession.tsx`, `ModelPanel.tsx`, `DirPicker.tsx`, `agentgui/opts.ts` | 已做 (R6): 选项来自 Agent 公布的 ACP configOptions / modes; 探针 `agent/options` 按实例缓存最近一次 session/new 的配置, 没有就起一次轻量探测 (initialize + session/new 即结束); 目录用 `dirs/recent` + `dirs/list` 逐层浏览 + 手输路径; 选的强度经 `session/create` 的 `config` 应用。旧探针 (没有 `agent/options`) 隐藏选择器并提示重装 |
| 额度 / 计划用量 | `usage/` (provider 速率限制) | 无 | 隐藏: Codex 与 Claude Code 的 ACP 适配器 (codex-acp 2.12.1, claude-agent-acp 0.113.0) 都不在 ACP 上报计划额度 / 速率限制, 只有单会话 `usage_update` 与轮次 token, 已在 `ComposerMeters` / `ContextLeft` / 上下文视图显示 |
| 顶栏分支与 git 操作 | `BranchToolbar*.tsx`, `chat/OpenInPicker.tsx`, `pullRequest/` | `GitActions.tsx` | 已做 (R5): 分支 + 领先 / 落后, 改动, 查看改动, 提交 (全部改动, 写说明), 推送 (无上游时 `-u`), 拉取 (`--ff-only`), 建 PR (`gh pr create`, 已有则打开), 在编辑器打开, 终端; 需新探针 (`caps.git`), 旧探针按钮禁用并提示重装 |
| 分支选择 / 新建 worktree | `BranchPicker.tsx`, `WorktreeBaseBranchPicker.tsx` | `GitActions.tsx` 分支子菜单 | 部分 (R5): 切换本地 / 远端分支与从当前 HEAD 新建分支已做 (`git/branches`, `git/checkout`, 用 `git switch`, 冲突的改动由 git 拒绝并把原因回给界面); 新建 worktree 未做, 需 `worktree/create` |
| 时间线 (活动分组, 思考, 工具) | `chat/MessagesTimeline.tsx`, `TimelineWorkGroupRows.tsx` | HX-UI `MessageList` | 已做 |
| 输入框 (命令, @ 文件, 图片, 暂存, 草稿) | `chat/ChatComposer.tsx`, `ComposerCommandMenu.tsx` | `Composer.tsx` | 已做 |
| 审批 | `chat/ComposerPendingApprovalActions.tsx` | `Approve.tsx` | 已做 |
| 改动面板 | `DiffPanel*`, `chat/ChatRightPanel.tsx` | `RightPane.tsx` 改动页 | 已做 (git/status + git/diff) |
| 文件 / 计划 右栏 | `RightPanelTabs.tsx` | `RightPane.tsx` | 已做 |
| 终端抽屉 `mod+j` | `ThreadTerminalDrawer.tsx`, `terminal/` | `Terminal.tsx` | 已做 (R5): xterm.js, 多标签, 拖上沿改高 (存本机), 随主题换色, 开在会话 cwd, 尺寸跟随; 探针 `term/*` + 下行 `term` / `term_exit` 帧, 复用 `probe-term.mjs` PTY; 需新探针且主机 `AIOA_SHELL=1` (`caps.term`), 否则抽屉写明原因。HX-UI 终端组件待 HengXin666/HX-UI#73 |
| checkpoint 回退 / 撤销一轮 | `chat/useTimelineRewind.ts` | 无 | 未做: 需探针在每轮前打快照与 `checkpoint/list`, `checkpoint/restore` |
| 项目脚本 | `ProjectScriptsControl.tsx`, `projectScripts.ts` | 无 | 未做: 需 `scripts/list`, `scripts/run` (依赖终端) |
| 预览面板 | `preview/` | 无 | 未做: 需端口发现与转发 |
| 用量 | `usage/`, `chat/ThreadDetailsUsage.tsx` | 上下文视图, `ComposerMeters`, `SessionMeter` | 部分: 单会话已做; 跨会话用量页需探针汇总 `usage/summary` |
| 设置 / 键位 | `settings/`, `keybindings.ts` | `Settings.tsx`, `Keys.tsx` | 部分: 键位一览已做, 自定义键位文件未做 |
| 命令面板 | `CommandPalette*.tsx` | `Palette.tsx` | 已做 (R6: 外壳顶栏的搜索在 Agent 栏打开同一个面板, 左栏搜索框去掉, `mod+f` 也开面板, 面板带跳页面; 一个入口) |

后端要补的接口按优先级 (R5 已补 `term/*`, `git/commit|push|pull|pr|branches|checkout`, `editor/open`): 1 `checkpoint/*` 与 `scripts/list|run` (下一项) 2 `worktree/create` 3 `usage/summary`。

现状: 上表是 2026-11-29 的快照; 回退 (`ckpt/list` `ckpt/revert`, `Rewind.tsx`), 项目脚本 (`tools/probe-agent-scripts.mjs`, `ScriptsControl.tsx`), 预览 (`tools/probe-agent-preview.mjs`, `PreviewPane.tsx`), worktree (`tools/probe-agent-worktree.mjs`), 跨会话用量 (`usage/summary`, `Usage.tsx`) 均已有, 逐项状态以 [agent-gui-t3code-features.md](agent-gui-t3code-features.md) 为准。
