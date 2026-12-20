# 处处可切面: 现状盘点 (#578)

`docs/design/aop.md` 的附表 (H1 到 H25)。对照 main `3d10533e` (2026-12-10) 的代码: 哪些行为写死在核心, 插件改不了, 内部源码自己也绕开了扩展点。行号以当时为准, 动手前重新 `rg` 一遍

## 1. 现有插件机制 (能切的部分)

| 机制 | 真源 | 能做什么 | 缺什么 |
| --- | --- | --- | --- |
| 11 个扩展点 `EXT_POINTS` | `protocol/src/v1/plugin-v2.ts:38` | multiple (命令, 组件, 界面, 挂载), layered (设置), pipeline, single | 列表封闭, skill 明写 "插件不能自定义扩展点"; 插件之间没法互相切 |
| pipeline `message.beforeSend` `push.route` | `server/src/plugins/sdk/host.ts:341` `pipeline-ext.ts` | 按 `before` / `after` 拓扑排序, 只收 `writes` 声明的字段, 返回 null 丢弃 | 只能改字段或丢弃, 拿不到 `next`, 不能包住后面的逻辑; 只按主人的启用执行 (消息归主人), 子账号的推送切不了; 设计改成每个切点声明主体账号与 `reach` (`aop.md` 第 3.5 节) |
| single `core.push.transport` `core.theme.base` `core.chat.renderer` | `host.ts:375` 与两端渲染 | 整个换掉 | 只能有一个生效, 不能叠加; 渲染器只有 4 个旋钮 (density, bubble, time, avatar) |
| 事件 `listens` (`core.message` 等) | `kernel.ts` `publish` | 落库后旁听 | 只读, 改不了结果 |
| 界面 `views` + 插槽 `mounts` | `protocol/src/v1/ui-slots.ts:52` | 往 5 个登记过的位置放内容树 | 外框由宿主画, 插件不能包住或改宿主自己的件与页面; 插件之间不能叠皮 |
| 检查 `check:plugins` | `tools/check-plugins.ts` | 清单校验, 冲突 (duplicate, order, single) | 不检查 "新功能有没有切点" |

结论: 扩展点是 "接插件的方块", 只在 #176 时挑出来的几处放了口子; 其余行为一律写死, 内部源码也直接调用, 没有走自己的扩展点

## 2. 写死点清单

