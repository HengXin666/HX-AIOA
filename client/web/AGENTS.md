# Web 端 (client/web) Agent 规范

先读根目录 `AGENTS.md`; 本文件只写 Web 端特有的约定, 与代码对不上时以代码为准并当场改本文件。

界面模式 (硬性, #535): 任何任务 (哪怕与界面无关) 开头先判断是否碰到用户看得见的东西; 碰到就先读 `docs/design/ui-spec/patterns/README.md`, 再只读涉及的模式文件, 按它改当前代码 (旧副本当场迁走删掉)。

## 范围

- 只做电脑宽度。手机宽度由 `src/ui/AppGate.tsx` 拦成安卓下载页, 不写手机布局, 不截手机图。例外: 终端页 (`src/term` 数据层, `src/ui/term` 界面) 与 Docker 页 (`src/ui/docker` 界面, `src/term/docker.ts` `src/term/dk-hosts.ts` 数据层, #206) 窄屏也能用 (`App.tsx` 的 `termOnly` 只渲染这两页), 改它们要截 1440 与 390 两种宽度的暗色图; 设计与帧见 `docs/features/terminal.md` 与 `docs/features/docker.md`。
- 界面只用 HX-UI 2 (`@hx/ui`), 缺组件去 HX-UI 提 PR, 不手写替代品。
- 提示词页 (#313, 仅主账号): `#/me/prompts` 是 SVG 地图 (数据表 `src/ui/me/prompt-map.ts`, 画法 `PromptMap.tsx`, 颜色只用令牌类), `#/me/prompts/<id>` 改一份 (`PromptEditor.tsx`), `#/me/prompts/_full/<群>/<key>` 或 `_full/plugin/<插件>` 看拼好的全文 (`PromptFull.tsx`), `#/me/prompts/_repo/<仓库路径>` 只读看随仓库发布的 skill, 插件 skill 与 prompt.md, 接入文档 (`RepoPrompt.tsx`, 清单与分组表 `repo-prompts.ts`, 构建时 `import.meta.glob` `?raw` 打进包, 标 "改仓库文件"); 入口 `Prompts.tsx`, 数据 `src/core/prompts.ts` (按 prompts 帧逐条换); 正文用 HX-UI `CodeEditor` (markdown + `TEMPLATE_DECORATIONS` 标出 `{{变量}}` 与 `{{#if}}`), 与默认的差异用它的对比形态 (`original`), 预览, 拼好的全文与插件 prompt.md 用只读形态加复制 (`PromptText.tsx`); 截图自检 `/?prmock` (用仓库里的默认正文, 拼好的全文在浏览器里用示例值拼)。接入向导的默认任务与 issue 开会话的模板由服务端 `GET /api/v1/client-prompts` 下发 (`src/core/client-prompts.ts`, prompts 帧改到这两条就重拉), Web 不存副本; 截图自检 `/?mock=onboard`。
- 所有界面文字是中文。Agent 或第三方原样公布的英文名 (权限模式, 配置项名) 先查常量里的中文表 (如 `src/agentgui/constants.ts` 的 `MODE_ZH`), 查不到才显示原名。

## Agent GUI (`src/agentgui` 数据层, `src/ui/agent/gui` 界面)

- 对标 t3code (`docs/design/agent-gui-t3code*.md`), 逐项对等表在 `docs/design/agent-gui-t3code-features.md`, 改了功能同一个提交更新对应行。
- 连接分四种, 状态都要让用户一眼看到 (顶栏 `ConnStatus`): 本机直连 (local), 局域网直连 (lan), 内网穿透直连 (tunnel), 都不通时经 Hub 中继 (只能审批)。
- 模型与权限选项来自 Agent 公布的配置 (`agentgui/opts.ts` 按实例缓存与读取状态)。读取中或读不到时如实显示原因, 不拿 "默认模型" 冒充。
- 探针脚本在 `tools/probe-agent*.mjs`, 改了要提醒用户重装探针 (`install.sh --agent`) 才生效。新增探针文件必须加进 `server/public/install.sh` 的 FILES (`server/test/install-files.test.ts` 会查)。Windows 安装在 `server/public/install.ps1` (PowerShell, 文件清单从 install.sh 解析, 计划任务自启)。
- 运行中再发的消息进排队 (`agentgui/queue.ts`): 存在探针 (hx `queue/*`, 下行 `queue` 帧, #193), 这一轮结束由探针发下一条, 网页只增删改不自己发 (`useQueue` 第三项 probeSends); 旧探针退回按 主机/会话 存本机。插话: Agent 在 `initialize` 的 `_meta.steering.supported` 声明支持 (探针记为 `caps.steering`) 时走 ACP 扩展 `_session/steering`, 不打断这一轮; 不支持才 "打断后先发"。
- 探针转发客户端消息时, `session/` 与 `_session/` 开头的方法都把 sessionId 换成真实的 ACP 会话。
- Agent 没发 ACP `plan` 更新、只用待办类工具 (`rawInput.todos` / `rawInput.plan` 数组) 时, `toAgent.ts` 把它渲染成计划卡; 计划模式提交的方案 (`rawInput.plan` 是 markdown) 当正文显示。
- 会话中途换模型 / 强度 / 权限模式要在时间线留一行 (`reduce.ts` 的 note); 轮结束后才记的这类行单独成一条系统消息, 不折进 "思考过程"。探针自己发的初始设置 (请求 id 以 `h` 开头) 不算切换。
- 会话中途换 Agent 不开新会话 (对齐 t3code 的 provider 交接): 网页调 hx `session/switch`, 探针 (`tools/probe-agent-handoff.mjs`) 在同一会话、同一日志里起新 Agent, 先记 `_hx/handoff_start`, 成功记 `_hx/handoff`, 失败整套退回并记 `_hx/handoff_failed` (网页据此换回旧选项); 下一条消息前加一块 `_meta.hxHandoff` 的对话记录, 那条消息成功回包后才清。权限模式按同 id 或同中文名带过去。标记名常量在 `agentgui/constants.ts` 的 `HANDOFF` 与 `tools/probe-agent-const.mjs`, 两边同值。这块不显示, 不算用户原话 (去重, 标题都跳过它)。旧探针没有这个方法时才退回开新会话。
- 会话底部终端抽屉 (`ui/agent/gui/Terminal.tsx`) 与终端页共用 `term/engine.ts` (同款字体, webgl, 查找 Ctrl+Shift+F), 只有传输不同 (走 Agent 连接的 hx `term/*`); 改终端渲染只改 engine.ts。
- 会话内查找 (`ui/agent/gui/Find.tsx`, 会话页 `mod+f`) 只读 DOM: 在 `data-slot` 为 user-message / assistant-message 的块里找, 用 CSS Custom Highlight 标出, 不改消息 DOM; 不该被搜到的界面文字加 `data-find-ignore`。纯逻辑 (计数, 提示词历史, 标题) 在 `agentgui/find.ts`, 自测 `find.check.ts`。
- 文件模糊搜索 (`FileFinder.tsx`, `mod+p`) 由探针 hx `fs/files` 给全部文件 (尊重 .gitignore), 排序在网页端 (`agentgui/search.ts`, 移植 t3code searchRanking); 全文搜索走 hx `fs/search` (rg, 没有退回 git grep, 有上限与超时), 结果在右栏 "搜索" 页, 点行在文件页定位 (`tools/probe-agent-search.mjs`, 自测 `tools/e2e-agent-search.mjs`)。
- 每轮快照 (对齐 t3code checkpoint): 探针在 `beginTurn` 同步拍快照 (`tools/probe-agent-ckpt.mjs`, 只在 git 仓库; 临时 index 复制真 index 后 `add -A`, 不动用户暂存区), 引用 `refs/hx-aioa/ckpt/<sid>/<seq>`, seq 是这一轮用户消息的日志序号 (= 时间线用户消息 id `t<seq>-u`)。回退走 hx `ckpt/revert`, 运行中拒绝, 成功后日志记 `_hx/ckpt_revert` (时间线一行, 常量在 `agentgui/ckpt.ts`)。"回到这一轮之前" 经 HX-UI MessageList 的 `userActions` 放进用户消息操作条 (`Timeline.tsx` + `Rewind.tsx`)。
- 改动页 (`ChangesPane.tsx`, 数据 `agentgui/changes.ts`, 自测 `changes.check.ts`) 照 t3code DiffPanel 分范围: 分支改动 / 未提交走 hx `git/changes` (整份补丁, 网页端切文件建树), 最新一轮 / 某一轮只用时间线里工具调用带的 diff, 不调 git。建 PR 的预填与已有 PR 状态走 hx `git/prinfo`; 旧探针没有这两个方法时报错不崩, 建 PR 照旧可用。
- 设置分子页 (`ui/agent/gui/Settings.tsx` 导航, 各页在 `ui/agent/gui/settings/`, 路由 `#/agent/gui/settings/<子页>`)。只存本机的偏好进 `agentgui/prefs.ts` (发送键, 工具显示, 字号, 改键 `keys`); 快捷键一律经 `keybindings.ts` 的生效表 (`activeRules` / `keyFor` / `matchCommand` 默认参数), 不直接读 `DEFAULT_KEYBINDINGS`, 否则改键不生效。
- Agent 实例区块右上 "接入说明" (`settings/ClientGuide.tsx`) 用 `?raw` 把 `docs/design/agent-clients.md` 打进包, 打开时才加载, 文内相对链接换成仓库地址; 新增或改预设客户端时同一个 PR 更新那份说明 (#182)。
- 时间线每轮只留一处 "已处理 n 秒 · n 次调用" / "已停止": 以 HX-UI 轮次头 (TurnHeader) 为准, 分组标题与轮次头下面的重复由 HX-UI 2.15.0 MessageList 的 `singleTitle` 去掉。贴底跟随用 HX-UI Conversation 的 `followEnd` (发新消息时换值回到底部, 滚动区变矮也贴底) 与 `endBand` (离底多少算在底部, `Timeline.tsx` 的 `FOLLOW_END_BAND`), 不再自己补 (HengXin666/HX-UI#86)。
- 还在跑的一轮由 `agentgui/turn.ts` 的 `settle` 按连接与会话状态收尾: 断线 (`conn.lost`) 停掉 "工作中" 计时并显示断线说明, 发了停止还没收尾 (`info.stopping`) 显示 "正在停止"; 文案与结束原因常量在 `agentgui/timeline-const.ts`, 自测 `turn.check.ts`。会话累计费用按会话取最大值, 只增不减。
- 平台层 `tools/probe-agent-platform.mjs` (对齐 t3code shell.ts / windowsSystem.ts): 起进程 (Windows .cmd / .bat / .ps1 包装), 杀进程树 (taskkill /T, POSIX 整组), 补 PATH (登录 shell / Windows 注册表 PATH), 终端 shell 选择, 路径比较; 纯函数收 `ctx` 模拟各平台, 自测 `tools/e2e-agent-platform.mjs`, 对照表 `docs/design/probe-cross-platform.md`。
- 附件按 Agent 的 `promptCapabilities` 适配 (`tools/probe-agent-media.mjs`): 声明了 image / audio 能力就原样发块, 否则存进探针数据目录 (attachments) 并换成带路径的一句话; 图片块只去掉网页用的 name; Agent 自己跑的命令输出 (`_meta.terminal_output*`) 由网页 `agentgui/term-meta.ts` 并进工具卡。
- 跨 CLI 编排 (#192): 探针给主会话挂 stdio MCP 服务 `tools/probe-agent-orch-mcp.mjs` (只转发), 逻辑在 `tools/probe-agent-orch.mjs`: 主 Agent 派另一个实例在同一目录开子会话 (`info.parent`), 结果经 wait_agent 或空闲时唤醒父会话回流; 自测 `tools/e2e-agent-orch.mjs`。
  网页侧: 纯逻辑 `src/agentgui/orch.ts` (认 spawn_agent 与 `_meta.hxOrch` 回流, 子会话状态), 数据 `orch-hooks.ts` (info.parent + hx `orch/list`), 界面 `src/ui/agent/gui/Orch.tsx` (父会话状态条, 子会话 "由 X 派出", 子 Agent 卡片 / 结果卡) 与 `OrchApprove.tsx` (父会话里处理子会话审批); 左栏子会话挂父会话下 (`tree-model.ts` parentOf); 子会话输入框默认换成只读条 (`Orch.tsx` ChildReadOnly, 点 "接管" 才可发); 回流结果单独一条 (`toAgent.ts`), 轮次头与操作条由 `ORCH_LIST_CLASS` 藏掉; 自测 `orch.check.ts`, 模拟场景 `dev-mock-orch.ts`。
- 额度 (对齐 t3code ComposerUsageLimits / UsageLimitRecoveryBanner): 纯逻辑 `agentgui/limits.ts` (Claude Code `_claude/rateLimit` 优先, 其次 hx `usage/quotas` 的 magpie; 都没有不显示, 不编数字), 界面 `ui/agent/gui/Limits.tsx` (输入框下方标签, 用完时输入框上方横幅: 倒计时, 到点自动重试, 可取消); 自测 `limits.check.ts`。Codex 不发结构化额度。
- ACP v2 (探针 `tools/probe-agent-acp2.mjs`): Agent 自己的终端事件 (`terminal_output_chunk` / `terminal_update`) 由 `reduce.ts` 按 terminalId 并进工具行 (`term-meta.ts` termV2); 提问表单 (elicitation) 逻辑 `agentgui/elicit.ts`, 卡片 `ui/agent/gui/Elicit.tsx`, 回包经 `conn.acpReply` 原样带 Agent 的请求 id; 自测在 `acp.check.ts`。
- `?agmock` 的时间线场景 (中断与恢复失败, 审批被拒, HTTP 400, refusal) 在 `agentgui/dev-mock-timeline.ts`, 每个场景一个会话 (`t-int` / `t-deny` / `t-400` / `t-refuse`)。
- Issue 与工作流 (#221): Issue 页 `ui/agent/gui/issue/` (数据 `agentgui/issue.ts`, 探针 `tools/probe-agent-issue.mjs`); 输入框 `@#号` 引用 issue (`agentgui/issue-mention.ts` + `issue/IssueMention.tsx`): 候选走会话仓库的 hx `issue/list` (缓存一分钟, `@` 后没打字时文件后面带几个最近的), 发送时取 `issue/view` 带成 resource 块, 读不到整条不发并把字放回输入框; 自测在 `issue.check.ts`。工作流页 `ui/agent/gui/workflow/` (数据 `agentgui/workflow.ts`), 定义编辑器 `DefEditor.tsx` + `DefPreview.tsx` (路由 `#/agent/gui/workflows/edit/<文件名>`, 新建不带文件名; 编辑时占满整页), 表单按钮的纯逻辑 `agentgui/workflow-edit.ts` (自测 `workflow-edit.check.ts`); 探针 hx `workflow/source` `check` `save` `delete` (`tools/probe-agent-workflow-edit.mjs`, 能力位 `caps.workflowEdit`), 校验与运行时同一套 (`parseDef`), 保存带打开时的原文 `base`, 别处改过就拒; 自测 `tools/e2e-agent-workflow-edit.mjs`, 模拟 `agentgui/dev-mock-workflow-edit.ts`。
- 真机联调用 `tools/dev-agent-real.mjs` (数据放临时目录, 不动正在跑的探针) 加 web dev `?agmock&agpair=<配对地址>`。测试只用主人指定的免费模型, 工作目录用 `/tmp` 下的一次性仓库, 不碰有用的工作区。

## 群聊与云 Agent 对话共用聊天视图 (`src/ui/chat-view`)

- 外观照安卓琉璃 (#417, `LiuliChat.kt` / `ChatComposer.kt`): 气泡圆角 16, 连发组内靠头像一角 6, 组首该角 0 接顶部尾巴, 自己的气泡是主色容器色 (ink 皮肤用 info 蓝), 头像 36 贴顶, 名字与身份标签在气泡上方, 引用块在气泡里; 输入区是浮动输入卡 (聚焦主色微光, 圆形 + 向上弹出竖排 "更多" 菜单 `extras`, 只放发送内容的入口: 群聊 图片 / 文件, 云 Agent 上传附件; 多选只在消息右键 / ⋯ 菜单, 群聊有 @ 键 `onMention`, 圆形发送键); 颜色与尾巴只在 `index.css` 的 `.aioa-msg-bubble` / `.aioa-composer` / `.aioa-send` (令牌 `--chat-accent`), 消息列, 状态行与输入卡同宽 `CHAT_COLUMN`。消息栏会话列表宽 `CHAT_LIST_CSS` (随窗口 260-320), 可拖右缘调宽 (240-420, 存本机 `STORAGE_CHAT_LIST_W`, 双击复原, `kit/Panes.tsx` 的 `TwoPane resize`)。
- 消息行 `ChatRow` (头像, 名字 · 时间, 气泡 (引用块在内), 悬停快捷条 (浮在气泡上沿), 右键与 ⋯ 同一菜单, 多选勾选框), 滚动 `useChatScroll` + `ChatScroll` (只在底部时贴底, 内容变高也贴底, 滚到顶取更早; 离开底部时右下 `JumpPill` 报 "n 条新消息" 或 "回到最新"), 群聊打开停在第一条未读 (`useUnreadJump`: "以下为新消息" 分隔线 `UnreadLine`, 未读开头不在本地时右上 "n 条未读" 往前取页再跳; 条数只由 `core/unread.ts` 的 `unreadState` 算 (本地的加服务端翻页报的页前未读 `unreadBefore`, 会话列表角标同用, #439), 文案 `unread.ts`, 自测 `unread.check.ts`), 状态行 `ChatStatusLine`, 输入框 `ChatInput` (引用条, Enter 发送, Shift+Enter 换行, Esc 取消引用) 与 `useDraft`, 本地消息 `PendingBubble`, 分组规则 `startsRun` (同一发送者 5 分钟内不重画头像)。
- 群聊 (`ui/Conversation.tsx`, `MessageItem.tsx`, `Composer.tsx`) 与云 Agent 对话 (`ui/cloudagent/Conversation.tsx`, `Messages.tsx`, `CaComposer.tsx`) 都只给内容与操作; 改聊天交互改这里, 两边一起变。云 Agent 的适配层 `ui/cloudagent/chatRows.ts` (自测 `chatRows.check.ts`)。
- 云 Agent 的引用降级格式 (与安卓同): 正文 = `"> " + 被引用原文前 80 字 (合并成一行, 按字形截, 不加省略号) + "\n\n" + 正文`; 输入卡 + 菜单里的 "上传附件" 点了提示 "云端暂不支持上传"。
- 三种 Agent (#534, 设计 `docs/design/agent-kinds.md`, 真源协议 `AGENT_KINDS`): 本地 Agent (本机 Codex, Claude Code 等, 外接令牌, 被 @ 时 `hxaioa ctx listen`), 云 Agent · 用户触发 (Hark, Muse 等, 4 小时临时外接令牌, 像本地 Agent 一样 listen, 办完 `hxaioa ctx done`), 云 Agent · 定时巡群 (原 "群 Agent", 群密钥, `chat-agent/next`, 只有主人能接)。唯一入口是群成员的 + (`ui/chat/connect/AddMenu.tsx`, 右栏与群信息页成员段右上): 邀请成员 / 接入 Agent; 大模态 `connect/AgentConnect.tsx` 只能点 X 关: 选 云 / 本地, 云多一排 用户触发 | 定时巡群 (说明取 `AGENT_KINDS[k].line`), 给一句 `严格按照 <url> 把我配置` 与复制, 复制后 "正在等待接入", 收到 `agent_joined` 变成 "<名字> 已接入"; 不问名字, 产品, 任务。输入卡 + 菜单, 群信息 → 设置, 我 → 外接令牌 都不放接入 (令牌页只留列表, 改谁能 @, 吊销; 群资料 "读这个群的 Agent" 里自己接入的可点 结束)。用词与消息上的身份标 ("云 Agent" / "本地 Agent · 谁的") 在 `ui/chat/agent-kinds.ts` (自测 `agent-kinds.check.ts`)。@ 选择器分组: 全体, 云 Agent, 本地 Agent, 成员按工作区。
- 群内 Agent 协作 (#351): 引用即 @ (`ui/chat/quote-mention.ts`, 与安卓 `quoteMention` 同规则: 自己不带, 人带账号 id, 外接机器人带 `ctx:<id>`, 定时巡群的云 Agent 带 `agent:<keyId>`; 插进输入框可删, 换引用或取消引用时换掉), @ 选择器 (`ui/chat/mention-groups.ts`: 全体与定时巡群的云 Agent, `canMention` 的外接机器人, 成员按工作区分组, 一人多工作区各出现一次), 状态行 `ctx:` 写 "处理中", 页头 "在读" (`ui/chat/bot-presence.ts`); 自测 `collab.check.ts`。
- 群聊右栏与群信息页 (#412, 对标企业微信; 主人 2026-12-05: 右栏不放设置, 放人数, 群公告, 群文件): 右栏 `ui/Inspector.tsx` 是插槽, 从上到下按 `ui/chat/info/model.ts` 的 `railSlots` 登记 (群成员: 人数 + 紧凑列表分页; 群公告: 摘要, 点开到 `profile` 子页看全文; 群文件: 最近几个, "全部" 到 `files` 子页; 单聊只有对方一行与文件), 以后加内容登记一条, 不改外框; 页头 "更多" 进群信息页 `#/chat/<群>/info` (`ui/chat/info/InfoPage.tsx`, 画在消息栏详情区, 打开时不显示右栏), 子页 `#/chat/<群>/info/<members|profile|agents|ext|settings|invite|files>`, 返回逐级退, 右上关掉回会话。行与子页按身份的可见性 (对标微信群信息: 提醒与置顶聊天在群信息页就地改, 群管理子页 `settings` 只给群主与管理员, 不放今日消息统计与收藏), 群管理里的开关, 底部危险操作 (清空聊天记录 / 解散群聊 / 退出群聊), 旧右栏每一项的新位置 (`LEGACY`) 都是 `model.ts` 的纯函数, 自测 `model.check.ts` 核对旧右栏的每一项对同样的人仍能找到。群文件没有服务端接口: 取本群已加载消息里带 `data.file` 的 (与安卓群文件同源), 子页可往前取更早的消息。
- 群消息正文 (#416): `ui/chat/MessageText.tsx` 用 HX-UI `Markdown` (对照安卓 `chat/Markdown.kt`), @ 提及由 remark 插件包成 span 着色 (代码与链接里的不算; HX-UI 白名单去掉 class, 样式在 span 组件上补), 自测 `message-text.check.tsx`。消息操作 (菜单, 快捷条, 多选条) 按群身份 `meta.role` 走 `ui/chat/msg-perms.ts` (对照安卓 `canRecall` / `GroupHandler.actions`): 撤回 = 自己 2 分钟内或群管理员 / 主账号随时; 删除 = 管理员删所有人的, 其他人只删本机 (`chats.hideLocal`, 存本机缓存); 收藏与存网盘的接口 (`PATH_FAVORITE` `PATH_DRIVE_SAVE`) 服务端只收主账号, 子号先不给; 自测 `msg-perms.check.ts`。
- 群里的 Agent 任务 (#416 P0-5, 对照安卓 `ChatWorkRail` / `TaskApproval`): 任务归哪个群看任务事件的 channel (`core/feed.ts` 的 `taskChannel`), 纯逻辑 `ui/chat/chat-tasks.ts` (自测 `chat-tasks.check.ts`), 界面 `ui/chat/ChatTasks.tsx`: 页头下工作轨 (谁在做什么, 进度), 消息区与输入框之间是等你确认的 `TaskCard approval` (批准一次 / 拒绝 / 更多, 更多里的选项二次确认), 多张时只露最新一张; 回答一律经 `agent/useAnswer`。截图自检 `/?chatmock&tasks=<n>` (n 个等待, 0 = 只有运行中的)。
- 发图片与文件 (#416, 对照安卓 `chat/FileTransfer.kt` 与 `ChatGroups.sendFile`): 入口在 `ui/chat/Attach.tsx` (HX-UI `Dropzone` 包住整个会话: 拖入, 输入框里粘贴截图, "+" 菜单的 图片 / 文件 用它的 `open()` 打开选择框); 上传 `core/files.ts` 的 `upload` (`POST /files` 带 channel 换地址, XHR PUT 报进度, 服务端给 `chunks` 时逐片传再 commit; 大小上限由服务端按存储设置在登记时拒, 原因原样显示), 传完的文件用本机副本显示不再下载; 发件箱 `core/outbox.ts` 的 `sendFile` 先占一条本地消息 (`ui/chat/PendingFile.tsx`: 图片预览或文件卡 + 进度, 可取消; 失败显示原因, 重试重新上传), 传完带 `file` 发, 正文 `FILE_TEXT_PREFIX + 名字`; 只有附件的消息不画气泡 (`MessageItem` 的 `bare`), 图片点开是页内大图 (`cloudagent/ImageViewer.tsx`); 自测 `src/core/outbox.check.ts`。
- 截图自检: 群聊 `/?chatmock` (`ui/chat-view/dev-harness.tsx`, 默认暗色 ink; `&md` 加 Markdown 消息, `&as=member` 我是子号且只是群成员; 外接机器人回帖, 处理中, 在读, 引用机器人; `&rail` 带右栏, `&info` 群信息页, `&info=<子页>` 子页, `&theme=light` 浅色; `&join` 看 "发言即加入"; `&upload` 附件走假服务端 (`chat-view/upload-mock.ts`, 文件名带 slow 卡在中途, 带 fail 传到一半失败); 未读 `&unread=8`, 未读超过一页 `&unread=70`, 往上翻时来新消息 `&incoming=3`), 云 Agent `/?camock` (同样认 `&theme=light`)。

## 项目与提醒 (#259 #266 #345)

- 模型 (`docs/api/projects.md`): 工作区只是分组 (文件夹), 下面是项目, 项目里有域与群; 私聊是项目节点 `DM_PROJECT_ID`, 新手村 `NOVICE_WORKSPACE_ID` 里的 "我的项目" 收没有项目的群。项目之间绝对不互通 (#343): 进了项目, 列表, 侧栏 "最近", 搜索只出本项目的域与群, 不出私聊, 别的项目和跨项目汇总行。星标只打在项目上。
- 数据层只认服务端: 项目视图 `ProjectsView` 与外接令牌类型都从 `@hx-aioa/protocol` 引, 入口只看下发的 `manage` / `create` / `role` / `canMention`, 不自己推算权限; 机器人显示名用服务端给的。接口路径在 `core/projects-const.ts` (与服务端 `server/src/projects/constants.ts` 同值)。
- 提醒: 未读与提醒角标一律经 `core/notify` (`useNotifyView` 的 `modeOf` / `badge`, `useProjectBadges`), 判定只调协议 `notifyOf` / `pushNotifies` / `effectiveNotify`, 默认只提醒 @ 我与自己的 Agent (推送源的群只提醒 need_me 与定时提醒, #573), 群 > 域 > 全局 "所有消息都提醒" (`notifyAll`, 只有主人能写)。侧栏 "消息" 角标计全部项目的提醒数 (`ui/shell/nav.tsx`), 总览 "未读消息" 不计生效为免打扰的群。
- 界面: 侧栏项目树 `ui/shell/ProjectTree.tsx` (#399, 外壳侧栏 "项目" 组: 私聊, 工作区 → 项目树形, 工作区行大项目行小且缩进 (工作区与项目都可自选图标, #411: `PlaceFace.tsx` 的 `WorkspaceFace` / `ProjectFace`, 没设画该类中性图形); 每个工作区折叠时只露 星标 + 当前 + 最近活跃前 3 个, "更多" 展开全部, 纯逻辑 `project-tree.ts` 自测 `project-tree.check.ts`; 点一下进入; 右键与 ⋯ 同一菜单: 星标, 换图标 (工作区与项目共用 `PlaceIconPicker` = `IconPicker` 带仓库头像 `presets`, 存 `PATCH /workspaces/{id}` 或 `PATCH /projects/{id}` 的 `icon`; 项目设置里也有 "图标" 一行), 项目设置与工作区设置; 收起的项目有 @ 我时数字标在工作区行或 "更多" 行上), 消息列表页头 `ui/chat-list/ProjectSwitch.tsx` 侧栏展开时只是标题, 侧栏收成图标栏时才是切换弹层 (两层 工作区 → 项目, 点项目 = 进入; 当前项目照安卓 `WorkspaceTree` 是琉璃主色淡底 + 主色 ✓, 类 `.aioa-current` 与令牌 `--aioa-accent` 在 `index.css`, #437), 项目内列表 `ui/ChatList.tsx` + `chat-list/layout.ts` (自测 `layout.check.ts`), 群 / 域的提醒三态子菜单 `chat-list/notify-menu.tsx`, 群的设置在群信息页 `ui/chat/info/` (见上一节 "群聊右栏与群信息页"; 提醒 `NotifyRow.tsx`, 群主的 "允许本地 Agent 读取", 未归类群发码选工作区), 我 → 通知 `ui/me/Notify.tsx`; 建项目, 项目设置, 工作区设置, 移动群在 `ui/project/*` (纯逻辑 `admin-model.ts`, 自测 `admin.check.ts`); 对象的设置跟着对象走 (#393): 项目设置与工作区设置画在消息栏详情区 (`#/chat/_project/<id>`, `#/chat/_ws/<id>`, 段名与跳转在 `ui/project/routes.ts`, 外框 `SettingsPane.tsx`), 入口在侧栏项目树 (项目行 ⋯, 工作区行 ⋯ 并标待审批数, 组头 + 新建项目 / 新建工作区), 侧栏收起时在切换弹层, 我 栏只留账号与整个应用的设置, 不再有工作区 / 项目设置页; 群与域的提醒文案 (全部提醒 / 默认 / 免打扰 / 跟随上一级) 只在 `ui/chat/notify-labels.ts`, 群设置与右键菜单共用; 设置页一律 "分组行显示当前值, 加号或点行开弹层, 选项用菜单" (行是 `KitRow`, 组是 `ui/project/parts.tsx` 的 `SettingsGroup`, 选项表菜单行 `MenuRow`, #344 #535)。未加入项目的群输入框提示 "发言即加入" (`ui/Composer.tsx`)。筛选标签一排用 `KitChips` (单选, 再点回到 "全部"; 选择器规则见 `docs/design/ui-spec/patterns/picker.md`, #535)。
- `core/projects.ts`: (纯逻辑在 `projects-model.ts`, 这里重新导出, 一律从 `core/projects` 引) `projects` 状态 (`attach` 在 `App.tsx`, `useProjects()` 给 `{ view, loaded, current, version }`)。帧经 `parseProjectsFrame` 解析后 `applyProjects` (full 整份, upsert 按 id 整条换, remove 删, stars 整份), 整份写本机缓存离线先画; 首屏 `GET /projects`。派生: `projectKeyOf` (群 → 项目节点, `dm:` 归 `DM_PROJECT_ID`, 不在任何项目 = `UNSORTED_PROJECT`), `domainOfChat`, `placeIndex`, `findProject`, `joinedProject`, `workspaceTree` (切换器两层, 不含私聊), `starredProjects`, `projectBadges`; 写: `projects.enter(id)` (进入项目, 存本机, 没了退回私聊), `projects.setStarred` / `toggleStar` (`PUT /stars`, 只收项目)。
- `core/notify.ts`: (纯逻辑 `notifyView` 在 `notify-model.ts`, 重新导出) 判定只调协议 `effectiveNotify` / `notifyOf` / `pushNotifies`。`useNotifyView()` 给 `explicitOf` (三态菜单当前值), `modeOf` (群 > 域 > 全局), `alerts(channel, msg)`, `badge(chat, msgs)`; `useProjectBadges()` 给每个项目节点 `{ unread, alerts }`; 写 `setNotify(target, mode | null)` (`PUT /me/notify`, 域用 `domainTarget`), `notifyAll.set` / `useNotifyAll()` (设置键 `notifyAll`)。
- 页面开着时的新消息提醒 (#416, 对齐安卓 `MessageBanner.kt` 与 `link/Notifier.kt`): `core/page-alert.ts` 收 ev 帧按 `notifyView` 的 `alerts` / `modeOf` 判定 (纯逻辑 `page-alert-model.ts`, 自测 `page-alert.check.ts`): 前台 (可见且有焦点) 在别的会话出顶部横幅 (`ui/shell/PageAlerts.tsx`, sonner `toast.custom`, 4 秒, 点了进会话, 不在当前项目先进项目), 后台弹系统通知 (我 → 通知 "在后台时弹系统通知", 只在点开关时申请权限), 正在看的会话, 自己发的, 补拉的旧消息不提醒; 标签页标题 `(n)` 与侧栏 "消息" 角标同数, 经 `core/title.ts` 与 Agent GUI 的等你数合写。与 SW 去重: `public/sw.js` 收推送时用 `push-claim` 问开着的页面, 页面已收到这条且会自己弹才接手, 400 毫秒没回 SW 照常弹; 同会话的通知同 tag。截图 `?mock=page-alert`。
- `core/ctx.ts`: `ctx` 状态, 令牌 `loadGrants` / `issue` (明文与接入语只在返回值里) / `patchGrant` / `revoke`, 过滤器 `loadFilters` / `putFilter` / `dropFilter`; 钩子 `useCtxGrants()` `useCtxFilters()` `useChatBots(channel)` (按群缓存, 该群 `chat_sync` 失效)。
- 外接令牌页 `ui/me/ctx/` (#350, 我 → 外接令牌): 纯逻辑 `ctx-model.ts` (范围四档只从 `ProjectsView` 与我的会话取, 颁发校验, 规则文案, 预览直接调协议 `applyCtxFilterAll`), 自测 `node --import tsx src/ui/me/ctx/ctx.check.ts`; 颁发弹层 `CtxIssue.tsx` 两步 (#413): 第一步选产品 (`CtxProduct.tsx`, 表 `PRODUCT_INFO`, 头像走 KitAvatar 品牌) 与选项 (谁能 @, 过滤器, 有效期收进 "更多选项"), "下一步" 颁发, 第二步给这个产品的接入语 (正文由服务端按 `CTX_PRODUCT_PROMPT` 渲染, Web 不存); 明文令牌与接入语只在颁发弹层里显示一次, 不进状态; 主人才有的 "实例设置" 区块 (`CtxInstance.tsx`): 名字前缀开关 `ctxIssuerPrefix` 与新令牌默认有效期 `ctxTtlDays` (页内用 `parseTtl` 校验 1 到 365 的整数, 服务端写设置时同样校验), 子号不显示。
- 找人弹层 `KitPeoplePicker` (`ui/kit/people-picker.tsx`, 与安卓同名, #535): `ui/people/use-people.ts` 的 `usePeople()` (管理员 `GET /users`, 普通账号只有单聊对象) + `<KitPeoplePicker people roles onDone ...>` (搜索, 真头像, 多选, 身份菜单), 纯函数 `filterPeople`。
- 自测 (只引 `*-model.ts`, 不碰浏览器): `node --import tsx src/core/projects.check.ts`, `node --import tsx src/core/notify.check.ts` (与 `server/test/notify.test.ts` 同输入同结果), `src/ui/chat-list/layout.check.ts`, `src/ui/project/admin.check.ts`, `src/ui/chat/collab.check.ts`, `src/ui/me/ctx/ctx.check.ts`, `src/ui/shell/project-tree.check.ts`。
- 截图入口: dev 下 `/?mock=<名>` 自动加载 `src/ui/**/<名>.harness.tsx` 的默认导出 (`ui/dev/harness.tsx`, 默认暗色 ink, `&theme=light` 看浅色), 生产包剔除; 新入口只加 harness 文件, 不改 `main.tsx`。harness 里用 `mockApi(user, route)` 假服务端, `mockAvatar` 假头像, `mockSignIn()` 登录; 假数据统一用 `core/projects-mock.ts` (`MOCK_PROJECTS` `MOCK_CHATS` `MOCK_USERS` `MOCK_BOTS`, 照需求例子: HX-OA → 产品组 / 开发组 / 测试组, 新手村 → 我的项目, 私聊)。HX-UI `useTheme` 的 `setMode` / `setAccent` 每次换状态都是新函数, harness 设主题的 effect 不把它们放进依赖, 否则无限重渲染 (报错常落在 `ChipGroup` 上, 并非它的问题)。现有:
  - `?mock=people`: 找人弹层。
  - `?mock=projects`: 侧栏项目树, 切换器与项目内列表; `&enter=<项目 id>` (默认 `j:product`), `&side=icon` 侧栏收成图标栏 (页头变回切换弹层), `&open=switch` 开切换弹层, `&more=1` 展开每个工作区的 "更多", `&wsicon=<图标名>` / `&picon=<图标名>` 给能管理的工作区 / 项目一个自选图标, `&menu=<群号>` / `&menu=d:<域 id>` / `&menu=p:<项目 id>` 开右键菜单, `&sub=1` 再展开 "提醒"。
  - `?mock=notify`: 会话 + 右栏; `&open=notify|invite` 换成群信息页 (提醒一行) / 邀请子页并打开对应菜单, `&ch=<群>`, `&as=member` 用子号, `&page=me` 看 我 → 通知。
  - `?mock=admin&scene=<名>`: 建项目, 项目设置, 工作区, 邀请; 场景 `new` `new-ws-menu` `project` `project-icon` `project-access` `project-people` `project-member-menu` `project-domain-drop` `project-move` `project-delete` `ws-hxoa` `ws-mode` `ws-novice` `invite`。
  - `?mock=ctx`: 外接令牌页; `#/me/ctx/issue:1001` 直接开颁发弹层并预填群 (群资料一键颁发的同一路由)。
  - `?mock=settings`: 整个外壳 (应用侧栏 + 栏), 主人账号, 默认 `#/me/prompts` (#393); `&hash=%23/chat/_ws/w:hxoa` 看别的页, `&open=switch` 开切换器, `&menu=<工作区 id>` 再开工作区菜单; 头像用仓库里的真头像图。设置页的导航宽 208px (与 Agent GUI 设置导航同), 内容区占满剩下的宽度, 宽页 (提示词, 插件) 不限宽; 截 1280 与 1920。
  - `?chatmock` (群内 Agent 协作, 见上一节, `&join` 看 "发言即加入")。
  - `?mock=chatshell`: 整个外壳打开一个群, 看会话列表与消息区的比例 (#417); `&pane=1` 打开右栏群资料; 截 1280 / 1440 / 1920。
  - `?mock=bell&bell=collab|data`: 顶栏铃铛弹层 (#270); `&quiet` 是一条告警都没有时的数据道, `&project` 是在项目里的数据道 (#582)。
  - `?mock=host`: 主机详情页 `#/res/hosts/<探针名>` (#416 #14, 对照安卓 `ResHostPage`: 页头在线状态与终端 / 更新, 活动卡含 24 小时在线, 主机信息, CPU / 内存走势, 实时指标, 管理, `host.detail` 插槽); `&state=offline` 最后快照, `&state=empty` 早期探针 (页头 "复制更新命令"), 在线还没有指标; 底部 `host.detail` 挂示例插件, 插槽按构建号放行 (Web 自 web-336 起), dev 下要 `GITHUB_RUN_NUMBER=999` 起 vite 才画; 读数文字与配色 `resources/host-model.ts`, 自测 `host-model.check.ts`。
  - `?mock=page-alert`: 正在看 1101 时私聊, 1102 @我, 1103 没 @ 我先后到达, 顶部横幅与标题 (2) (#416)。

## 铃铛 (#270)

- 顶栏右上 `ui/bell/Bell.tsx`, 弹层 `KitTabs` 两道 协作 | 数据, 开着哪一道记在查询串 `?bell=` (`ui/bell/use-bell.ts`)。分道只调协议 `laneOf`, 分组置顶与角标只调 `dataGroups` / `bellCount`; 纯逻辑 `core/bell-model.ts`, 自测 `core/bell-model.check.ts`, 假数据 `core/bell-mock.ts`。
- 协作: 等我回答的任务, 成员发的 need_me 事件, 有人 @我 的会话。
- 数据道是总览 (#582, 与安卓 #574 `BellData.kt` 同排法, `ui/bell/BellData.tsx`): 最上面 "未处理告警" 是没确认的 critical / warning 事件 (一个 `KitRowGroup`, 一条一行 `KitRow`: 级别色图标, 标题, 来源 · 多久前, 右侧短说明; 至多 2 条, 其余 "还有 N 条" 就地展开 / "收起"; 点一行算确认并跳到所在群的那条消息, 关弹层), 有告警时接小标题 "总览"; 再复用旧总览的件: 设备 (`overview/Server.tsx` 的 `Devices`, 没探针不出), 提交热力 (`overview/gh/Heat.tsx`) 与 GitHub 今天 (`overview/gh/Today.tsx`, 插件没启用不出), CF 今天 (`Server.tsx` 的 `CfToday`, 只给主人), 插件卡片 (`overview/PluginCards.tsx`)。归哪个项目与安卓 `ownsActivity` 同 (`core/bell-model.ts` 的 `dataLane`): 在私聊 (不属于任何项目) 时接全局总览, 进了项目只列本项目的告警, 没有就空态; 标签数 = 没确认的严重数, 铃铛角标 `bellTotal` = 协作数 + 它。info / normal 的报告不进数据道。这几张卡放在弹层里, 它们的格子按卡宽 (`@container`) 换列, 不按窗口宽。
- 截图: `?mock=bell&bell=data` 有告警 (三条折成两行 + 还有 1 条, 两台主机, 热力, GitHub, CF), `&quiet` 没有告警, `&project` 在项目里的空态; 截 1440 与 1920。

## 规则 → 谁在守

| 规则 | 谁在守 |
| --- | --- |
| `KitAvatar` 必须说明画什么, 漏传不能等于 "画人形" (#469) | 类型: `face: Face` 必填, 删掉了 `id` / `src` / `place` / `agent` 可省参数; 头像核对 (`tools/check-avatars.ts`, `pnpm run check:kit`, CI `头像核对`) 报 "<KitAvatar> 没给 face=" |
| 画人只经 `<PersonAvatar uid>`, 按 uid 取账号头像 (#469) | 头像核对: `kind: "person"` 只许在 `src/ui/people/PersonAvatar.tsx` (与渲染件, 自测), 报错写明改用 PersonAvatar |
| 有账号头像画头像 (含自己的消息), 列表没给的人也按 uid 取到, 没设才画人形 (#462 #469) | 自测 `src/ui/kit/avatar.check.tsx` 的 PersonAvatar 段 |
| 兜底图形两端同值, 不按哈希配吉祥物, 不写首字 (#394 #457 #462) | 头像核对 (glyphParity, 吉祥物与首字规则), `avatar.check.tsx` |
| 截图假头像不用吉祥物冒充真头像 (#469) | `ui/dev/harness.tsx` 的 `mockAvatar` 画色块; 头像核对的吉祥物规则不再放过 harness |

## 界面只用这些组件 (硬性)

先用 AIOA Kit (`src/ui/kit`, #214): 与安卓 kit 包同名的品牌件, 目录与用途在 `protocol/src/v1/ui-kit.ts` (生成的说明见 `docs/api/plugin-ui.md`)。页面级与区块级的东西 (整页页头与特色背景 `KitPage`, 区块卡片 `KitBlock`, 折叠段 `KitFold`, 标签页 `KitTabs`, 数字格 `KitStats`, 小事实 `KitFacts`, 列表行 `KitRow` / `KitRowGroup`, 分组树 `KitTree`, 提示条 `KitNotice`, 三态 `KitQuiet` / `KitLoading` / `KitError`, 进度 `KitSteps`, 按钮排 `KitActions`, 表单排法 `KitForm`, 实体资料头 `KitEntityHead` (账号, 群, 成员, Agent 资料卡与资料页顶部, `docs/design/ui-spec/patterns/entity-card.md`)) 一律用它; 原子控件 (按钮, 输入框, 徽标, 弹层) 仍按下表直接用 HX-UI。旧名字 `Section` `Panel` `Quiet` `Feat` 已删; 配色 `TONE` `SERIES` `tint` 也从 `src/ui/kit` 引, `overview/parts.tsx` 只剩总览专用的 `Ring` `Meter` 等。`pnpm run check:kit` 核对两端齐全, 页面里的原生控件与写死颜色按 `design/ui-debt.json` 只减不增。

| 用途 | 组件 | 引入 |
| --- | --- | --- |
| 主题与令牌 | `ThemeProvider` / `useTheme`; 颜色只用令牌类 (`text-muted-foreground` `bg-card` `border-border` `text-success` `text-warning` `text-destructive` `text-info`), 图表配色用 `TONE` / `SERIES` / `tint`; Kit 目录 (`src/ui/kit`) 只用语义令牌: 类 `text-sem-text-muted` `bg-sem-card` `border-sem-border` 等 (`theme.gen.css` 的 `@theme inline` 生成), 变量 `--sem-*`, tone 表 `TONE` `SERIES` `KIT_TEXT` `KIT_DOT` `KIT_ALERT` `KIT_BADGE` `KIT_BAR` 由 `design/theme.json` 的 `tones` 生成到 `src/ui/kit/tone.gen.ts` (#497); 用户外观 (强调色, 圆角, 紧凑, 与安卓 `AppearancePrefs` 同名) 在 `core/appearance.ts`, 根元素变量只由 `ui/ThemeHost.tsx` 按 `themeVars` 的顺序写 (HX-UI 皮肤 -> AIOA 覆盖 -> 主题插件 -> 用户), 自测 `core/appearance.check.ts`; 皮肤覆盖, `--aioa-*` 默认值, 局部改指 (`aioa-shell-inset`) 与语义令牌 `--sem-*` 由 `design/theme.json` 生成到 `src/theme.gen.css`, 主题插件的变量映射是 `src/core/theme.gen.ts` 的 `THEME_VARS` (`pnpm run gen:theme`, #230); 不在 CSS / 内联样式 / `setProperty` 里手写 HX-UI 主题变量 (`pnpm run check:theme` 守) | `@hx/ui/theme`, `src/ui/kit` |
| 卡片与区块 | 页面区块一律 `KitBlock` (标题 + 图标 + 计数 + 右上动作), 区块里分段 `KitSection`, 次要信息 `KitFold`; 只有 Kit 不适用的特殊卡片才直接用 `Card` + `CardHeader` / `CardTitle` / `CardContent` | `src/ui/kit`, `@hx/ui/ui/card` |
| 列表行与设置项 (#535, `docs/design/ui-spec/patterns/list-row.md`) | 一律 `KitRowGroup` + `KitRow` (行首 `media`, 名称, 次行, 右侧 `value`, `badges`, 尾部 `actions`; 点法 `onOpen` / `menu` / `open` 三选一), 分组用 `KitTree`; 页面不直接用 HX-UI `Item` (`tools/check-list-row.ts` 守, 存量在它的 `WEB_ALLOW`) | `src/ui/kit` |
| 折叠 | `Collapsible` / `CollapsibleTrigger` / `CollapsibleContent`; 多段同级折叠用 `Accordion` | `@hx/ui/ui/collapsible`, `@hx/ui/ui/accordion` |
| 按钮 | `Button` (variant / size 按 HX-UI), 二次确认与危险操作一律 `KitConfirm` (#535, `docs/design/ui-spec/patterns/confirm.md`; 不直接用 HX-UI ConfirmDialog 与 `confirm()`) | `@hx/ui/ui/button`, `src/ui/kit/confirm.tsx` |
| 改名与改单个字段 (#535) | 名字在哪显示就在哪改: `KitInlineEdit` (点名字原地变输入框, Enter / 失焦存, Esc 撤, 失败留在框里); 新建取名 `KitNameDialog`; 不弹改名对话框, 不自写输入框加保存键, 规则见 `docs/design/ui-spec/patterns/inline-edit.md`, `tools/check-inline-edit.ts` 守 | `src/ui/kit` |
| 表单 | `Field` 包控件; `Input` `Textarea` `Select*` `Switch` `Checkbox` `RadioGroup` `Slider` `DatePicker` | `@hx/ui/ui/<名字>` |
| 选择器 (#535, `docs/design/ui-spec/patterns/picker.md`) | 分段 `KitSegment`, 筛选标签 `KitChips`, 找人 `KitPeoplePicker`, 长列表单选 HX-UI `Select`; 页面不直接用 `ToggleGroup` / `ChipGroup`, 不用一排按钮换颜色当选择 (`pnpm run check:kit` 守) | `src/ui/kit`, `@hx/ui/ui/select` |
| 标签与状态 | `Badge` (dot / live), `Kbd`, `Tooltip` | `@hx/ui/ui/badge`, `@hx/ui/ui/chip-group` 等 |
| 数字与指标 | `KitStat` / `KitStats` (数字在上说明在下), `KitFacts` (横排小事实); 总览专用 `Ring`, `Meter`; 走势 `Sparkline` 及 `@hx/ui/data` 图表; 柱 + 线 + 额度线且要改写悬停读数时用 `KitCombo` (`src/ui/kit/chart.tsx`, 对齐安卓 `ComboChart` 的 `limit` / `ticks` / `tipValue`, #215: 线与额度线在左主轴, 柱在右次轴, 两轴各 4 格网格对齐, 刻度在格子边上, `axisWidth` 固定轴宽让多列图对齐; 一组图用 `legend={false}` 加一份 `KitComboLegend`) | `src/ui/kit`, `src/ui/overview/parts.tsx`, `@hx/ui/data` |
| 提示与三态 | 区块里的提示条 `KitNotice`; 空 / 加载 / 出错只用 `KitQuiet` / `KitLoading` / `KitError` (`docs/design/ui-spec/patterns/states.md`, 页面不写 "加载中" 也不直接用 `Empty` / `Skeleton`, `tools/check-states.ts` 守); 第 i / n 项进度 `KitSteps`; 原子件 `Alert`, 按钮与行内转圈 `Spin`, 进度条 `Progress` | `src/ui/kit`, `@hx/ui/ui/<名字>` |
| 反馈与复制 (#549) | 操作结果一律 `kitToast` (底部居中 2 秒, 失败 `kitToast.error(原因, { retry })`, 可撤销 `{ undo }`), 根上 `KitToaster`; 复制按钮 `KitCopy` (长文本 `field`), 菜单项复制 `kitCopy`, 分享 `kitShare`; 保存类就地改用 `KitInlineEdit optimistic`; 不直接引 sonner / CopyField / `navigator.clipboard`, 规则 `docs/design/ui-spec/patterns/feedback.md`, `tools/check-feedback.ts` 守 | `src/ui/kit/feedback.tsx` |
| 弹层 | `Dialog` `Sheet` `Popover` `DropdownMenu` (按钮下拉) `HoverCard` `Command`; 右键 / 对象菜单用 `KitMenu` | `@hx/ui/ui/<名字>` |
| 代码 / 模板文字的编辑框 (高亮, 行号, `{{变量}}` 装饰, 与原文对比, 只读) | `CodeEditor` (`language` `decorations={TEMPLATE_DECORATIONS}` `wrap` `minLines` `maxLines` `readOnly` `original` `diff`), 如提示词页正文 | `@hx/ui/ui/code-editor` |
| 代码块 (只读, 带高亮与复制) | `CodeBlock` (`language` `title` `filename` `theme="auto"` `maxHeight`), 如 Docker 页的 compose 文件 | `@hx/ui/agent` |
| 表格 / 树 / 长列表 | `Table`, `DataTable` (`@hx/ui/data`), `Tree`, `VirtualList`, `ScrollArea` | `@hx/ui/ui/<名字>` |
| 应用自己的件 | AIOA Kit (`Kit*`, 见上), 分栏 `Panes`, 右键与 ⋯ 菜单 `KitMenu` / `useKitMenu` (菜单项是数据, 一种对象一份, #535 `docs/design/ui-spec/patterns/context-menu.md`; 页面不直接挂 `ContextMenu` 或指针锚点 `DropdownMenu`, `check:kit` 守) | `src/ui/kit/` |

- 头像 (硬性, #394 #462 #469): 人, 群, Agent, 机器人, 发件人一律 `KitAvatar` (`src/ui/kit/avatar.tsx`: 真头像 > Agent 品牌 > 琉璃圆里的中性图形, 圆形), 画什么由必填的 `face` 说明 (`{ kind: "person" | "agent" | "place" | "chat" | "other", ... }`), 没有默认值; 人与认不出的 Agent 没图画协议 `FACE_GLYPH` (`FaceGlyph`), 群与工作区 / 项目 / 域画 `PLACE_GLYPH`, 与安卓同值; 不按哈希配吉祥物 (看板娘 `ui/kit/mascot` 只给云 Agent 账号形象), 不写首字, 不用别的人形 / 机器人 / 齿轮 / 文件夹图标或 HX-UI `Avatar`。画人只经 `src/ui/people/PersonAvatar.tsx` 的 `<PersonAvatar uid>`: 头像由 `core/faces.ts` 的 `faces.person(uid)` 取 (自己读 currentUser, 别人读群成员页, 都没记下按批问 `GET users/faces`, 与安卓 `UserFaces` 同), 调用方手上的成员头像可经 `avatar` 先画; 会话头像用 `kind: "chat"` (数字群号画群图形, 单聊是服务端填的对方头像)。harness 的 `mockAvatar` 是程序画的色块, 不是吉祥物。
- 禁止: 有上面组件时手写 `<button>` `<input>` `<select>` 或用 div 拼卡片 / 列表行 / 标签; 写死颜色 (`#xxx`, `rgb()`, `bg-black`, `text-white`, tailwind 调色板如 `bg-zinc-900`); 为某个插件或页面写死字号行高 (用组件自带的 size, 正文 `text-sm`, 次要 `text-xs`)。
- 缺组件: 先看 HX-UI (`node_modules/@hx/ui/llms.txt`) 有没有; 只在本应用复用的小件 (两处以上) 放 `src/ui/kit/` 或对应区块的 `parts.tsx`, 内部也只拼上面的组件; 通用的去 HX-UI 提 PR, 升版本后再用, 同一个提交更新本表。

## 插件界面 (#209)

- 插件专属界面不写在这里: 插件用服务端 `views` 给组件树, `src/ui/pview` 通用渲染 (`plugin_view` 组件); 缺组件就在协议 `plugin-view.ts` 加通用组件, 两端一起加, 并在 `ui-kit.ts` 目录登记对应的 Kit 件。
- 渲染器只做映射: 每种节点画成同名 Kit 件 (`pview/nodes.tsx`), 不在渲染器里自拼样式; 行的 `facts` 用 `KitFacts` 在次行横排, `tabs` 用 `KitTabs`。
- 插槽宿主 (#214, `pview/Slot.tsx`, 数据 `core/slots.ts`): `app.page` 是 `#/plugins/_page/<挂载>/<子路径>` (侧栏插件树下列出, 外框 `KitPage`), `overview.card` 在总览底部 "插件卡片" (用户勾选, 记在本机), `plugin.detail` 在插件详情页设置下方, 下面还有 "界面诊断" (`pview/Diag.tsx`, 仅主账号); `host.detail` 在主机详情页底部 (`ui/resources/HostDetail.tsx`, ctx `host` = 探针名)。插槽只在能力表 `CLIENT_CAPS.web.slots` 登记的构建号起显示; 界面不可见时不定时重取。
- 排法与安卓一致, 只给关键信息: 列表行是 `KitRow` (名称, 次行 = `note`, 没有 note 才 `subtitle`, 行的 `facts` 用 `KitFacts`, 右侧当前值与标签), 走势, 变化, 时刻, 来源, 详情, 报价链接, 开关与操作都在点开后 (`rowOpenable`); 树用 `KitTree`, 组头也是一行 (汇总在次行); `section` 是 `KitSection` (顶层是 `KitBlock`), `fold: true` 时是 `KitFold`, 默认收起只露标题与 `summary`; 数字格用 `KitStats`。
- hxoa 管理不在 Web 里手写 (#216): 服务端 `server/src/hxoa/view.ts` 给界面, 挂 `app.page` (`#/plugins/_page/hengxin666.hxoa.page`)。云 Agent 的 "本机工作区" (`ui/cloudagent/HxoaLink.tsx`, 关联 / 新建 home 库 `ui/cloudagent/HxoaHome.tsx`) 是云 Agent 组件的一部分, 仍直接调 hxoa 接口: 工作区排成一列, 项目与 home 库分开 (hxoa 2.10.0+ 单独登记), 行上直接标 home 关系; 截图自检 `/?camock`。
- CF 额度按时段 (#215, `src/ui/resources/CfTimeline.tsx`): 存量类 (存储) 是折叠段顶上的数字格, 不画图; 图表网格最多两列, 落单的最后一张占满一行。截图自检开 `/?cfmock` (`src/ui/resources/cf-harness.tsx`, 假数据)。
- 截图自检: `pnpm -C client/web dev --port 5741` 后打开 `/?pvmock` (`src/ui/pview/dev-harness.tsx`, 外框就是 `KitPage`, 左边总览同款列表对照, 右边慢慢买形状的假数据); 加 `&pvsrc=<地址>` 预览任意插件界面 JSON。

## 提交

- 提交标题不超过 72 个字符 (commit-lint 检查, 推送后才报)。

## 验证

```bash
pnpm run typecheck
cd client/web && for f in src/agentgui/*.check.ts; do node --import tsx "$f"; done
cd client/web && node --import tsx src/core/pview.check.ts && node --import tsx src/ui/pview/render.check.tsx  # 插件界面 (#209)
cd client/web && for f in src/core/projects.check.ts src/core/notify.check.ts src/ui/chat-list/layout.check.ts src/ui/project/admin.check.ts src/ui/chat/collab.check.ts src/ui/me/ctx/ctx.check.ts src/ui/shell/project-tree.check.ts src/ui/chat/info/model.check.ts src/core/page-alert.check.ts; do node --import tsx "$f"; done  # 项目与提醒 (#345), 侧栏项目树 (#399), 群信息页 (#412), 页面内提醒 (#416)
cd client/web && node --import tsx src/ui/chat/collab.check.ts  # 引用即 @, @ 分组, 处理中与在读 (#351)
cd client/web && node --import tsx src/core/bell-model.check.ts  # 铃铛两道 (#270)
cd client/web && node --import tsx src/core/appearance.check.ts  # 用户外观的合成顺序 (#497)
cd client/web && node --import tsx src/ui/kit/inline-edit.check.ts  # 就地编辑的提交规则, 与安卓 InlineCommitTest 同 (#535)
cd client/web && node --import tsx src/ui/kit/avatar.check.tsx  # 头像兜底只有中性图形, PersonAvatar 按 uid 取真头像 (#394 #462 #469)
cd client/web && node --import tsx src/ui/chat/msg-perms.check.ts && node --import tsx src/ui/chat/message-text.check.tsx  # 消息操作权限与 Markdown 正文 (#416)
cd client/web && node --import tsx src/core/outbox.check.ts  # 发件箱的附件上传, 取消, 重试 (#416)
cd client/web && node --import tsx src/ui/resources/host-model.check.ts  # 主机详情的读数文字与配色 (#416)
pnpm -C client/web build
```

界面改动截电脑宽度暗色 (ink) 图自检, 截图贴到 PR 评论, 跑过的命令写进提交正文。合入前另一个 agent 按 skill `.agents/skills/hx-aioa-ixd-review` 只看截图做交互评审, 结果作为 `## 交互评审` 评论发在 PR 上, CI `ixd-gate` 没有它不准合 (#502)。
