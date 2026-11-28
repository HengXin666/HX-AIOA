# Agent GUI 对齐 t3code (#126, 仅 Web)

工作台 "照搬 t3code" 的落地清单。t3code 原码在 [pingdotgg/t3code](https://github.com/pingdotgg/t3code) `apps/web`, 本文只记我们搬了什么, 怎么换的, 还差什么。界面方案仍以 [agent-gui-ui.md](agent-gui-ui.md) 为准。

## 1. 已搬 (行为与 t3code 一致)

| t3code | 本端 | 位置 |
| --- | --- | --- |
| 按键 -> 命令 + when 条件 (`packages/shared/src/keybindings.ts`) | 同一模型与默认键位, 只取本端有的命令 | `client/web/src/agentgui/keybindings.ts` |
| 命令面板 `mod+k`: 会话优先, 置顶在前, 命令带快捷键 | 跨主机搜会话, 命令, 切主机; 工作台内盖过全局面板 | `ui/agent/gui/Palette.tsx` |
| 左栏 `mod+b` 收起, 窄屏抽屉 | 收起记在本机; 窄屏 (< 720) 改抽屉, 切会话自动收 | `ui/agent/gui/index.tsx`, `layout.tsx` |
| 会话置顶 `mod+shift+p`, 归档 (settle) `mod+shift+s`, 复制引用 `mod+shift+c` | 右键菜单与快捷键; 归档默认收起, 搜索时也搜 | `ui/agent/gui/Sidebar.tsx`, `agentgui/prefs.ts` |
| 未读: 完成后没看过的会话加粗 + 蓝点 | 以打开会话时的 `updated` 为已读线 | 同上 |
| 项目分组可折叠 | 按 cwd 分组, 折叠记在本机 | 同上 |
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
- HX-UI 缺口: `COMPOSER_CHIP` 未导出, 缺文本型输入栏小控件, 已提 HengXin666/HX-UI#69; 新会话页的目录 / 模型 / 权限模式输入暂用去边框的 `Input`。

## 2. 遥测与上报: 全部去掉, 换成本地诊断

t3code Web 端有三条上报: `observability/clientTracing.ts` (OTLP 链路追踪, 每秒导出到服务端), `lib/backgroundActivityReporter.ts` (每 25 秒上报客户端活动租约), `lib/resourceTelemetryState.ts` 与设置里的遥测导出。本端一条都不搬:

- 换成 `agentgui/diag.ts`: 只在这台设备的内存里记 连路线 / 连上 / 断开 / hx 请求的方法名, 耗时, 成败, 以及下行帧数与字节; 环形 500 条, 刷新即清。
- 只记主机名与上面这些计数, 不记会话内容, 路径, 命令与地址; 不经 Hub, 不发任何网络请求。设置页 "本地诊断" 看汇总 (p50 / p95, 失败数, 帧率), 用户自己点 "导出 JSON" 才落到本地文件。
- 后台活动租约在本端由已有机制覆盖: 前后台走直连帧 `fg` (决定审批是否静默), 不需要另报。
- 端到端加密: 现在没有任何上报, 所以不需要。以后若要把诊断交给主机或经 Hub 收集, 规则是: 只发给探针走直连 (本来就是设备签名认证的私有链路); 经 Hub 时必须先用配对时记下的主机公钥 (ECDH P-256 + AES-GCM) 加密, Hub 只见密文, 且只发汇总不发明细。

## 3. 还没搬 (需要探针配合, 不在本期)

终端抽屉 `mod+j` (探针 PTY), checkpoint 回退 / `mod+z` 撤销一轮, worktree 与分支选择, 提交 / 推送 / PR, 项目脚本, 预览面板, 用量页 `mod+u`, 主题编辑器, 键位自定义文件。