| # | 写死的行为 | 位置 | 现在谁能改 | 插件能改吗 |
| --- | --- | --- | --- | --- |
| H1 | Agent 种类预设: 三种 Agent 的名字, 一行说明, 凭据, 权限上限 | `protocol/src/v1/agent-kinds.ts:27` `AGENT_KINDS`, 安卓照抄 `proto/AgentKinds.kt`, Web `ui/chat/agent-kinds.ts` | 改源码 | 不能; 不能加一种 Agent, 不能改上限; `AgentKind` 是封闭联合类型, `TOKEN_AGENT_KINDS` `isTokenKind` 写死两种, 安卓 `enum class AgentKind` (放开见 `aop.md` 第 3.11 节) |
| H2 | 一句话接入语, 接入完成通知文案 | `agent-kinds.ts:58` `agentSetupLine`, `:63` `agentJoinedText`, `server/src/agent-joined.ts` | 改源码 | 不能 |
| H3 | 提示词正文与选哪一份 | `server/src/prompts/*.md`, `book.ts`, `assemble.ts`, `agent-prompt.ts`, `tokenPrompt` (`agent-kinds.ts:53`) | 主人在提示词页改正文 (#313) | 不能; 插件只有自己的 `prompt.md`, 改不了内置的, 也不能按场景换一份 |
| H4 | 聊天推送判定: 谁被提醒 (单聊, @ 我, @全体, 自己的 Agent, 免打扰) | `protocol/src/v1/projects.ts:162` `PUSH_BY_MODE` / `notifyOf`; 服务端 `server/src/projects/push.ts:19` `notifies`; 挂法是 `pipeline.notifies` 单个函数 (`projects/wire.ts:16`) | 用户的提醒设置三态 | 不能; `push.route` 只看规则引擎给的路由, 聊天消息的判定在它之外 |
| H5 | 推送判定在三处各算一遍 | Web `client/web/src/core/notify-model.ts:50`, 安卓 `proto/Projects.kt:162` 与 `NotifyRules.kt:51` (`:link` 进程响铃) | 同上 | 不能; 就算服务端被切, 手机照样按本机规则响 |
| H6 | @ 触发外接 Agent 的条件与触发包; 触发包与巡群给 Agent 读的正文怎么排 (本质是提示词) | `server/src/ctx/service.ts:18` `fires` (权限, 接力深度 `CTX_HOP_MAX`, 谁能 @), `packetOf` (前 30 条 `CTX_CONTEXT_COUNT`); `protocol/src/v1/ctx-render.ts` (`CTX_BOT_MARK` `[bot]` 标记, `CTX_TZ_OFFSET_MIN = 480`, 合并转发标 "聊天记录", 单条 `#seq HH:MM 名字 [bot]` 加引用摘要与正文) | 颁发时的 `mention` 设置 | 不能; 正文排法归 `prompt.render` (`ctx.render`, `aop.md` 第 4 节) |
| H7 | @ 送达 Agent 的方式: 长轮询 / 休眠 WS 推触发包, 定时巡群等下一轮 `next` | `server/src/ctx/listen.ts`, `server/src/api-agent-next.ts` | 改源码 | 不能换成自己的送达方式 (主人的 Hark 例子卡在这里); 定时巡群那一半已收进切点 `agent.trigger.deliver` (#752), 外接令牌的长轮询 / WS 还写死 |
| H8 | 云 Agent 回复的提醒路由 | `server/src/cloud-agent/notify.ts:8` `CLOUD_AGENT_ROUTE` 常量 | 改源码 | 不能; 以固定路由写入, 不经过 `push.route` (见 H23), 文案与时机也改不了 |
| H9 | 定时任务的内容与顺序 | `server/src/cron.ts` `halfHourly` `heatmapDaily` | 改源码 | 插件只能加自己的 `cron`, 不能跳过或改内置的 |
| H10 | 权限判定 | `server/src/room-access.ts` `ownerSees` `authorOf`, `server/src/ctx/access.ts` `ctxSees`, `permsAllowed` (`agent-kinds.ts:42`), 插件门控 `plugins/sdk/gate.ts` | 改源码 | 不能收紧也不能放宽 |
| H11 | 界面: Kit 件, 页面, 宿主外框 | `protocol/src/v1/ui-kit.ts`, Web `client/web/src/ui/kit`, 安卓 `kit` 包; 插槽外框 `SLOT_FRAMES` | 改源码 | 只能换主题令牌与 4 个渲染旋钮, 不能给任何件套一层皮, 更不能在别人的皮上再套 |
| H12 | @ 选择器分组与备注 | Web `client/web/src/ui/chat/mention-groups.ts`, 安卓 `proto/MentionGroups.kt` | 改源码 | 不能 |
| H13 | 绕开 `push.route` 的推送: Agent GUI 审批推送, 云 Agent 回复与超时提醒的文案与时机, hxoa Agent 动态提醒 | `server/src/agent-gui.ts:66` `pushOf`, `:198` 直接 `this.d.push`; `server/src/cloud-agent/watch.ts:85` `:90` `notifyPluginGroup` (回复预览, 30 分钟超时); `server/src/hxoa/watch.ts:46-56` 提醒标题 (`定了新计划` `在验证` `要交付` `一条命令跑了 N 分钟`) 与 `:6` `WATCH_EVERY_MS` `:7` `STUCK_MS` | 改源码 | 不能; 连 `push.route` 都不经过 |
| H14 | 推送标题, 正文与时机 | 标题 `server/src/constants.ts:87` `PUSH_TITLE`; 正文 `server/src/notify.ts:23` (`N 条新消息: ...`); 兜底通道表 `server/src/pipeline.ts:52` `FALLBACK` 与 `FALLBACK_DELAY_MS`, 聚合窗口 `rules/engine.ts:96` `aggregateWindowSec`; 安卓 `:link` 通知正文 `client/android/app/src/main/java/com/hengxin/aioa/proto/NotifyText.kt`; Web 页内提醒 `client/web/src/core/page-alert-model.ts`, 安卓 `ui/MessageBanner.kt` | 规则里的聚合窗口 | 不能; `push.route` 的结果只有路由, 没有正文与时机 |
| H15 | 操作: 消息菜单, 会话行左滑与长按, 输入卡 + 菜单, 转发 | 安卓 `proto/RowActions.kt` `enum RowAct`, Web `client/web/src/ui/chat-view/ChatRow.tsx` (`quick` `menu`); `client/web/src/core/msg-actions.ts` `forward` `forwardText` (`转发自 ...`) `forwardBundle`; 输入卡 + (#565) Web `ui/Composer.tsx` `ui/Conversation.tsx`, 安卓 `ui/chat/GroupRoomPage.kt` | 改源码 | 不能加一项, 去一项, 改一项的行为 (需要列表型切点, `aop.md` 第 3.6 节) |
| H16 | 撤回与删除权限, 墓碑, 信息流写入检查 | `server/src/recall.ts:72` `RECALL_WINDOW_MS` (2 分钟), `:49` `mayRecall`, `:57` `mayAdmin`, `:18` `TEXT_RECALLED`; Web 照抄时限 `client/web/src/ui/chat/msg-perms.ts`; `server/src/feed-guard.ts:16` `feedGuard` | 改源码 | 不能 |
| H17 | @ 的细节: 引用回复算不算 @, 接力深度, 解析, 命中判定 | `server/src/bots.ts:25` `implicitMentionsAllowed`, `:22` `hopAfter`; `server/src/ctx/send.ts:31` (机器人不能 @全体); 安卓照抄 `proto/Mentions.kt:10` `hits` | 改源码 | 不能 |
| H18 | 核心 skill (随 Git 与 CLI 下发给 Agent 的最大一份提示词) | `skills/hx-aioa/`, `protocol/src/v1/agent-skill.ts:10` `CORE_SKILL` | 改源码并发版 | 不能; H3 只覆盖 `server/src/prompts` |
| H19 | DO 闹钟分派 | `server/src/timer-jobs.ts:6` `runTimer`: 兜底推送, 聚合, 确认超时, 迁移, 插件闹钟的 if / else | 改源码 | 插件只能认领自己的闹钟, 不能包住或改内置的 |
| H20 | 外部来源适配器 | `server/src/adapters/index.ts:121` `runAdapter`, `server/src/hooks.ts:39` `isHookAdapter` | 改源码 | 不能新增适配器, 也不能包住 |
| H21 | 内置规则 (就是 `core:rules` 的默认规则) | `server/src/rules/builtin.ts` `BUILTIN_RULES` | 用户规则排在它前面 | 只能经 `push.route` 改结果 |
| H22 | 两端各算一遍的纯逻辑 (同 H5 处理) | 未读: 安卓 `proto/Unread.kt`, Web `client/web/src/core/unread.ts`; "需要我": Web `client/web/src/core/attention.ts`; 撤回时限见 H16 | 改两端源码 | 不能; 服务端改了两端会不一致 |
| H23 | 固定路由: 调用方带了 `fixed`, 规则引擎与 `push.route` 插件整段跳过 | `server/src/pipeline.ts:130` `if (fixed) ev.route = fixed`; 带固定路由的调用方: 插件提醒 `server/src/plugins/sdk/notify.ts:21` `PLUGIN_NOTICE_ROUTE` (插件发的提醒别的插件切不到), 共享邀请 `plugins/share-notice.ts:7`, 审批 `projects/approval-notice.ts:7-8`, 邮件转发 `mail/rules.ts:34`, GitHub 同步 `gh/todo-sync.ts:14`, 指令更新 `agent-sync.ts:14`, Agent 接入 `agent-joined.ts:7`, 外接回帖 `ctx/send.ts:16-17`, 群里发消息 `chat-send.ts:14-15`, 云 Agent `cloud-agent/notify.ts:8` `:10` `CLOUD_AGENT_QUIET_ROUTE`, 终端关闭 `term-audit.ts:11`, 聚合窗口结束 `pipeline.ts:241` `:253` | 改源码 | 不能; 设计改成 `push.decide` 的入参 `hint`, 不再跳过链 (`aop.md` 第 4 节); 迁之前 `check-aop` 的 "固定路由" 棘轮拦新增 |
| H24 | 接入 Agent 窗口 "你用的是哪个" 的产品清单, 名字与品牌图标 | `protocol/src/v1/ctx.ts` `CTX_PRODUCTS` / `CTX_PRODUCT_TITLE` (本地 35 项) 与 `CLOUD_PRODUCTS` / `CLOUD_PRODUCT_TITLE` (云 16 项); 安卓照抄 `proto/AgentKinds.kt` `enum CtxProduct` / `CloudProduct`; 图标 Web `client/web/src/agentgui/brands.ts` `BRANDS` / `brandOf`, 安卓 `kit/AgentBrand.kt` `enum AgentBrand` (单测 `AgentBrandParityTest`); 产品到图标 Web `ui/chat/connect/connect-model.ts` `productBrand`, 安卓 `ui/groupinfo/AgentConnectView.kt` `productBrand` | 改源码 | 不能加一个产品, 换图标或名字; 服务端按清单校验 `product` (别的值 400)。收口到 `agent.kinds` (设计第 4 节) |
| H25 | 头像画什么: 发送者 / 会话没设图时按来源画的图形 (系统发送者琉璃圆 + 单色 lucide, 品牌, 人形), 哪些来源图形不当头像 | 协议 `protocol/src/v1/sender-look.ts` `senderLook` 与表 `SENDER_GLYPH` `SENDER_GLYPH_PREFIX` `SENDER_TYPE_GLYPH` `CHANNEL_GLYPH` `AVATAR_BANNED_GLYPHS` (#859), 安卓照抄 `proto/SenderLook.kt` (`tools/check-avatars.ts` `senderParity` 核对); 两端只经它取: Web `ui/kit/avatar.tsx` `lookFace` (会话 `kind: "chat"` 在件内调), `ui/chat/SenderCard.tsx` `SenderEdit.tsx` `mail/MailAvatar.tsx`; 安卓 `ui/chat/Senders.kt` `lookFace` `Avatars.kt` `MailIcons.kt`, `ui/bus/SystemConv.kt`, `:link` `link/NotifyFaces.kt`; 服务端各来源的 `SourceRef.icon` | 改源码; 插件只能给自己的通知清单 `icon` | 不能; 收口到切点 `ui.sender.face` (结果 `{ kind, glyph?, image?, brand? }`, 默认 `core:sender-look` 就是 `senderLook`), P1 起两端经 `aop.run` 调, 插件能按来源换图形或整个换掉 |

行号以 main `3d10533e` 为准 (H23 与 H6 H13 的补充以 main `ce3fee39` 为准)。H13 到 H22 是第一轮盲审 (#580) 补的, H23, `ctx-render.ts`, `hxoa/watch.ts` 是第二轮补的; H24 来自 #572 的盲审, 以 main `e82ba2d0` 为准; H25 是 #859 登记的。新增的写死点由必需检查 `ixd-gate` 用 base 分支的 `tools/check-aop.mjs` 拦: 直调名单 `DIRECT` 收本表里能按名字数的默认实现 (按编号分组, 每组第一项注了编号); H11 界面部位归 `check:kit`, 安卓照抄的 (H5 H12 H15 H17 H22 的安卓部分) 只按行为文件棘轮防新增, 已有文件里多用一次数不到, 靠评审第 7 问; 固定路由, 路由常量, 定义文件里的别名, 行为文件棘轮与 `## 切面放行` 见 `aop.md` 第 7 节

## 3. 相关 issue

| issue | 状态 | 和本设计的关系 |
| --- | --- | --- |
| #1 | 开 | 产品定位起点, "万物皆插件" |
| #99 | 关 | 插件体系重新设计; 目标第 3 条 "插件能改一切: 主题美化, 新增功能, 甚至把某个核心功能整个替换掉"; 调研里点名 Vencord 补丁冲突与 Cordis "一切皆插件" |
| #116 | 关 | `push.route` 是什么, 要不要留; 本设计把它并进 `push.decide` |
| #176 | 关 | 插件体系 v1 补齐; 正文第 4 节 "核心即插件没有落地" 至今没兑现 |
| #207 #209 #214 | 关 | 私有源服务端代码, 服务端驱动界面, 插槽; UI 切点在其上加 "皮" |
| #230 | 开 | 主题令牌; 主题插件将成为 `ui.theme` 切点上的一层皮 |
| #259 | 开 | 项目模型与提醒设置; `notifyOf` 的来源 |
| #313 | 关 | 提示词统一管理; 主人改正文成为 `prompt.render` 最外层 |
| #534 | 关 | 三种 Agent; `AGENT_KINDS` 的来源, 正文 "不把细节写死成无法再改的结构" |

## 4. 新门禁下的存量迁移

#580 合入后, 必需检查 `ixd-gate` 要求 PR 引用的每个 issue 的 `## 功能阐述` 带 `### 切点` (写切点 id, 或第一行 `无, 理由: <理由>`), 并用 main 的 `check-aop` 核切面棘轮。2026-12-11 用 `gh` 核过全部开着的 PR 与 issue, 已有功能阐述却缺 `### 切点` 的在途工作 (各 issue 已留言告知):

| 在途工作 | 缺什么 | 补法 |
| --- | --- | --- |
| PR #587 (引用 #586 #589), 2026-12-11 已 squash 合入 main (`f1718d8b`) | #586 #589 已关, 功能阐述仍缺 `### 切点`; 它带来的 `AGENT_KINDS` / `TOKEN_AGENT_KINDS` 新直调 (`Mentions.tsx` `connect-model.ts` `agent-connect.ts` `ctx/store.ts`), 定义文件 `agent-kinds.ts` 内 `AGENT_KINDS` `isTokenKind` 多用, `connect-model.ts` 内 `productBrand` 多用, 新行为文件 `protocol/src/v1/agent-connect.ts` 与安卓 `proto/AgentConnect.kt` | 已按先 #587 后 #580 的顺序处理: #580 跟上 main 后用 `check-aop --write` 把这些直调计入 `tools/aop-ratchet.json` 的 `calls` 基线, 两个新文件按 base 已有计入 `files`, 没用 `raise` 或 `registered`, 不需要 `## 切面放行`; 以后只许减少。迁到 `agent.kinds` 切点 (产品清单归 H24 的列表型切点) 时, 下一个碰这块的 PR 在其 issue 补 `### 切点` |
| #416 Web 与安卓对齐 | 功能阐述缺 `### 切点` | 下一个引用它的 PR 之前补; 对齐的行为落在 `ui.<界面>.<部位>` 与 H22 两端各算的逻辑 (随帧下发或 `run: "both"`) 上 |
| #535 通用控件复用与统一入口 | 功能阐述缺 `### 切点` | 控件包在 UI 切点里 (`ui.<界面>.<部位>`, 如 `ui.chat.composer`, 设计第 5.1 节), 写出涉及的部位 |
| #536 交互路径两步可达 | 功能阐述缺 `### 切点` | 入口与操作写 `ui.msg.actions` 这类列表型切点 |

其余开着的 issue 没有功能阐述, 引用它们的 PR 本来就要先写全六段; 开着的 PR 只有 #580 (#587 已合入)。
