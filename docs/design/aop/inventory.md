# 处处可切面: 现状盘点 (#578)

`docs/design/aop.md` 的附表。对照 main `3d10533e` (2026-12-10) 的代码: 哪些行为写死在核心, 插件改不了, 内部源码自己也绕开了扩展点。行号以当时为准, 动手前重新 `rg` 一遍

## 1. 现有插件机制 (能切的部分)

| 机制 | 真源 | 能做什么 | 缺什么 |
| --- | --- | --- | --- |
| 10 个扩展点 `EXT_POINTS` | `protocol/src/v1/plugin-v2.ts:38` | multiple (命令, 组件, 界面, 挂载), layered (设置), pipeline, single | 列表封闭, skill 明写 "插件不能自定义扩展点"; 插件之间没法互相切 |
| pipeline `message.beforeSend` `push.route` | `server/src/plugins/sdk/host.ts:341` `pipeline-ext.ts` | 按 `before` / `after` 拓扑排序, 只收 `writes` 声明的字段, 返回 null 丢弃 | 只能改字段或丢弃, 拿不到 `next`, 不能包住后面的逻辑; 只按主人的启用执行 (消息归主人), 子账号的推送切不了 |
| single `core.push.transport` `core.theme.base` `core.chat.renderer` | `host.ts:375` 与两端渲染 | 整个换掉 | 只能有一个生效, 不能叠加; 渲染器只有 4 个旋钮 (density, bubble, time, avatar) |
| 事件 `listens` (`core.message` 等) | `kernel.ts` `publish` | 落库后旁听 | 只读, 改不了结果 |
| 界面 `views` + 插槽 `mounts` | `protocol/src/v1/ui-slots.ts:52` | 往 5 个登记过的位置放内容树 | 外框由宿主画, 插件不能包住或改宿主自己的件与页面; 插件之间不能叠皮 |
| 检查 `check:plugins` | `tools/check-plugins.ts` | 清单校验, 冲突 (duplicate, order, single) | 不检查 "新功能有没有切点" |

结论: 扩展点是 "接插件的方块", 只在 #176 时挑出来的几处放了口子; 其余行为一律写死, 内部源码也直接调用, 没有走自己的扩展点

## 2. 写死点清单

| # | 写死的行为 | 位置 | 现在谁能改 | 插件能改吗 |
| --- | --- | --- | --- | --- |
| H1 | Agent 种类预设: 三种 Agent 的名字, 一行说明, 凭据, 权限上限 | `protocol/src/v1/agent-kinds.ts:27` `AGENT_KINDS`, 安卓照抄 `proto/AgentKinds.kt`, Web `ui/chat/agent-kinds.ts` | 改源码 | 不能; 不能加一种 Agent, 不能改上限 |
| H2 | 一句话接入语, 接入完成通知文案 | `agent-kinds.ts:58` `agentSetupLine`, `:63` `agentJoinedText`, `server/src/agent-joined.ts` | 改源码 | 不能 |
| H3 | 提示词正文与选哪一份 | `server/src/prompts/*.md`, `book.ts`, `assemble.ts`, `agent-prompt.ts`, `tokenPrompt` (`agent-kinds.ts:53`) | 主人在提示词页改正文 (#313) | 不能; 插件只有自己的 `prompt.md`, 改不了内置的, 也不能按场景换一份 |
| H4 | 聊天推送判定: 谁被提醒 (单聊, @ 我, @全体, 自己的 Agent, 免打扰) | `protocol/src/v1/projects.ts:162` `PUSH_BY_MODE` / `notifyOf`; 服务端 `server/src/projects/push.ts:19` `notifies`; 挂法是 `pipeline.notifies` 单个函数 (`projects/wire.ts:16`) | 用户的提醒设置三态 | 不能; `push.route` 只看规则引擎给的路由, 聊天消息的判定在它之外 |
| H5 | 推送判定在三处各算一遍 | Web `client/web/src/core/notify-model.ts:50`, 安卓 `proto/Projects.kt:162` 与 `NotifyRules.kt:51` (`:link` 进程响铃) | 同上 | 不能; 就算服务端被切, 手机照样按本机规则响 |
| H6 | @ 触发外接 Agent 的条件与触发包 | `server/src/ctx/service.ts:18` `fires` (权限, 接力深度 `CTX_HOP_MAX`, 谁能 @), `packetOf` (前 30 条 `CTX_CONTEXT_COUNT`) | 颁发时的 `mention` 设置 | 不能 |
| H7 | @ 送达 Agent 的方式: 长轮询 / 休眠 WS 推触发包, 定时巡群等下一轮 `next` | `server/src/ctx/listen.ts`, `server/src/api-agent-next.ts` | 改源码 | 不能换成自己的送达方式 (主人的 Hark 例子卡在这里) |
| H8 | 云 Agent 回复的提醒路由 | `server/src/cloud-agent/notify.ts:8` `CLOUD_AGENT_ROUTE` 常量 | 改源码 | 只能经 `push.route` 改字段, 改不了文案与时机 |
| H9 | 定时任务的内容与顺序 | `server/src/cron.ts` `halfHourly` `heatmapDaily` | 改源码 | 插件只能加自己的 `cron`, 不能跳过或改内置的 |
| H10 | 权限判定 | `server/src/room-access.ts` `ownerSees` `authorOf`, `server/src/ctx/access.ts` `ctxSees`, `permsAllowed` (`agent-kinds.ts:42`), 插件门控 `plugins/sdk/gate.ts` | 改源码 | 不能收紧也不能放宽 |
| H11 | 界面: Kit 件, 页面, 宿主外框 | `protocol/src/v1/ui-kit.ts`, Web `client/web/src/ui/kit`, 安卓 `kit` 包; 插槽外框 `SLOT_FRAMES` | 改源码 | 只能换主题令牌与 4 个渲染旋钮, 不能给任何件套一层皮, 更不能在别人的皮上再套 |
| H12 | @ 选择器分组与备注 | Web `client/web/src/ui/chat/mention-groups.ts`, 安卓 `proto/MentionGroups.kt` | 改源码 | 不能 |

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
