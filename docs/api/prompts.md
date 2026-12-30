# 提示词接口 (#313)

发给 Agent 的提示词登记在注册表里, 主账号在 Web `#/me/prompts` 改写与 review。哪类 Agent 在哪个时刻收到哪份, 见 [features/prompts.md](../features/prompts.md)。注册表与校验在 `protocol/src/v1/prompts.ts` `protocol/src/v1/prompt-defs.ts`, 默认正文在 `server/src/prompts/<id>.md` (改了跑 `pnpm run gen:prompts` 重新生成 `defaults.ts`), 覆盖, 拼装与接口在 `server/src/prompts/`。

## 1. 鉴权与范围

- 只给主账号 (role owner, 或母号令牌); 子号, 管理员, 接入 key 一律 `403 forbidden`。例外: `GET /api/v1/probe-prompts` 也给带 `probe:agent` 的探针 key。
- 只覆盖 Worker 里生成的提示词, 客户端替主人发给 Agent 的文字 (默认任务, 从 issue 开会话; 由服务端下发, 两端不存副本), 以及 Agent GUI 探针发给本机 Agent 的文字 (编排说明, 交接头, 附件降级)。插件自带的 `prompt.md` 归插件, 随插件版本走, 这里改不了 (在 `plugin-task` 的 `{{body}}` 里原样代入, 拼好的全文里只读显示)。
- 覆盖存在 Durable Object 的 KV 键 `prompt_overrides`, 每条 `{ text, at, by }`; 删掉即回到默认。
- 只有主账号能改 (#313 定): 管理员 (role admin) 与子号一样 `403`, 不用 `isAdmin`。
- 随仓库发布的提示词文件 (`skills/hx-aioa/**`, `plugins/*/prompt.md` 与 `plugins/*/skill/**`, `docs/agent-guide.md`, `docs/agent-push.md`) 不经接口: Web 构建时打进包 (`client/web/src/ui/me/repo-prompts.ts`), 页面按组只读显示, 每份标 "改仓库文件" 与仓库路径。

## 2. 文档与写法

按场景分组 (`云 Agent · 定时巡群`, `本地 Agent 与云 Agent · 用户触发`, `提示与报错`, `客户端`, `探针`), 每条是一份从头读到尾的完整文档:

| id | 标题 | 场景 |
| --- | --- | --- |
| `setup-new` / `setup-again` | 接入语: 新接入 / 重新设置 | 定时巡群 |
| `push-setup-new` / `push-setup-again` | 仅推送接入语: 新接入 / 重新设置 | 定时巡群 |
| `agent-patrol-mention` | 定时巡群: 群里 @ 它时转进任务对话的一条 | 定时巡群 |
| `agent-feed-refill` | 定时巡群: 信息流刷到底时叫它补一批 | 定时巡群 |
| `connect-parts` | 接入语片段 (#693): 分节 group / bot / task / setup / listen / schedule / push / feed / keep, 上面四份与 `ctx-grant` 的默认正文只是五段骨架 `{{identity}}` `{{taskPart}}` `{{setupPart}}` `{{modePart}}` `{{keepPart}}`, 旧变量照旧给, 改过的旧正文照样生效 | 全部 |
| `guide` | 专属指令 (老接法) | 定时巡群 |
| `feed-format` | 信息流推送格式 | 定时巡群 |
| `plugin-task` | 插件任务 (含待办接口) | 定时巡群 |
| `todo-mcp` | 待办 MCP 工具说明 (分节) | 定时巡群 |
| `ctx-grant` | 其他 Agent 接入语 (不传产品时也用它) | 本地 Agent 与用户触发 |
| `ctx-connect-claude` / `ctx-connect-codex` / `ctx-connect-dsh` / `ctx-connect-omp` | Claude Code / Codex / DSH / OMP 接入语: 本地 Agent 按选的产品 (#413); 变量与 `ctx-grant` 同, 另有 scope (范围的中文说明) | 本地 Agent 与用户触发 |
| `cloud-user` | 云 Agent 用户触发: 网页指引 (#534 #657); 变量与 `ctx-grant` 同, 另有 workspace (经工作区映射接入时的 hxoa 登录段, #612), expires (到期时间, 不过期为空), mention (谁的 @ 送到它), gateway / manual (主人交代的事走网关对话 / 手动对话), archive (服务端把回复转进群) | 本地 Agent 与用户触发 |
| `agent-connect-deliver` | 云 Agent 用户触发: 选了网关账号时服务端经网关代发的第一条 (#645 #659), 主人口吻, 只写身份, 工作区与群消息两样持久工具怎么接好并记进长期记忆 (容器会回收, 登录状态在 `HXAIOA_HOME`), 开归档时一句 "你每轮的回复会归档到这个群"; 不附链接, 不写限制条款; 变量 name, base, scope, token, install, roomId (群范围时), workspace / workspaces / hxoaBase / hxoaToken (经映射接入时, 由切点 `agent.grant.login` 的 vars 给; workspaces 是全部绑定的一段, #700), archive | 本地 Agent 与用户触发 |
| `agent-setup-hxoa` | 云 Agent 用户触发: 工作区登录段 (#612), 拼进 `cloud-user` 的 workspace; 变量 name, workspaces (全部绑定的一段, 带各自登录, #700), hxoaBase / hxoaToken (第一个) | 本地 Agent 与用户触发 |
| `agent-workspaces` | 工作区列表 (#700): 范围映射了工作区时接入说明, 网页指引, 初始化提示, 群里 @ 转发 (只在新开上游对话的那一条, 之后列表变了也不追加, #854), 定时巡群 `next` 都带这一段, 一句 "按任务自己挑", 不替 Agent 选; 变量 lines, count | 本地 Agent 与用户触发 |
| `agent-workspace-line` | 工作区列表的一行 (#700): 名字 · 主机 · 路径: 用途, 有令牌明文时 (接入说明与网页指引) 带登录命令, 总带 `HXOA_PROFILE` (和 `hxaioa workspaces` 同一规则); 变量 name, host, path, note, base, token, profile | 本地 Agent 与用户触发 |
| `agent-workspace-login` / `agent-workspace-prompt` / `agent-workspace-notes` | 工作区列表命令: 登录 / 连接提示词 / 说明 | 本地 Agent 与用户触发 |
| `agent-workspaces-guide` | 工作区授权引导 | 本地 Agent 与用户触发 |
| `agent-connect-nudge` | 云 Agent 桥接调度: 接入劝导 | 本地 Agent 与用户触发 |
| `agent-handoff` | 云 Agent: 接入语里的交接包 | 本地 Agent 与用户触发 |
| `agent-mention-forward` | 云 Agent 桥接: 群里 @ 转给它的一条 | 本地 Agent 与用户触发 |
| `agent-init` | 云 Agent 会话: 初始化提示 (#612 P12), 第一次派活与重置会话时发 (接了什么, 有哪些工具, 怎么回报), 不含令牌; 变量 name, base, scope, workspaces (全部绑定的一段, 不带令牌, #700), send | 本地 Agent 与用户触发 |
| `agent-init-delta` | 云 Agent 会话: 初始化增量说明 (#612 P12), 协议 `AGENT_INIT_VERSION` 升了以后已初始化的会话只补这一段, 只带它没收过的那几条 (#2403: 第 2 到 9 版那几条只给低于第 9 版的会话, 第 9 版的只补第 10 版改写的 Hark 指南; 没有要补的不发); 变量 name, from, to, pre9 | 本地 Agent 与用户触发 |
| `agent-kb-guide` / `agent-hark-guide` / `agent-dispatch` | 云 Agent 会话: 知识库与引用规矩 / 与 Hark 交流的指南 / 派活 | 本地 Agent 与用户触发 |
| `codereview-rollback` | 代码评审: 需改时把总评发回作者会话 | 用户触发 |
| `codereview-session` | 代码评审插件开轮时评审会话的第一条 (变量 repo, number, round, kind, mode, head, base, token, install, ttl, workspace, workspaces, notes: 本仓评审要点) | 本地 Agent 与用户触发 |
| `group-notices` | 群里的系统消息 (分节: stale, acked, major, core-changes, core-missing) | 提示与报错 |
| `api-errors` | 接口报错 (分节: conflict, expired, feed) | 提示与报错 |
| `task-templates` | 接入向导: 默认任务 (分节: answer, todo, digest, watch; 节标题是按钮名) | 客户端 |
| `issue-session` | 从 issue 开会话 (变量 number, title, url, body) | 客户端 |
| `probe-orch` | 编排说明 (分节: instructions, child, wake) | 探针 |
| `probe-handoff` | 交接头 (分节: switch, resume, intro, omitted, end) | 探针 |
| `probe-attachments` | 附件降级 (分节: saved, failed, inline) | 探针 |

- 变量: `{{变量}}` (字母开头, 字母数字下划线)。代入一遍, 代入的值不再扫描。每份声明自己的变量 (名字, 说明, 示例值); `required` 的删了功能就坏 (如登录命令里的密钥)。 接入语骨架 (#693) 的变量不再标必填, 改由渲染结果把关 (`server/src/prompts/guard.ts`): 保存后带凭据的接入语 (新接入与仅推送新接入, 各本地 Agent 接入语, 用户触发网页指引) 用示例值渲染一遍, 必须有一行同时含登录命令与那份凭据 (群密钥 `hxaioa login`, 外接令牌 `hxaioa ctx login`), 否则 400; 改 `connect-parts` 时这几份都查。旧写法只要还带着登录行照样能存。
- 条件: `{{#if 变量}} ... {{/if}}`, 取反写 `{{#if !变量}}`, 空串或没给算没有, 可以嵌套。单独占一行的标记连同换行一起去掉。只在文档里有小差别时用 (如插件群, 自动更新开关), 读者要当成不同文档的 (新接入与重新设置, 仅推送) 分开写。
- 分节: 群通知, 报错, MCP 说明这类各自单独发出的短句写成一份分节文档, 每节以 `## <key> 标题` 开头, 节名不能改, 各节按自己的变量校验。
- 保存时用 `checkPrompt` 校验: 不能为空, 最多 20000 字, 条件要成对, 不能用没声明的变量, 必填变量都要在, 分节文档每节都要在。
- 探针组 (`plain`) 只认 `{{变量}}`, 写条件保存时报 `这份只认 {{变量}}, 不能写 {{#if}} 条件`: 探针那边只做代入。
- 版本门禁 (#313 定, 协议常量 `PROMPT_VERSION_RULE`, `check:plugins` 的报错带同一句): 提示词页的运行时覆盖不用升核心 skill 大号: 专属指令的版本是正文哈希, 覆盖一改版本就变, Agent 收到 guide 帧或群里的 "指令更新" 后重新拉取 (接入语没有版本, 主人重新复制发给 Agent 才用上)。随 skill 发版的仓库文件照旧走 check:plugins: server/src/prompts 里标了 gate 的接入语默认正文改了升核心 skill 大号, skills/hx-aioa 与 plugins/*/skill 改了升版本。

## 3. 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/prompts` | `{ prompts: PromptItem[], stale: PromptStale[] }` |
| PUT | `/api/v1/prompts/{id}` | 保存覆盖, 体 `{ "text": "..." }`; 与默认一字不差时等于恢复默认。返回 `{ item }` |
| DELETE | `/api/v1/prompts/{id}` | 恢复默认, 返回 `{ item }`; id 已不在注册表时只清掉那条失效的覆盖, 返回 `{ ok: true }` |
| GET | `/api/v1/client-prompts` | `ClientPrompts`: `{ tasks: [{ key, label, task }], issue, marks: { mark, fill, keep } }`。`tasks` 是 `task-templates` 生效正文逐节拆开, `issue` 是 `issue-session` 未代入的生效正文 (Web 用 `renderPrompt` 代入), `marks` 是接入语任务段的标题与两种占位 (客户端据此给复制前的提示) |
| GET | `/api/v1/probe-prompts` | `ProbePrompts`: `{ [提示词 id]: { [节名]: 未代入的生效正文 } }`, 只有探针组。给主账号与带 `probe:agent` 的探针 key; 探针每次连上 Hub 时用自己的 key (`AIOA_TOKEN`) 取一次, 代入 `{{变量}}` 后发给 Agent |
| GET | `/api/v1/prompt-assembled` | 拼好的全文 `AssembledPrompt`; 不带参数是示例信息流群, `?channel=&key=` 是真实的定时巡群的云 Agent, `?plugin=` 是示例群加已装插件 |

- `PromptItem`: `{ def, default, override?, effective, preview }`。`def` 是 `{ id, title, group, reader, vars, sections?, gate? }`, `effective` 是生效正文 (覆盖或默认), `preview` 是代入示例值的结果。
- `PromptStale`: `{ id, override, reason }`。注册表里已没有这个 id, 或覆盖与现在的变量或分节对不上时, 覆盖不生效 (用默认), 在这里列出原因, 不会悄悄消失。
- `AssembledPrompt`: `{ label, sample, guide, setup, parts, targets, plugins }`。`guide` 是专属指令全文 (含信息流推送格式与插件任务), `setup` 是重新设置用的接入语 (不含密钥), `parts` 是用到的文档与插件自带的 `prompt.md` (`{ kind: "plugin", id, name, source, text }`), `targets` 是可选的真实定时巡群的云 Agent, `plugins` 是带提示词的已装插件。

错误统一为 `{"error": "中文说明", "code": "..."}`:

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `bad_request` | 缺 `text`, 或校验不过 (如 `未知变量: {{oops}}; 可用: ...`, `缺少必填变量: {{key}}`, `有 {{#if}} 没有闭合`, `缺少节: acked`) |
| 403 | `forbidden` | 不是主账号 |
| 404 | `not_found` | 没有这个提示词, Agent 或插件 |

## 4. 生效

- 改动立刻生效, 不用部署。每次保存或恢复默认都向主账号的 v1 连接广播 `{ "t": "prompts", "item": PromptItem }`。
- 专属指令的版本是正文的哈希: 覆盖改变了某个定时巡群的云 Agent 的专属指令, 版本就变, 已有的 `guide` 帧, 群里的 "专属指令已更新" 与 `hxaioa guide --ack` 让它重新拉取。接口写成功后服务端马上重算一遍全部 Agent。
- 接入语没有版本: 改了之后, 主人重新复制接入语发给 Agent 才用上。
- 探针组: 探针下次连上 Hub (启动, 断线重连, 远程更新) 时取到。探针自带一份默认 (`tools/probe-agent-prompts-default.mjs`, `pnpm run gen:prompts` 从同一批 `.md` 生成), 连不上 Hub 或取不到 (旧服务端 404, key 缺 `probe:agent`) 时用手上的 (上次取到的或自带的)。

## 5. 特化模型 (#1780)

整份覆盖只能每份一份, 改一节就得存一整份副本; 特化模型把 "选哪份实现" 放到设置里: 模型 = 对一组具名步骤每步选一份实现。协议 `protocol/src/v1/spec-model.ts`, 存取与预览 `server/src/prompts/store.ts`, 接口 `server/src/prompts/spec-api.ts`, 页面 Web `client/web/src/ui/me/PromptModels.tsx` (提示词页顶上), 安卓 `ui/settings/PromptModelsView.kt` (同位置)。

- 步骤: 每份提示词整份一步 (键是 id), 分节提示词每节再一步 (键 `id#节名`, 如 `connect-parts#bot`)。
- 模型: 内置预设 (只读, 随代码走) `default` 默认模型 (全部 core), `hark` Hark 特化 (bot 节加一句, listen 节换成经网关转进对话), `push-only` 仅推送 (listen 节不接 @, schedule 节加一句); 我的模型 (B 模型) `m_xxxx` 继承一个父模型, **只存改了的步** (diff), 还原一步 = 删掉这步的 diff, 回到父模型。最多 20 个。
- 生效正文 (切点 `prompt.model`, 同步, core: 是模型链解析): 当前模型链上最近一份整份改写 > 旧的整份覆盖 (`prompt_overrides`) > 默认; 再从远到近叠上比整份改写更近的分节改写。每叠一步按注册表校验, 对不上的那步跳过并在 `stale` 里列出, 不会弄坏整份。选中的模型影响所有取正文的地方 (接入语, 专属指令, 报错, 探针...)。
- 存储: 与旧覆盖同一个 KV 键 `prompt_overrides`, 保留键 `@models` 存 `{ active, models }` (唤醒读数不变); 没有 `@models` 时等于默认模型, 旧数据照旧。
- 保存一步时按父模型这一步代进去校验 (变量, 分节), 带凭据的接入语再过登录把关 (同第 2 节); 与父模型这一步一字不差等于还原。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/prompt-models` | `SpecModelsState`: `{ active, presets, models, steps, stale, vendors }`, `vendors` 是每个厂商现在用的模型 (#2049) |
| POST | `/api/v1/prompt-models` | 新增 B 模型, 体 `{ name, extends? }` (默认继承当前选中), 返回 `{ model, state }` |
| PUT | `/api/v1/prompt-model-active` | 选中, 体 `{ id }`, 返回 `{ state }` |
| GET | `/api/v1/prompt-models/{id}/preview` | `SpecPreview`: `{ model, chain, routes, changed, step? }`, `routes` 是四种接法 (本地 Agent, 云 Agent 用户触发, 定时巡群, 仅推送) 用示例值拼好的接入语, `changed` 是链上改了的每一步与它改在哪个模型; `?step=` 带回这一步现在的生效正文 (编辑框的起始) |
| PUT | `/api/v1/prompt-models/{id}/steps/{step}` | 只重写一步, 体 `{ text }` (分节步只写那一节的正文), 内置预设 400 |
| DELETE | `/api/v1/prompt-models/{id}/steps/{step}` | 还原一步; 没改过 404 |
| DELETE | `/api/v1/prompt-models/{id}` | 删除我的模型; 继承它的改挂到它的父模型, 选中的是它就回到父模型, 绑它的厂商回到预设绑定或选中 |
| PUT | `/api/v1/prompt-vendors/{vendor}/steps/{step}` | 只对这个厂商 (`cloud:hark`, `local:codex`) 改一步, 体 `{ text }`; 第一次改建它自己的模型 (继承它当前用的, `vendor` 字段标是谁的) 并绑上, 改不进去撤掉; 厂商收不到的步 400, 坏厂商 404 |
| DELETE | `/api/v1/prompt-vendors/{vendor}/steps/{step}` | 这一步回到它继承的; 没给这个厂商改过 404 |

- 按厂商 (#2049): 厂商键 `family:product`; 发给 Agent 的提示词 (网页指引, 代发接入说明, 初始化与版本补发, 交接包, 劝导, 派活, @ 转发) 经 `agentBook` 按授权的种类与产品取它绑的模型: 自己绑的 > 预设绑定 (`cloud:hark` -> Hark 特化) > 旧的全局选中; 存在 `@models.vendors`。每个厂商收哪些步是协议 `vendorSteps`。
- 只给主账号 (同第 1 节)。改动广播 `{ "t": "prompt-models", "state" }`, 两端据此换模型表并重拉提示词表。
- 两端样例 `protocol/fixtures/spec-model/sample.json` 由 `tools/gen-spec-model.ts` 跑真实 PromptStore 生成 (安卓解码单测与截图读它)。
