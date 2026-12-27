# 提示词业务地图 (#313)

主账号在 Web `#/me/prompts` 改写与 review 发给 Agent 的提示词。打开先是按厂商的两栏 (#2049): 左边选厂商 (Hark, Codex...), 右边只列这个厂商会收到的提示词, 改了只对它生效 (协议 `spec-model.ts` 的 `vendorSteps` / `vendorModel`, 服务端发给 Agent 时经 `agentBook` 按授权的种类与产品取); 不分厂商的地图与全部提示词在 `#/me/prompts/_all`。本文先讲清楚: 哪些 Agent 会来接, 为什么接, 在这里做什么, 在哪个时刻经哪条路收到哪段文字; 哪些 Agent 根本不需要提示词。注册表与接口见 [api/prompts.md](../api/prompts.md)。

## 1. 四类 Agent

| Agent | 是谁, 为什么接 | 在这里做什么 | 提示词 |
| --- | --- | --- | --- |
| 云 Agent · 定时巡群 | 主人自己的云端 Agent, 按定时被叫醒 (原 "群 Agent")。接进来是为了替主人盯一个群: 抓信息推到群里, 回群里的消息, 插件群里按插件规则干活 (如待办) | 用 `hxaioa` 命令行取新消息, 回复, 推送, 读写插件数据 | 有, 本页大头 |
| 本地 Agent 与云 Agent · 用户触发 | 主人在群成员的 + 里接入, 拿外接令牌 (`hxc_`, #266 #534)。本地 Agent 是本机的 Codex, Claude Code 等, 被 @ 时看上下文并回帖; 用户触发的云 Agent 是 Hark, Muse 这类云端助理, 拿外接令牌临时干一件事 | 两种都用 `hxaioa ctx listen` 等 @ 收触发包, `ctx read / send` 干活; 用户触发的办完 `hxaioa ctx done` | 只有网页指引里的一段接入语 |
| 云 Agent 网关 | 主人在远端云 Agent 服务上的 Agent, 经网关插件 `hengxin666.cloud-agent` 接进 App 当聊天对象 | 主人在 App 里和它一问一答 | 没有: 服务端把主人打的字原样转发 (`server/src/cloud-agent/service.ts` 的 `send`), 引用也只是在主人原文前加一段 `>`, 不加任何我们写的话 |
| 工作区 Agent | 主人本机工作区里的编程 Agent, 经 Agent GUI 探针或 hxoa 在网页里驱动 | 主人直接和它对话, 改代码 | 它的规矩来自工作区自己的 `AGENTS.md` 与主人当场说的话; 探针只加几段固定文字 (派子会话的编排说明, 换 Agent 时的交接头, 附件降级), 在 "探针" 组 |

## 2. 定时巡群的云 Agent 的两种接法

- skill 接法 (现在的默认): 接入语里让 Agent 装 `hxaioa` 与核心 skill (`skills/hx-aioa/`), 每轮的做法都在 skill 里, 从 GitHub release 装, 不经服务端。服务端只给一次性的接入语。
- 仅推送 (`mode: push`, #168): 同样装命令行与 skill, 只用自己的定时把结果推到群里, 不处理回复。接入语单独一份。
- 老接法 (没装 skill): 每轮先 `hxaioa guide --ack` 拉专属指令, 服务端现拼一份全文给它: 指令正文 + 信息流群的推送格式 + 插件群的插件任务 (插件自带的 `prompt.md` + 服务端生成的待办接口说明)。专属指令有版本 (正文的哈希), 正文一变 Agent 就要重新拉。

插件群的规则归插件: skill 接法里是 `plugins/<id>/skill/handle.md` (随 skill 装上), 老接法里是插件的 `prompt.md` (拼进专属指令)。这两份插件自己维护, 提示词页只读显示并标出来源; 页面上的 "拼好的全文" 就是某个定时巡群的云 Agent 真正收到的样子。

## 3. 时刻与文字

| 时刻 | 谁收到 | 经哪条路 | 提示词 |
| --- | --- | --- | --- |
| 接入 (新建 Agent, 轮换密钥, 装插件) | 定时巡群 | 一句话接入的网页指引 `/agent-setup/<群密钥>` | `setup-new` 接入语: 新接入 / `push-setup-new` 仅推送接入语: 新接入 |
| 重新设置 (App 的 "复制接入语", 不换密钥) | 定时巡群 | 同上 | `setup-again` / `push-setup-again` |
| 每轮触发 | 定时巡群 | Agent 自己的定时 (内容写在接入语最后一步) | 定时内容在接入语里; skill 接法每轮不再收服务端的文字 |
| 拉专属指令 (老接法) | 定时巡群 | `GET /api/v1/chat-agent/guide` | `guide` 专属指令, 拼上 `feed-format` 与 `plugin-task` |
| 指令更新 | 定时巡群与主人 | 群里的系统消息 "指令更新", 在线长连收 `guide` 帧 | `group-notices` 的 `stale` 与 `acked` |
| 推送被拒 (信息流群发了 HTML) | 定时巡群 | `422` 报错正文 | `api-errors` 的 `feed`, 附 `feed-format` |
| 报到版本不对 | 定时巡群 | `409` 报错 | `api-errors` 的 `conflict` |
| 大版本提醒 (出现时, 兼容期剩 3 天) | 定时巡群与主人 | 群里的系统消息 | `group-notices` 的 `major` (改了什么与不更新会少什么的默认是 `core-changes` `core-missing`) |
| 兼容期已过 | 定时巡群 | `409` 报错 | `api-errors` 的 `expired` |
| 用扩展密钥连待办 MCP | MCP 客户端 | MCP `initialize` 与 `tools/list` | `todo-mcp` |
| 接入本地 Agent 或用户触发的云 Agent (#413 #534) | 本地 Agent, 用户触发 | 主人在群成员的 + 里生成一句 `帮我按照 <url> 严格操作`, Agent 打开网页指引 `/agent-setup/<hxc_令牌>`; 产品 → 提示词的表是协议 `CTX_PRODUCT_PROMPT` | 本地 Agent 按产品用 `ctx-connect-claude` / `ctx-connect-codex` / `ctx-connect-dsh` / `ctx-connect-omp`, "其他 Agent" 与不传产品的旧客户端用 `ctx-grant`; 用户触发用 `cloud-user` |
| 接入时选默认任务 | 定时巡群 (经主人) | Web 定时巡群 tab 与安卓接入向导从 `GET /api/v1/client-prompts` 取, 主人点一条填进任务框, 成了接入语里的每轮任务 | `task-templates` (一节一个按钮) |
| 从 issue 开会话 | 工作区 Agent | Agent GUI 的 issue 详情 "交给 Agent 做", 同一接口取模板, 网页代入 issue 后预填第一条消息 | `issue-session` |
| 派子 Agent (编排 MCP `hx-orch`) | 工作区 Agent | MCP `initialize` 的说明, 子 Agent 的开场, 子 Agent 完成后交回主 Agent 的消息; 探针连上 Hub 时从 `GET /api/v1/probe-prompts` 取 | `probe-orch` |
| 中途换 Agent, 原会话没能恢复 | 工作区 Agent | 新 Agent 的第一条消息前面带上之前的对话记录 | `probe-handoff` |
| Agent 不收图片, 音频或内嵌文件 | 工作区 Agent | 附件存到探针目录, 换成一句带路径的话 (或展开文本) | `probe-attachments` |
| 被 @ | 本地 Agent | `ctx listen` 触发包 | 不是提示词: 触发包只有 "触发 / 引用链 / 前文" 三段数据 (`protocol/src/v1/ctx-render.ts`) |

## 4. 随仓库发布的 (页面只读)

skill (`skills/hx-aioa/**`), 插件 skill (`plugins/*/skill/**`), 插件的 `prompt.md`, 接入文档 (`docs/agent-guide.md`, `docs/agent-push.md`) 不经服务端, 由 hxaioa 从 GitHub release 装或由 Agent 从 GitHub 读, 所以本页改不了, 只按组只读显示 (#313 P4): 地图下方 "随仓库发布的提示词", 每份标 "改仓库文件" 与仓库路径, 点开在 `#/me/prompts/_repo/<仓库路径>` 看全文与怎么改 (哪个版本号要升)。

- 内容来源: Web 构建时用 Vite `import.meta.glob(..., { query: "?raw" })` 打进包, 打开时才加载 (`client/web/src/ui/me/repo-prompts.ts`)。Web 随 Worker 一起部署, 显示的就是这次部署那个提交里的文件; 新增文件按 glob 自动出现, 不用生成器也不用在 git 里放副本。
- 没有选服务端打包: wrangler 不能按 glob 打文本模块, 要另写生成器并提交生成物或挂构建钩子。没有选从 release 拉: release 只有 skill 包, 没有插件 `prompt.md` 与接入文档, 拉到的是已发布版而不是已部署版, 还要跨域请求 GitHub。仓库公开, 这些文件不需要鉴权。
- 版本门禁 (#313 定): 见 [api/prompts.md](../api/prompts.md) 第 2 节, 协议常量 `PROMPT_VERSION_RULE`。

## 5. 不在提示词页的

- 接入面板的任务框文案与 "怎么交给它" (#693): 协议 `connect-prompt.ts` 的 `connectTaskOf` 与 `CONNECT_VIA_TEXT`, 两端照它画。
- 编排 MCP 的工具描述 (`tools/probe-agent-orch.mjs` 的 `tools()`): 是工具的接口说明, 随工具参数一起改, 留在代码里。
