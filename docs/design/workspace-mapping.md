# 工作区映射: 群里看谁在做什么, 派活与续上下文 (#612)

主人 2026-12-12 定方向: 把 hxoa 服务内化为 AIOA 插件 "工作区映射", 作为一段时间的专项; 同日拍板三个待定问题, 并补了云 Agent 会话复用, 重置与旧会话保留三条。原话见下, 与本文冲突时以原话与 #612 正文为准。数据形状的真源是 `protocol/src/v1/mapping.ts`, 本文的表格是行为的真源, 改说法先改表。

术语: hxoa 是主人的仓库 HengXin666/hxoa, 把本机目录映射给远端 AI 读写与执行; hxoad 是它的服务进程; 外接令牌是 AIOA 的 `hxc_` 令牌 (`protocol/src/v1/ctx.ts`, #266); hxoa 插件是 `hengxin666.hxoa` (私有源, #97 #104 #438), 现在只挂在 "应用" 页。

## 0. 主人原话 (2026-12-12)

- 目标: 多个 AI 并行开发, "额度分散, 进度难管, 自己都忘了谁在做什么"; "把 hxoa 服务内化为 AIOA 插件 '工作区映射'"。
- 拍板: 全部实现 (M0 到 M4), Web 与安卓两端, hxoa 相关界面对齐 hxoa 本机面板; 映射挂项目层, 域与群可覆盖; 映射令牌不过期, 只手动吊销; Hark 标为 "在 Hark 对话里发需求, 它在那里回复"。
- 会话复用 (01:33): "针对云 Agent 那一端, 我们首次操作时, 需要做类似于初始化提示词的工作, 告诉它要去接什么, 或者提供什么工具来实现自动化。之后我们做任何事情, 都直接复用这个对话, 而不是重新开启一个新对话"
- 会话重置 (01:37): "如果是一个独立的新任务, 应该支持重置会话。不然的话, 很多会话一直堆在这里, 那也很烦人的。" "你也要纳入这个设计考量。"
- 旧会话保留 (01:48): "你全部保留就行了。网关上面的旧会话你也不需要去删除, 毕竟我后续可能会切回来看, 或者作为 debug。反正我们永远只操作最新的就行"

## 1. 闭环

主人在群或项目里一处看到: 谁在做哪个 issue, 计划第几步, 卡在哪, 在等谁; 并在同一处派活。闭环是 派活 → Agent 在映射的工作区干活 (每步 `hxoa ckpt`) → 群里进度卡更新 → PR 合入收卡。以前每轮只改接入弹窗一个入口 (#534 #571 #586 #589), 闭环从没接上, 本专项按闭环拆 PR (第 12 节)。

![现状: 两套令牌各管各, 群不知道代码在哪, 进度回不到群](workspace-mapping/1-now.svg)

![目标: 派活, 接入, 映射, 干活, 回传, 主人看到, 每段标出实现它的 PR](workspace-mapping/2-target.svg)

## 2. 数据模型

| 类型 (`mapping.ts`) | 字段 | 存在哪 | 说明 |
| --- | --- | --- | --- |
| `Mapping` | `id`, `scope` (`CtxScope` 里的 project / domain / room), `binds: WsBind[]` (#700, 1 到 8 个), `conn` `ws` (第一个绑定, 只给旧客户端读), `owner` (建映射的账号), `created` | 建映射账号的 hxoa 插件数据 (`ctx.table`) | 一个范围最多一条; 强制 worker 模式 (每个 Agent 一个工作树与分支 `hxoa/<名字>-<令牌id>`) |
| `WsBind` | `conn` (hxoa 接入 id), `ws` (hxoa 工作区 id), `note?` (一句用途, 最多 60 字), `name?` `path?` `host?` (服务端绑定时记的快照, host 是接入名) | 同上 | 主人 2026-12-15: "像工作区这种也应该允许一个项目绑定多个工作区, 然后由上下文直接注入 AI 这边, 让它自己去选取"; 可来自不同接入 (如本机与 VPS) |
| `MappingLevel` | `room` / `domain` / `project` | 协议常量 `MAPPING_LEVELS` | 顺序即优先级, 近的在前 |
| `AgentLink` | `grant` (外接令牌 id `ctx_...`), `conn`, `tok` (hxoa 连接令牌 id), `ws` | 同上, 表 `p_hengxin666_hxoa_links` 主键 (`grant`, `conn`, `tok`) | 一条授权 = 外接令牌 + 每个绑定一把连接令牌, 第 5 节 |
| `AgentSession` | `grant`, `via` (`gateway` / `manual`), `gateway` `agentId` `accountId?` `projectId?` (只 gateway 有), `gen`, `initVersion`, `initAt?`, `resetAt?`, `endedAt?` | 同上, 表 `p_hengxin666_hxoa_session` 每轮一行 (主键 外接令牌 + `gen`) | 云 Agent 的对话绑定, 第 7 节 |
| `MappingStatus` | `online`, `checkedAt`, `agents: MappedAgent[]` | 不落库, 现算 (5 秒缓存) | 群信息 "工作区" 段读它 |
| `MappedAgent` | `tok`, `grant?`, `product?` (经映射接入时主人点的产品), `name`, `state` (`working` 在做 / `waiting` 等待 / `idle` 空闲 / `ended` 已结束), `planStep?` `planTotal?`, `ckpt?`, `branch?`, `last?`, `online?` (hxoa 算的 3 分钟内有请求), `session?` (已初始化 / 待初始化 / 待补说明) | 不落库 | `grant` 为空 = 不是经映射接入的 (如主人本机直接连的 hxoa 令牌), 照样列出 |
| `ChatWorkspace` | `{ mapping: null }` 或 `{ mapping, level, status }` | 接口回应 | `GET /chats/{channel}/workspace` |

- 范围复用外接令牌的 `CtxScope`; 域的 id 是 `domainTarget(域 id)` (即 `d:<域 id>`), 和外接令牌与提醒设置同一种写法。工作区 (`w:`) 层不挂映射: 一个 AIOA 工作区下的项目对应不同仓库, 挂了也要每个项目覆盖。
- 地址里的 `{scope}` 用 `mappingScopeKey`: 项目与域用自己的 id, 群加 `r:` 前缀 (群名是任意字符串, 不加会和 `j:` `d:` 撞)。
- 映射颁发的令牌不过期: 外接令牌的 `expires` 写 `MAPPING_TOKEN_EXPIRES` (`Number.MAX_SAFE_INTEGER`), 每天的过期清理 (`store.prune`) 自然跳过, 不加特判。

## 3. 继承

`resolveMapping(maps, { project, domain?, channel })`: 依次找群, 域, 项目, 取第一条命中的, 连同层级返回; 都没有返回 `null`。

| 群配了 | 群所在的域配了 | 项目配了 | 结果 |
| --- | --- | --- | --- |
| 有 | 任意 | 任意 | 群的, `level: room` |
| 无 | 有 | 任意 | 域的, `level: domain` |
| 无 | 无 (或群不在域里) | 有 | 项目的, `level: project` |
| 无 | 无 | 无 | `null`; 群信息的 "工作区" 一行只给能改映射的人 (群主与管理员), 进去是 "建映射", 其他人看不到 |

同一范围出现两条 (存储保证不该有) 时取 `created` 最新的, 结果不随列表顺序变。界面写明继承来源: "继承自项目 X" / "本群覆盖"。

群的 Git 仓库跟着这条继承走 (#845): 生效那条映射里第一个 GitHub 远端 (建映射时记下主远端原始地址 `WsBind.remote`, 老映射用逻辑键 `key` 兜底) 就是群与项目的 `repoInherit`, 群资料自己填的 `repo` 优先; 就近一层没有 GitHub 远端时不越层去取远的。经切点 `repo.inherit` (core: 不给, hxoa 插件给) 算, 映射建删, 挪群, 新群归入项目时重算落库, 读路径不再打 hxoad。

## 4. 租户与权限

hxoa 插件按账号存数据 (`data:"own"`): hxoa 接入, 管理令牌 `hxadm_`, 工作区都是某个账号自己的。映射要跨过这条规则挂到多人可见的项目 / 域 / 群上, 规则如下:

| 动作 | 谁能做 | 怎么做 |
| --- | --- | --- |
| 建 / 改 / 删映射 | 项目与域: 项目管理员; 群: 群主或群管理员 (群主只有主人, 子号建的群靠管理员身份管, 同群名等设置); 建与改要这个人的 hxoa 插件里有这条接入 | 记录存在他的插件数据里, `owner` = 他; 只能选自己的接入与工作区 |
| 看映射与状态 | 能看到这个范围的成员 (项目成员, 群成员) | 服务端用 `owner` 的管理令牌调 hxoad, 只给只读的 `MappingStatus`, 不给接入地址与任何令牌 |
| 吊销某个 Agent | 映射的 `owner`, 或这条授权的颁发人 | 第 5 节的级联 |
| 请求 hxoad 的额度 | 算在 `owner` 账号的插件 `budget.requestsPerDay` 里 | 5 秒缓存, 页面不开不轮询 |

`owner` 退出项目或被移出群后映射仍在, 但状态显示 "建映射的人已不在本项目", 管理员可删; 不自动转给别人 (管理令牌是那个人的)。

## 5. 一条授权 = 外接令牌 + hxoa 令牌

不建第三套令牌。云 Agent 经映射接入时, 一次颁发两把, 以外接令牌 id 为主键记 `AgentLink`:

1. 接入窗口选了云 Agent 且群有映射, 名称正下方多一行 "同时接入工作区" (默认开); 这一行不随产品与开关挪位, 高级设置一律在它下面 (#630)。
2. 服务端颁发外接令牌 (`CtxGrantCreate` 带 `workspace: true`, `expires = MAPPING_TOKEN_EXPIRES`), 再用 `owner` 的管理令牌在每个绑定的 hxoad 上各建一把连接令牌 (名字 = Agent 名, worker 模式, #700), 每把记一行 `AgentLink`。哪把失败就收回已建的与外接令牌, 不留半条。颁发后才加的绑定在下次初始化 (网页指引, 派活会话的初始化提示) 时补发, 登录随那次带上, 群里 @ 转发与同一对话里再派活不补也不带 (#854), Agent 用 `hxaioa workspaces` 自己拿; 建失败的下次再补, 同一条授权的补发排队, 不重复建。
3. 本地 Agent 本来就在本机目录里, 只拿外接令牌, 不经映射。

吊销级联: 外接令牌现在有三条删除路, 都改成走同一个切点 `agent.grant.revoke`, 它的 `core:` 实现删外接令牌, 再按 `AgentLink` 调 hxoa `DELETE tokens/{tok}`:

| 路 | 现在的代码 | 触发 |
| --- | --- | --- |
| 主人在令牌页 / 群信息点吊销 | `server/src/ctx/grants-api.ts` `revoke` | 人 |
| Agent 自己结束 (`hxaioa ctx done`) | `server/src/ctx/route.ts` `end` | Agent |
| 每天清理过期 | `server/src/ctx/store.ts` `prune` | cron; 映射令牌不过期, 走到这里的只有旧的有期限令牌, 但关联照样清 |
| 群信息 "工作区" 段吊销某个 Agent (新) | `DELETE /chats/{channel}/workspace/agents/{tok}` | 人; 有 `grant` 时等于第一条, 没有时只删 hxoa 令牌 |

hxoa 侧删令牌失败 (hxoad 离线) 时外接令牌照删, 把 `tok` 记进待删, 下次 hxoad 在线时补删, 界面显示 "代码权限待收回"。

## 6. 接入网页给两份登录

`/agent-setup/<凭据>` (`server/src/agent-setup-page.ts`) 对带 `AgentLink` 的外接令牌多一段 hxoa 登录: `hxoa --base <地址> --login <令牌>` 与 worker 模式说明, 提示词 id `agent-setup-hxoa` (提示词页可改), 由切点 `agent.grant.login` 给出。正文仍是打开时现算, 吊销后 404。连接令牌密钥只在 hxoad 建令牌的那次回应里出现, AIOA 用外接令牌明文加密后存 (库里只有外接令牌的 hash, 库泄露也解不开), 打开网页指引时用地址里的凭据现解; 任何读接口都不带它。经映射接入时网页指引不再叫 Agent 办完就 `ctx done` (那会连代码权限一起收回)。

## 7. 云 Agent 会话: 初始化一次, 之后复用, 新任务可重置

初始化提示 (提示词 id `agent-init`) 写三件事: 接什么 (ctx 登录与 hxoa 登录), 有哪些工具 (`hxaioa ctx read` `hxoa` 命令, worker 分支规则), 怎么回报 (每步 `hxoa ckpt --step`, 走 issue / PR)。它有版本号, 改版本时只补一条增量说明 (`agent-init-delta`), 不重发整段。

| 接法 | 第一次 | 之后派活 (继续当前会话) | 重置会话 |
| --- | --- | --- | --- |
| `gateway` (经云 Agent 插件的网关) | `POST /cloud-agent/gateways/{id}/agents/{agentId}/messages` 发初始化提示, 记下回来的 `accountId` `projectId` | 一律 `POST .../accounts/{accountId}/projects/{projectId}/messages`, 同一对话 | 新对话发初始化提示, 绑定新 `projectId`; 旧对话留在网关上, 不删不归档, 主人可切回去看或排查 |
| `manual` (Hark 等只在自己对话里干活的) | 接入窗口给初始化提示, 主人自己发到 Hark 对话 | 给一行 "在原对话里发这句", 卡片注明会话已初始化 | 给 "新开一个对话, 发这段初始化提示"; 旧对话留在 Hark 那边, 不再引用 |

下一次派活前补什么由纯函数 `sessionStep(session, 当前版本)` 定: 没发过或刚重置 → `init`; 版本落后 → `delta`; 否则 `reuse`。重置由 `resetSession` 算: `gen + 1`, `resetAt = now`, `initVersion` 归零, 清掉 `initAt` 与 `projectId`, 只返回新会话。当前版本是协议常量 `AGENT_INIT_VERSION`。增量只带会话版本之后变了的几条 (#2403, `deltaText`, 与经网关送活共用), 没有要补的 (如 Hark 类的第 9 版会话) 不发, 版本照记。

落地 (P12): 三个切点, 定义在 `server/src/ctx/grant-points.ts`, `core:` 都回 409:
- `agent.session.dispatch` (P11 调 `dispatchSession`): hxoa 插件接有 `AgentLink` 的令牌。没有会话开第 1 轮 (网关接入的要给 `target {gateway, agentId}`), 选了重置开新一轮; 新一轮先落库再发, 旧行不动。补的初始化或增量与活拼成一条发出 (分两条发, 第二条会排在第一条的回复之后)。同一把令牌的派活与重置排队, 并发不会发两遍初始化; 发失败不记已初始化。
- `agent.session.reset`: 同上, 只发初始化提示。
- `agent.session.send`: 云 Agent 插件接自己登记的网关, 网关要是颁发人的 (否则 403); 有 `projectId` 发到那个对话, 只有 `accountId` 先新开对话 (重置), 都没有发到 Agent 当前对话。hxoa 插件不点名云 Agent 插件。
- 手动 (Hark) 不发, 回 `{line, text}`, `line` 三种: 第一次 "在同一个对话里发这段", 重置后 "新开一个对话, 发这段初始化提示", 之后 "在原对话里发这句" (`MANUAL_PASTE_LINE`)。
- 吊销外接令牌 (`agent.grant.revoke`) 时最新一轮标 `endedAt`, 记录都留着, 之后派活与重置 409。

旧会话一律保留 (主人 01:48): 重置不删也不归档任何旧对话, 网关与 `manual` 一样; 派活, 补初始化与增量说明只发到最新一轮 (`gen` 最大) 绑定的对话。

什么时候重置:
- 继续同一件事 (同一个 issue, 同一条讨论) 复用绑定的对话, 这是默认。
- 独立的新任务可以重置。派活时两个选项: 继续当前会话 (默认) / 新任务, 重置会话 (`DISPATCH_MODES`)。
- 群信息 "工作区" 段每个云 Agent 行有 "重置会话", 点了先确认 (`KitConfirm`: "会新开一个对话并重发初始化提示, 旧对话保留, 之后的需求只发到新对话"), 地址 `POST /chats/{channel}/workspace/agents/{tok}/reset`。
- 行上显示会话状态: 已初始化 / 待初始化 / 待补说明, 与第几轮 (`gen`)。

Hark 不在群里领单 (#612 正文 "Hark 的边界"): 它的 `via` 固定 `manual`, 接入窗口里标 "在 Hark 对话里发需求, 它在那里回复"; 它的外接令牌只有读与发 (不收群消息): 读群上下文, 经映射连工作区干活, 进度靠 `hxoa ckpt` 与分支名回到群里; 发只用来归档, 每轮回复主人后在群里发一条 "[Hark 归档] ...", 群是上下文的归档地, 本地 Agent 读群就能接续 (#635)。

## 8. 进度卡

群里 @ Agent "做 #N" (或 Hark 对话里派的活) 生成一张进度卡消息: issue, 计划, 第几步, 分支, PR, 卡点。

| 事件 | 来源 | 卡片 |
| --- | --- | --- |
| 派活 | 群里 @ (网关接入的云 Agent) | 新卡, "待开工" |
| Hark 开工 | 主人在 Hark 对话里派, 分支名 `hxoa/<身份>-<N>-*` 或检查点里的 #N | 在它接入的群出卡, 之后同样更新 |
| `hxoa ckpt plan` | hxoa 活动 / 推送 | 填计划 |
| `hxoa ckpt ... --step N` | 同上 | 进度到第 N 步, 最近检查点 |
| 卡点 (hxoa `attention` / `last_err`) | 同上 | 标 "需要你看" |
| 开 PR | GitHub 插件 | 填 PR |
| PR 合入 | GitHub 插件 | 收卡, "已完成" |

卡片和 Agent 按分支名 `hxoa/oa_N-*` 与 issue 号关联, 所以不在群里领单的 Hark 的活也能出卡。群里 @ Hark 派活不接: 它回一句 "Hark 只在主人的 Hark 对话里接活, 这次没有派出去" (`PROGRESS_HARK_GROUP`), 不派不出卡。Hark 卡在小事实里多一格 "Hark: 在 Hark 对话里发需求, 它在那里回复" (手机宽度标题行放不下)。状态色: 待开工灰, 在做蓝, 需要你看黄, 已完成绿 (与进度条同色)。卡片自带外框, 两端都直接占气泡的位置, 不再套气泡。卡片是消息, 原地更新 (同一条消息改内容), 不刷新消息。

## 9. 在线与心跳; hxoa 仓要改的 (M3)

M1 只读不改 hxoa: 映射在线 = `GET /v1/admin/hello` 通且工作区存在; Agent 在线 = 令牌 3 分钟内有请求。M3 改 hxoa 仓 (HengXin666/hxoa):

| 改动 | 为什么 |
| --- | --- |
| 令牌加 `paths` (子路径白名单) 与 `ro` (只读): `ro` 拒写与 `exec`; `paths` 拒越界, 根目录 `ls` / `grep` 过滤, 有 `paths` 时关 `exec` | 云 Agent 只该碰映射给它的部分 |
| 远程 `GET state` 视图去掉连接令牌的 `secret` | 现在管理令牌调用方能拿到每个连接令牌的密钥, AIOA 不该经手; AIOA 侧 P1 先收到即删 |
| `observe` 进远程白名单 | 现在只本机可用, AIOA 审计页要读 |
| `Push{url, hmac}`: 每分钟心跳 + 令牌事件 (建, 删, 首次连上, ckpt), 异步有界队列 | 不靠页面轮询也知道离线与进度 |

AIOA 收推送 (P10, #620): 建映射时给接入生成签名密钥并调 hxoad `PUT /v1/admin/push` 登记 `POST /api/v1/hxoa/{id}/push`, 对原始请求体校验 HMAC; 心跳只放内存, 读状态时 3 分钟内有心跳用推送, 超过就离线, 没收到过心跳照旧轮询 (hxoad 太老回 404 也是); 离线按读的时刻算, 不占 DO 闹钟 (到点要发提醒时再加)。令牌事件落库 (每条接入最近 500 条) 给审计页读 (`GET /api/v1/hxoa/{id}/audit`), hxoad 停了也查得到, 不只靠它的 `ops`。

## 10. 界面: 对齐 hxoa 本机面板

hxoa 管理与 "Agent 活动" 页现在由服务端 `server/src/hxoa/view.ts` `activity-view.ts` 产出通用插件视图, 两端通用渲染器 (Web `ui/pview`, 安卓 `kit/PluginView*.kt`) 画, 和本机面板不像的根因在这里。规则 (#216): 不在任何一端手写 hxoa 管理页, 缺什么在协议 `plugin-view.ts` 加通用节点 (不点名 hxoa), 两端一起加。

| 本机面板有的 | 做法 |
| --- | --- |
| 四个状态词 在做 / 等待 / 空闲 / 已结束 | `MAPPED_AGENT_STATE_LABEL`, hxoa 视图与群信息段同词 |
| 按工作区分组的 Agent 卡片 (色条, 状态词, 进度条, 一行检查点, 正在做, 最后错误, 收起的时间线) | 新节点 `cards` + `rail` (时间线) + `chips` (文件片) |
| "需要你看" | 新节点 `attention` |
| 令牌行动作常显 (连接提示 / 合并 / 删除), 删除先确认 | 行的常显动作 + 确认 |
| 复制连接提示前测公网可达 | 动作前置检查, 不通时说明原因 |

群信息 "工作区映射" 段 (Web 群信息页, 安卓群资料 "群里的 Agent" 旁): 在线否, 继承来源, 每个 Agent 一行 (名字, 状态, 第几步, 最近检查点, 分支, 会话状态), 行尾 吊销 / 重置会话 (都先确认); 吊销了的不留卡片, hxoad 离线时只留名字一行 "已吊销 · 代码权限待收回", 可关。项目设置与域菜单 (安卓域补设置入口) 有 "工作区映射" 一行。插件标题 "Agent 活动" 等在私有清单仓 `aioa-private-plugins`, 改名 "工作区映射" 在那里改。

## 11. 接口

| 方法 与 路径 (`mapping.ts` 常量) | 期 | 说明 |
| --- | --- | --- |
| `GET/PUT/DELETE /api/v1/mappings/{scope}` (`PATH_MAPPING`) | P4 | 第 4 节权限; 非范围成员 403 |
| `GET /api/v1/chats/{channel}/workspace` (`PATH_CHAT_WORKSPACE`) | P4 | `ChatWorkspace`; 聚合 hello + state + activity, 按映射工作区过滤, 5 秒缓存 |
| `DELETE /api/v1/chats/{channel}/workspace/agents/{tok}` (`PATH_CHAT_WORKSPACE_AGENT`) | P4 | 吊销, 第 5 节 |
| `GET /api/v1/chats/{channel}/workspace/agents/{tok}/session` (`PATH_CHAT_WORKSPACE_AGENT_SESSION`) | P12 | 读会话: 状态, 第几轮, 全部轮次, 第 7 节 |
| `POST /api/v1/chats/{channel}/workspace/agents/{tok}/reset` (`PATH_CHAT_WORKSPACE_AGENT_RESET`) | P12 | 重置会话, 第 7 节 |
| `POST /api/v1/hxoa/{id}/push` | P10 | hxoad 推送, HMAC |
| `GET /api/v1/hxoa/{id}/audit` | P10 | 推送状态与令牌事件, 只给接入主人 |

## 11.1 逻辑工作区与机器优先级 (#749)

主人 2026-12-18: Agent 要能自己列出它能用的全部工作区 (`hxaioa workspaces`), 主人加撤权限后再查就是新的; 同一工作区按 git 远端认, 可能同时在本机与 VPS 的 hxoad 上; 优先级是全局的一个机器顺序 (默认本机优先), 在 AIOA 里统一设, 不许单个工作区覆盖; 优先的离线回落下一台; 提示词沿用各 hxoad 生成的。

- 数据: 逻辑工作区 = 远端键 → 各机器候选 (绑定的键存进映射 `WsBind.key`, 不靠进程内存); 全局机器顺序 = 账号一份接入 id 列表; Agent 的可用集合 (切片 1) = 授权范围解析到的映射绑定换成键; 令牌在挑中的机器上按需建, 和第 5 节同一张关联表。
- 切点 `agent.workspaces` (外接令牌, 明文, `prompt?`) → `AgentWsList`; core 空, hxoa 切面填; 插件可在它外面改选机或增删项。
- 读各台状态的等待不在 DO 里 (#1590): Worker 收到 `GET /ctx/workspaces` 先带 `X-Aioa-Gw-Plan` 问 Hub, Hub 过切点 `agent.workspaces.prefetch` (`{ grant }` → `{ fetch }`; core 空清单, hxoa 切面按 `listFor` 同一批机器列各台 `GET /v1/admin/state`, 超时 `timing.stateMs`) 回清单; Worker 并行取完, 带 `X-Aioa-Gw-Fill` POST 到内部路径 `/ctx/workspaces/fill`, Hub 在这些结果的作用域里原路跑 `agent.workspaces` (hxoa 服务出网经 `gwReplay` 按地址重放, 发过写请求后代取作废)。清单空, WS 升级, 外部带来的内部头 (Worker 剥掉) 都照原路; 做法同 #1569 人员池。
- 离线那台不在 DO 里干等 (#1980): hxoa 插件 Hub 内存记 "这台上次读 `/state` 没读到" (`StateDown`, `server/src/hxoa/push-live.ts`, 接入 id → 时刻与原因, 不落库, 重启清空)。`machinesOf` (列工作区, 总览, 转授, 收回, 浮窗, 开通清单) 与开通清理的 `madeNamed` 读状态都经它: 记着且这台不在线 (读副本 WS 没开, 心跳不新鲜), 记号不到 10 分钟时只短探 `timing.probeMs` (1.5 秒), 回来了的当场读到并清掉记号, 没回按上次的原因答离线 (文字同等满那次); 在线, 记号过期, 或等满 `stateMs` 没读到才记下 (短探不顺延)。开通的目标机 (`waitConn`) 照旧等 `provisionMs`。线上 hx-arch 长期离线时, 每次列工作区在 Hub 从约 6 秒降到约 1.5 秒。
- 在线但 `/state` 超时的那台也短探 (#2183): 心跳新鲜或读副本 WS 开着, 但上次等满 `stateMs` 才没读到 (记号多记 slow) 时, 记号 5 分钟内 (`STATE_SLOW_HOLD_MS`) 只短探 `probeMs`; 等满的结果本来也只是 "心跳在按在线算" (#1260), 和短探没回一样。快错 (5xx, 拒绝) 不算 slow, 在线照旧等满; 5 分钟到了照原路等满一次再记, 一台慢机每 5 分钟至多让主 Hub 等满一次。
- 收回与补标也不在 DO 里等 (#1673): fill 作用域里 `revokeLink` (`DELETE /v1/admin/tokens/<id>`) 与 `markTempOnce` (`PATCH`) 不出网, 记成代做清单 (`GwCall`, `server/src/cloud-agent/gw-prefetch.ts`), 关联照旧当场去掉; Hub 回包头 `X-Aioa-Gw-Side` 带清单, Worker 剥掉后在 `waitUntil` 里并行做完, 结果带 `X-Aioa-Gw-Later` POST 回 fill, Hub 过同一切点 (`{ grant, done }`) 由 `settleDone` 记账: 收回没成 (非 404) 记待删, 补标成了或令牌已不在记标记。fill 作用域外 (主人改直授的 `reclaim`, 补删, 回填) 照原路。
- 工作区一段 (提示词 `agent-workspaces`) 末尾引导 Agent 随时用 `hxaioa workspaces` 查; 每项登录 `agent-workspace-login`, `--prompt` 时 `agent-workspace-prompt` 在 hxoad 提示词前只补一句用哪个 `HXOA_PROFILE`; 接入说明与列表的 `HXOA_PROFILE` 同一规则 (`hxoaBindProfiles`), 免得 Agent 同一工作区登录两次。
- 能否给登录看授权上的 `workspace` 标记 (颁发时写), 不从关联数推; 关联一把登录都没给出时不删空。
- 切片 2 (按 Agent 单独授权): 主人在云 Agent 对话页的 "工作区" 浮窗里给这个网关账号接入的外接令牌直接勾远端键 (`p_hengxin666_hxoa_grant_ws`, 主键 (外接令牌, 远端键), 记勾选人与当时挑中那台的快照); Agent 的可用集合 = 映射解析出的 ∪ 直授的 (同一机器主人并成一组, 映射在前, 接入说明的 `HXOA_PROFILE` 不变); 取消勾选当场按上面的收回规则收各台的连接令牌 (主人亲手取消, 不留最后一把), 吊销外接令牌时清行; 勾了工作区的令牌补上 `workspace` 标记。浮窗只列, 不在这里选机器建令牌; 引导是提示词 `agent-workspaces-guide` (让 Agent 跑 `hxaioa workspaces`)。
- 机器顺序在 hxoa 插件页 (views) 最前一段, 两台以上才出, 上移 / 下移即存 (`orderMove`), 各台按顺序排; 两端照 views 画, 只有全局一份。

## 12. 分期

| PR | 做什么 | 依赖 |
| --- | --- | --- |
| P0 (#613) | 本文, `mapping.ts`, 单测 | 无 |
| P1 | 活动解析补 `attention` `last_err` `ckpts` `fails` `recent[].id`; 服务端丢弃令牌 `secret` | 无 |
| P2 | 插件视图新节点 `cards` `rail` `chips` `attention`, 行常显动作 + 确认 (两端) | P1 |
| P3 | hxoa 视图重做, 对齐本机面板 | P2 |
| P4 | 映射服务端 (第 11 节前三行) | P0 |
| P5 / P6 | 映射 Web / 安卓: 项目与域设置, 群信息 "工作区" 段 | P4 (部件依赖 P2) |
| P7 | 一句话接入服务端: 双令牌颁发, 吊销切点, 接入网页 hxoa 段 | P0 P4 |
| P8 | 接入窗口两端: "同时接入工作区", Hark 标注 | P7 |
| P9 | hxoa 仓: `paths` `ro`, 去密钥, `observe`, 推送 | 无 |
| P10 | AIOA 收推送, 离线判定, 审计页 | P9 P4 |
| P11 | 进度卡 (两端) | P5 P6 P8 P10 |
| P12 | 云 Agent 会话绑定: 初始化一次, 复用, 重置 | P7 |

### 切点

切点运行时 (#578 P1) 落地前, 各 PR 在功能阐述 `### 切点` 照这张表写; 默认实现都是 `core:` 切面, 多个插件在同一点各自 `mine ? 自己处理 : next()` 可共存。

| 切点 | 入参 → 结果 | `core:` 实现 | 期 |
| --- | --- | --- | --- |
| `workspace.context` (#700) | (看的 Agent `grant?`, 群 `channel?`, 外接令牌明文 `token?`, 补发 `mint?`) → `WsContext[]` (名字, 主机, 路径, 用途, hxoad 地址, `HXOA_PROFILE`, 有明文时的连接令牌) | core: 空; hxoa 切面按群 (没有时按授权范围) 解析映射, 列全部绑定, 有明文时解出它那把的连接令牌; 提示词 `agent-workspaces` / `agent-workspace-line` 渲染, 接入说明, 网页指引, 初始化提示, @ 转发新开对话的那一条, 定时巡群 `next` 与 `ctx/me` 都带, 不替 Agent 选 | #700 |
| `workspace.mapping.resolve` | (映射列表, 群的位置) → `MappingHit` 或 null | `resolveMapping` (群 > 域 > 项目) | P0 登记, P4 接上 |
| `perm.check` 动作 `mapping.set` `mapping.view` `workspace.agent.revoke` `workspace.session.reset` | (谁, 动作, 范围) → 允许 / 拒绝 | 第 4 节的表 | P4 P12 |
| `workspace.status.read` | (映射, 看的人) → `MappingStatus` | 用 `owner` 管理令牌聚合 hello / state / activity, 5 秒缓存 | P4 |
| `agent.connect.deliver` | (授权, 接入说明) → 送到的账号与对话 | 接入说明由提示词 `agent-connect-deliver` 渲染 (主人口吻, 身份与两样持久工具的登录, 令牌直接给, 不附链接, #659); core 经 `agent.session.send` 发到授权目标账号的新对话 (标题 "接入 名称"), 对话记进授权目标, 第一次派活进同一个对话; 送不到颁发 502 并收回令牌 | #645 |
| `agent.reply.archive` | (颁发人, 网关, 账号, 对话, 回复全文, 状态) → 转了几条 | core 不转; hxoa 插件找到绑定这个对话的授权, 以它的身份发进它接入的群 ("归档 · 名字 回复"); 网关回调落定时调 | #641 |
| `agent.mention.status` | (令牌 id, 群, 消息 seq, 发消息的人) → `MentionDelivery` (已送达 / 等它来取 / 送达失败 + 原因) | `CtxService.status`: 令牌没了, 没接入, 不收 @ (只读, 或 Hark 这类只接主人对话), 不收这人的 @, 没触发是失败; 送达记录到了这条是已送达, 否则等它来取; 两端在自己发的 @ 消息下显示, 点开临时对话 | #661 |
| `agent.mention.forward` | (令牌, 群, seq, 发消息的人, 正文, 附件 `files?`) → `{ handled, messageId? }` | `CtxService.forward`: 接了网关账号 (桥接) 就以接入人身份经 `agent.session.send` 发到 `target` (这条只结构化 @ 了它自己时正文删掉 `@它的名字`, 还 @ 了别人时原样) (附件里的图片读成 base64 放进 `media`, 转不了的在正文留占位, #691), 记 `ctx_bridge`, 发不出去记失败; 先过 `agent.bridge.admit`, 不放行就排队; 范围令牌接了账号时每群在同一账号下新开一个对话 (`ctx_session`, #723); 工作区与范围两段只在新开上游对话 (初始化) 时带, 不铸绑定, 新开的对话记下之后进它 (#854); 否则不接, 照 listen 送达 | #672 #723 |
| `agent.connect.templates` | (接入人, 群, 模板清单) → 模板清单 | core 原样给; 入参是实例设置 `connectTemplates` 或仓库自带的 `agent-templates.json`, 随 `GET /chats/{channel}/ctx` 的 `templates` 下发 | #705 |
| `agent.mention.reply` | (令牌, 群, seq, ok, 改卡的一步 `step: TurnStep`, 出错原因 `text?`) → `{ posted }` | `postTurn`: 网关回调对上桥接转发时以它的身份在原群开一张回合卡并引用 seq; 盯网关会话取回的后续回复 (#681) 按网关顺序 `append`, 附件存成本群文件后 `media` 按 id 换上 (#696), 上游此刻在做什么变了时 `live` (#712, 回调前就开张), 盯梢停时 `settle`; 卡按协议 `turnApply` 改, dedupeKey `bridge:<seq>` 原地更新, 装不下另起 `#2`, 群里一回合一条 (#687); 正文里整段或一个代码块是信息流 JSON 时从卡里拆出, 另发一条信息流消息 (`feedOfReply`, #705); 出错不发, 状态行写原因 | #672 #681 #687 #705 |
| `agent.mention.work` | (令牌, 群, 它在本群最近的转发记录, 现在) → `{ work?, until? }` | 协议 `ctxBridgeWork`: 回合还在进行 (`ctxBridgeTurnOpen`: 等回调没过 31 分钟, 或回调后还在盯会话) 是工作中, 等回调的截止按最新一次; 否则 2 分钟内落定的失败或超时带原因; 最新一回合盯梢取到的上游动态写进 `work.live` (#712, 两端工作轨显示); 结果并进在线状态 `typing`, 两端状态行与右栏显示; 转发, 回调落定与动态变时重算 | #681 #712 |
| `agent.turn.record` | (令牌, 群, 发起这回合的 seq, 要看的人 by, 网关消息 id mid, core 算的 allowed, 条数上限, 这个群的上游对话 session?) → `{ items?, note?, denied? }` | 回合卡的执行记录 (#712): core 只判权限 (接入人, 或按谁能 @ 它能 @ 它的群成员), 不许看 `denied` (403), 许看给 "没有记录"; 云 Agent 插件的切面取网关这个对话最近 100 条, 这一回合标 `mine`; 插件可改 allowed 收紧或放宽 | #712 |
| `agent.bridge.admit` | (令牌, 群, 占着坑位的群 busy, 排队的群 queue, 坑位数 slots) → `{ admit }` | 桥接调度 (#723): core 同群在跑放行 (话并进正在跑的回合), 坑满或排头不是本群不放行 (记 queued 排队, 回合卡与工作轨写 "排队中 第N"), 否则放行; 坑位 core 给 3 (`CTX_BRIDGE_SLOTS`), 共用一个对话的接法给 1; 坑位空出来先来先到再问; 插件可改坑位或插队, 见 `docs/features/scope-agent.md` | #723 |
| `agent.read.guard` | (令牌, 任务群 tasks, 候选群 rooms) → `{ rooms, denied }` | 跨群读防泄漏 (#723): core `readGuardCore`: 单群令牌原样; 每个任务群要等于目标群, 或目标群没关 `scopeRead` 且看得到任务群的人都看得到目标群; 没有任务群只拦关了 `scopeRead` 的; 读接口 rooms / messages / thread / bundle / search 都过它, 跨群读记进执行记录 | #723 |
| `agent.face` | (设的图, 产品, 种类, 单独展示清单, 令牌 / 来源) → `AgentFace {avatar?, product?}` | 协议 `agentFace`: 接入人设的图 > 单独展示的产品 > 空 (两端兜底人形); 随 `GET /chats/{channel}/ctx` 的每个 bot 与 poll 下发, 两端所有画接入 Agent 头像的地方只读它 | #711 |
| `agent.gateway.online` | (令牌, 群, 现在) → `{ reach? }` | core 给空 (内核不认识网关, 离线); 云 Agent 插件 (`cloud-agent/reach.ts`) 按最近一次对网关的请求或 `/health` 探测给连通, 只在内存; 判定是协议 `ctxOnlineOf`: 工作中 / 在线 · 待命 / 离线带原因, 两端右栏同一份 (`protocol/fixtures/gateway-online/cases.json`) | #861 |
| `cloud-agent.forbidden.retry` | (颁发人, 网关, 账号, 第几次换 `attempt`, 上游原话) → `{ retry, error?, waitMs? }` (#1053: 换完等 `waitMs` 再重发, core 3 秒起翻倍封顶 30 秒) | 云 Agent 插件 `rotate.ts` `rotateCore`: 按账号的发送 / 新开对话 (`send` `sendToProject` `createProject`, 桥接 @, 接入送达, 插件发消息都经它们) 被上游 403 时, 没到 `CLOUD_AGENT_ROTATE_MAX` (3) 就换这个账号的代理 (`POST /accounts/{id}/proxy/rotate`) 并重发同一请求; 到上限或换 IP 失败就停, 抛上游原话加 "(已自动换 IP N 次)"; 换 IP 本身与非 403 不走这里 | #861 |
| `ctx.dispatch.agents` `ctx.dispatch.send` `ctx.dispatch.reply` | (外接令牌, 是否带额度) → `CtxAgents`; (令牌, `CtxDispatchReq`) → `CtxDispatched`; (令牌, messageId) → `CtxDispatchReply` | `server/src/ctx/dispatch.ts`: 要 `dispatch` 权限 (颁发时勾, 默认不给), 颁发人开着云 Agent 插件, 只碰颁发人自己的网关 (否则 403); 列出每条网关工作区的 Agent 与忙闲 (取不到的网关进 errors); 发活经 `agent.session.send` (被拒自动换 IP 同 `cloud-agent.forbidden.retry`), 给 projectId 或 fresh 时按 Agent 的账号发到那个对话或新开对话; 取回复按颁发人网关的发送记录对上会话再 `matchReply` | #861 |
| `agent.grant.scope` | (颁发人, 种类, 产品, 请求的权限与谁能 @, `workspace`) → (权限, 谁能 @) | Hark 这类没选网关账号 (`manual`) 只留读与发 (发只归档每轮回复); 选了账号 (#640) 走网关只读, 回复由 `agent.reply.archive` 转; 谁能 @ 只有我; 插件可放宽或收紧 | #635 |
| `agent.grant.issue` | (颁发请求, `workspace`) → 外接令牌 + `AgentLink` | 第 5 节, 第二步失败回滚 | P7 |
| `agent.grant.revoke` | (外接令牌, 来源: revoke / end / prune / workspace) → 已删 | 删外接令牌, 按 `AgentLink` 删 hxoa 令牌, 失败记待删 | P7 |
| `agent.grant.login` | (外接令牌, 它的明文) → 网页指引里追加的登录段, 与代发接入说明的变量 `vars` | 空; hxoa 切面用明文解出连接令牌, 渲染 `agent-setup-hxoa`, vars 给 hxoaBase / hxoaToken (#659) | P7 |
| `agent.grant.open` | (外接令牌, 读取方 UA, 时间) → 第一次读取接入链接的时间 | 记进授权 `opened` (只写一次), 经授权读接口 `GET /ctx-grants` 下发给接入进度第 4 步 | #653 |
| `agent.setup.page` | (页标题, 正文, 请求的 Accept; 凭据无效时没有标题与正文) → (状态码, Content-Type, 响应正文) | 200 出 `text/markdown; charset=utf-8`, `# 标题` 加正文; Accept 带 `text/html` 时同一份正文用 `text/plain; charset=utf-8`; 无效 404, 正文也是 Markdown | #657 |
| `prompt.render` id `agent-setup-hxoa` `agent-connect-deliver` `agent-init` `agent-init-delta` `agent-dispatch-line` | (id, 变量) → 正文 | 提示词书默认正文 | P7 P12 |
| `agent.kinds` | 账号 → 种类与产品表 | Hark 标 "在 Hark 对话里发需求, 它在那里回复", `via: manual` | P8 |
| `agent.session.dispatch` | (会话, 任务, `DispatchMode`) → 发到哪个对话, 先补什么 | `sessionStep`: init / delta / reuse; gateway 发同一 `projectId`, manual 出一行 | P12 |
| `agent.session.reset` | (会话, 发起人) → 新会话 | `resetSession` (gen + 1), 旧对话保留; gateway 下次派活新开对话发初始化提示; manual 给 "新开一个对话, 发这段初始化提示" | P12 |
| `agent.bridge.reset` | (授权, 操作人) → 新授权 | core 在 grants-api: 只有接入人, 要桥接且记了网关账号; 新令牌渲染接入语发到同一账号新对话, 送到才换令牌 hash 与 `target.projectId`, 清每群对话; 旧对话保留 | #811 |
| `ingest.adapt` 来源 `hxoa` | (hxoad 推送) → 心跳 / 令牌事件 | HMAC 校验后更新在线与进度 | P10 |
| `workspace.presence` | (最后心跳, 现在) → 在线 / 离线 / 未知 | `presenceOf`: 没收到过心跳未知 (轮询), 3 分钟没心跳离线 | P10 |
| `workspace.card.update` | (卡片, 事件: ckpt / PR 开 / PR 合入) → 新卡片内容或收卡 | 第 8 节的表 | P11 |
| `agent.work.card` | (外接令牌, 群) → `{ card?, progress? }` | core: 没有; hxoa 切面给这把令牌在本群最新一张未完成的进度卡 (`CardStore.openIn`), 没有卡时给它此刻的 hxoa 进度 `AgentProgress` (`liveProgress`: 关联的连接令牌里心跳新鲜且在干活的最新一条, 第几步, 轮询记下的同一步标题, 检查点, 分支, 分支名或检查点里的 `#N`, 有这个 issue 开着的卡时借标题, 链接, PR; 只读内存与本库, 不发请求不落库, #807); `GET /chats/{channel}/ctx` 给本群在读且已接入的每个 bot 跑一次, 结果是 `CtxChatBot.card` 或 `CtxChatBot.progress`; Web 打开着的群在页面重画时超过 60 秒在后台重读 | #779 #807 |
| `agent.reply.notify` | (hxoa Agent 动态) → 提醒 | 现有 `hxoa/watch.ts` 文案, 卡点进 "需要你看" | P11 |
| `ui.pview.cards` `ui.pview.rail` `ui.pview.chips` `ui.pview.attention` | 节点 → 画法 | 两端通用渲染器 (`withPoint` / `Point`) | P2 |
| `ui.pview.row.actions` (列表型) | 行 → 常显动作 | 连接提示 / 合并 / 删除, 删除带确认 | P2 |
| `ui.group.workspace` `ui.group.workspace.agent.actions` (列表型) | 群 → "工作区映射" 段; Agent 行 → 吊销 / 重置会话; 多个绑定时每个工作区一组 (组头 名字 · 接入 + 各自在线, Agent 按所在的接入与工作区归组, 协议 `bindGroups`, #700) | 第 10 节 | P5 P6 P12 #700 |
| `ui.group.agent.actions` (列表型) | 群资料 → 外接 Agent 行 → 管理弹层 (接的账号与 "回复归档到群" 开关) | 只有颁发人能打开; 开关默认开, 关掉后网关回复不再转进群 | #641 |
| `ui.project.mapping` | 项目 / 域设置 → 映射行与弹层 | 弹层是绑定列表 (每行 工作区名 · 接入名, 次行用途, 行尾移除) + 添加工作区 (接入, 工作区, 可选用途, 加入), 保存整张; 行上一个写名字, 多个写个数, 显示继承来源 (#700) | P5 P6 #700 |
| `ui.project.domain.actions` (列表型) | 域行 → ⋯ 菜单项 | 重命名, 更换头像 \| 工作区映射 \| 删除 | P5 |
| `ui.connect.workspace` | 接入窗口 → "同时接入工作区" 行 | 默认开 | P8 |
| `ui.connect.live` | 接入窗口 → 自动接入后 | 窗口加大, 上面接入进度, 下面就地嵌云 Agent 插件的对话组件 (历史, 实时消息, 输入框发消息; Web `cloudagent/Conversation.tsx`, 安卓 `cloudagent/CloudAgentChat.kt`), 不再跳去云 Agent 页 | #647 #653 |
| `ui.chat.composer.mention` | 群输入框 → @ 实体 | 候选分 全体 / Agent (收 @ 的, 云与本地都在这段, 备注写种类与接入人) / 群成员; 选中候选或手打对上候选名的 "@名字" (含空格) 整段垫一层高亮, 光标不落进中间, 退格整段删; 发送带成员 id (`mentions`), 不靠文本匹配 | #661 |
| `ui.chat.mention.status` | 自己发的 @ 消息 → 下面一行投递状态 | 每个 @ 到的外接 Agent 一颗 "@名字 · 已送达 / 等它来取 / 送达失败: 原因" (数据经 `agent.mention.status`), 打开时取一次, 之后跟服务端推的 `mention_status` 帧 (#1169, 状态变了才推, 只推给发消息的人), 不再定时问; 点开 `ui.chat.agent.chat` | #661 |
| `ui.chat.message.fold-into-card` | 群消息流 → 框 | 主流严格按 seq, 消息不离开自己的时间位置 (#904): 我 @ 桥接云 Agent 的那条留原位, 补充插进了回合卡的只在卡里画 (#29821, `turnMoved`), 它这一回合的回复 (引用回合里某条的, 与之后不引用别的消息的后续, 隔 30 分钟不并) 收成一个框, 画在它首条回复的位置, 根下 "已回复 N 条" 点了跳到框; 非桥接 Agent (CLI 直发) 不进框 (#1056 #1059); 人与非桥接单条照常。core: 协议 `chatConvs` (`msg-conv.ts`, 安卓 `MsgConv.chatConvs`, 样例 `protocol/fixtures/msg-card/order.json`); 引用即补充 `chainAgent` 给输入框带上那个 Agent 的 @ (`ui.chat.composer.mention`) | #861 #904 #1056 #1059 |
| `ui.message.card.fold` | 内联对话 / 分段卡片 → 开合 | 每段带回复者头像与名字 (· 时间), 默认只露最新一段, 上方 "展开前面 N 条", 展开后 "收起", 不落库; core: 协议 `convFold`; 卡片 `data.card.segs` (我那段 + Agent 每条回复一段, 旧卡片没有 segs 照 parts 画) | #861 |
| `ui.chat.agent.chat` | 临时窗口: 与一个外接 Agent 的直接对话 | 从投递状态或右栏 Agent 成员打开, 右上 X 关; 头下一行种类, 接入人与网关账号; 接了网关账号且是我接入的就地嵌云 Agent 插件的对话组件 (同 `ui.connect.live`), 另给 "打开完整对话"; 没有单独对话的一句说明 (协议 `agentChatNote`: 不收群 @ 的说去对话里说, 送达失败时不叫人再去群里 @) | #661 |
| `ui.chat.rail.agents` | 群右栏成员段 → Agent 成员 | 最前面列本群全部 Agent (定时巡群 + 外接令牌), 与 @ 候选同一批 (协议 `ctxBotMentionable` / `ctxBotTag`): 头像, 显示名, 工作中 (桥接 Agent 由 `agent.mention.work` 算, #681) / 在线 · 待命 / 离线带原因 (协议 `ctxOnlineOf`, 桥接 Agent 按 `agent.gateway.online` 的网关连通, #861), 种类与接入人; 不收 @ 的另标 "只读" (不进候选), 我接入但没接入成功的标 "未接入"; 点一行开 `ui.chat.agent.chat` | #661 |
| `ui.chat.agents.list` | 群右栏 Agent 段与群信息页 → 群里的 Agent 子页 (同一个件 `AgentList`) | (本群定时巡群共享名单, 外接 Agent, 群主才有的管理名单 `meta.agents`, 外接读取开关, 已展开页数) → (这次画的行, 还有没有下一页); core: Web `ui/chat/agent-list-model.ts` 的 `agentEntries` (定时巡群在前, 外接按已接入在前, 外接读取关了不列外接) + `agentPage` (服务端一次给全量, 每页 `AGENT_PAGE` 个增量展开); 段内固定最大高度的虚拟列表 (HX-UI `VirtualList`, 右栏 360 / 子页 640), 滚到底展开下一页, 末尾骨架行是加载中, 分过页的到底写 "已显示全部 N 个"; 行与菜单两处同一份 (`ui.chat.rail.agents` / `ui.chat.rail.agent.menu`: 点一行和它对话, 右键与 ⋯: 和它对话, 管理, 复制名字, 改名与头像, 移出群); 右栏不再有 "全部" | 本次 |
| `ui.chat.rail.agent.quota` | 右栏 / 成员页的云 Agent 行 → 额度段 | 只对我接入且接了网关账号的: 与插件同一来源 (按账号取, 共用缓存与并发; 右栏开着算在看, 每 10 分钟刷, 回合落定后至少 3 秒且离上次读数满 10 分钟再取, 协议 `cloudQuotaDue` / `cloudQuotaSettleDelay` / `cloudQuotaStopped`, #861 #1495), 协议 `cloudQuotaLines` (安卓 `proto/QuotaLines.kt`): 每项一段 "今日 剩 72%" + 刷新时刻 (Web 放悬停, 安卓接在后面), 读中一段 "读额度", 取不到不画, 云端回错一段 "额度出错" | #688 |
| `ui.chat.agent.work` | 输入框上方工作中胶囊的弹层每行, 右栏 Agent 行的次行 → 它在做的活 | (bot 与服务端的 `card`, 已加载消息里的进度卡与发送者, 此刻动态) → 一行的显示模型 `AgentWork` 或 null; core: 协议 `agentWorkOf` (按 issue 合并, at 新的赢, 已完成不显示, 取最新一张; 没有卡时画服务端的 `progress`, 标 `fresh`, 没有 issue 时标题是当前那步或检查点, 右栏行尾照写工作中, #807); 胶囊弹层画 `#N 标题` (点了开 issue), 状态词, `第 n/m 步` 细进度条, 最近检查点或动态, PR; 右栏次行换成 `#N · 第 n/m 步 · 状态` 加细进度条; 在做与需要你看的卡没在线动态也进胶囊; Web 先落, 安卓跟进 | #779 |
| `ui.chat.avatar.long` | 群消息头像 → 长按 | 直接往输入框插 "@名字 " 并把光标放在后面 (Web 按住 500ms, 触屏与鼠标都认, 吞掉松手的点击; 安卓长按震一下); 两端常量 `POINT_AVATAR_LONG` | #689 |
| `ui.chat.message.swipe` | 群消息行 → 左滑 | 整行跟手, 右侧露出回复键, 过 64 (px / dp) 松手即引用这条 (引用即 @, 光标在 "@名字 " 后面), 没过弹回, 上限 96 且过阈值后阻尼; Web 认触屏, 触控笔与触控板双指左滑, 鼠标拖动留给选字; 两端常量 `POINT_MESSAGE_SWIPE` `SWIPE_QUOTE_AT` `SWIPE_QUOTE_MAX` | #689 |
| `ui.chat.mention.candidates` | 群输入框 → @ 候选卡 | (本群成员, 本群外接 Agent `CtxChatBot[]`, 定时巡群, 本人, 输入的词) → 分段候选 (全体 / Agent / 群成员); core: 只列本群, Agent 只取收 @ 的 (协议 `ctxBotMentionable`, 只读与未接入不进), 按 id 去重, 每段最多 6 个 (Web `Mentions.tsx` `useCandidates` + `mention-groups.ts`, 安卓 `CtxModel.botTargets` + `MentionGroups`); 两端常量 `POINT_MENTION_CANDIDATES` | #661 |
| `ui.chat.message.mention` | 消息气泡 → @ 高亮 | (正文, 消息 `mentions` 对应的名字) → 高亮段; core: 按 mentions 的名字整段高亮 (含空格), 其余 @ 按空白切, 代码与链接里的不算 (Web `MessageText.tsx` `mentionRe`, 安卓 kit `parseInline`); 两端常量 `POINT_MESSAGE_MENTION` | #661 |
| `ui.chat.info.files` | 群信息 → 群文件子页的列表 | (本群已加载 / 本机的消息) → 列哪些附件; core: 协议 `inGroupAlbum` 为假的 (非图片), 新到旧, 同一文件只留最新; 行点开文件, 行尾 "在聊天中查看"; 两端常量 `POINT_INFO_FILES` (Web `info/files.tsx` `FilesPage`, 安卓 `GroupSearchPage` 群文件段) | #691 |
| `ui.chat.info.album.entry` | 群信息 → 群相册入口行 | (张数) → 一行 "群相册 N ›"; core: Web 在 "聊天记录" 一组 "群文件" 下一行, 安卓紧贴 查找 / 群文件 快捷格下面一行 (精选入口 #533 已去掉), 都不另起卡片, 不画图标; 两端常量 `POINT_INFO_ALBUM_ENTRY` (Web `InfoPage.tsx`, 安卓 `AlbumEntryRow`) | #691 |
| `ui.chat.info.album` | 群相册子页 → 网格与大图 | (本群图片消息) → 四列网格; core: `inGroupAlbum` 为真, 新到旧去重, 没下载的画灰底占位格; 点开大图左右翻, 底部 "在聊天中查看" 关大图并跳到那一条 (Web 另有 "保存"); 两端常量 `POINT_INFO_ALBUM` (Web `AlbumPage`, 安卓 `AlbumGrid`) | #691 |
| `ui.connect.progress` | 接入窗口 → 接入进度时间线 | 五步 (令牌已颁发, 接入说明已经网关送达, Agent 已回复 / 在处理, Agent 已打开接入链接, 已登录并在听), 每步 完成 / 进行中 / 失败 / 等待 + 时间 + 判断依据, 头上写正在等哪一步与已等多久; 送达失败给原话与换 IP; 表在协议 `connectProgress` | #653 |
| `ui.connect.quota` | 接入窗口 → 账号行与实时视图的额度 | 与云 Agent 插件同一来源 (按账号 `caAccountQuota`, 共用缓存与并发) 同一算法 (协议 `cloudQuotaChip`): 读中 / 取不到 / 出错 / 无额度数据 / 剩 N% | #653 |
| `ui.connect.target-group` | 接入窗口 → 接哪个账号 | 按云 Agent 插件分组分段 | #647 |
| `ui.connect.templates` | 接入窗口 → 任务框上方的模板标签 (在读 / 没读到 + 重试) | "自己写" + 下发的模板, 选中填任务 (存下自己写的), 任务框下面的示例产物用信息流卡 (`ui.feed.card`) 只读画出; Web `connect/ConnectTemplates.tsx`, 安卓 `groupinfo/ConnectTemplatesView.kt` | #705 |
| `ui.connect.target-menu` (列表型) | 接入窗口 → 接哪个账号 → 账号行右键 | 云 Agent 账号的编辑项 `ui.cloudagent.account-edit`: 重命名账号 (行上就地改), 移动到分组 (当前组打勾), 新建分组 (取名后把这个账号移进去); 写进网关的分组与账号名 (`caPatchAccount` / `caAddGroupWith`), 写完重读候选; 没绑账号的候选没有菜单; Web `connect/ConnectTargets.tsx`, 安卓待跟进 | #741 |
| `ui.cloudagent.account-edit` (列表型) | 云 Agent 账号菜单的编辑项 | 重命名账号 / 移动到分组 / 新建分组; 云 Agent 页账号菜单与 `ui.connect.target-menu` 同一份 (Web `cloudagent/AccountMenu.tsx` `accountEditItems`) | #741 |
| `ui.connect.desk` | 接入窗口 → 选了产品后的外框 | 小窗 (`lg`) 换成临时编辑台 (`KitOverlay size="desk"`), 只用 transform 放大; 任务, 模板, 名称与高级设置在左, 怎么交给它与接哪个账号在右并钉住; 没有账号栏时只有一列 | #741 |
| `ui.connect.target-open` | 接入窗口 → 选中账号详情按钮 | 直达云 Agent 里这个账号 | #647 |
| `ui.connect.rotate-retry` | 接入时网关没送到 (多半出口 IP 被拦) | 错误下给 "换一个可用 IP 再接入": 换该账号出口 IP, 换成就重新接入 | Web `AgentConnect.tsx`, 安卓 `groupinfo/AgentConnect.kt` (#651) |
| `ui.connect.target` | 接入窗口 → "接哪个账号" 行 | 一列账号行 (头像带忙闲点, 名称, 邮箱 · 忙闲, 额度标签), 分组标题一行小字, 选中行高亮打勾, 标题行右侧直达云 Agent; 账号多时列表内搜索并滚动; 只有一个候选或同名时默认选中; 有网关必选 | #640 #653 |
| `ui.dispatch.mode` (列表型) | 派活 → 选项 | 继续当前会话 (默认) / 新任务, 重置会话 | P11 P12 |
| `ui.chat.card.progress` | 进度卡消息 → 画法 | 第 8 节 | P11 |
| `ui.chat.agents.group` | 列 Agent 的每个列表 (Web 群信息右栏成员页签 Agent 段, 群里的 Agent 子页; 安卓群资料 群里的 Agent, 成员与 Agent) → 分组 | (Agent 行, 每行的分组 `CtxAgentGroup` 或没有, 列表外另画的未分组个数) → (组: 组头, 组内行, 组头没写的段 more; 不分组时的行); core: 协议 `agentGroups` / `agentGroupHead` (`agent-handoff.ts`, 安卓 `AgentGroups.of`): 按分组成块, 有分组时没分组的 (含定时巡群) 统一收进最后一组 "未分组 (N)", 组数与行数对得上; 没有分组或只有一组且没有未分组的不加组头; 组头只写区分得开的最短前缀 (先项目, 撞了再加用途, 账号), 缺的段 (空或 "未注明") 省略, 次级色小一号, 点了折叠; 行仍是 `ui.chat.rail.agents`, 组头没写的段接在行的次行 (`ui.chat.agents.line`); Web 右栏 Agent 段标题右边 "全部 ›" 进群里的 Agent 子页 (同 "群成员 · 全部 ›", 两处同一个件) | #877 |
| `ui.chat.agents.line` | 列 Agent 的行 → 次行 | (接入人, 种类, 触发方式, 组头没写的分组段) → 一行字; core: 协议 `agentLine` (`agent-line.ts`, 安卓 `AgentLine.of`): "接入人 接入 · 类型 · 触发方式" (类型 本地 Agent / 云 Agent; 触发方式 外接令牌 `botTrigger` 桥接 / @ 触发 / 只读, 定时巡群 `pollTrigger` 定时巡群 · 即时收 @ / 定时收 @), 再接分组段与离线原因; 状态只在行尾一个胶囊, 额度在下面一行 (`AGENT_QUOTA_LINES`), 两端同 | #877 |
| `ui.chat.thread.multi` | 群消息流 → 一条消息 @ 了几个 Agent 时根下的回复 | (这个框锚 `chatConvs` 给的各串, 开合) → (块头, 能不能开合, 每个回复人一段露出的条); core: 协议 `threadBlock` (`thread-multi.ts`, 安卓 `ThreadMulti.block`, 样例 `protocol/fixtures/msg-card/thread-multi.json`): 两端都画成一块 (安卓一条竖线; 网页不画竖线, 头像与普通消息对齐, 上下留白成组), 块内按回复人分小段 (每条带名字头像, 段间留空不断线), 收起时每个 Agent 只露最新一条, 块头 "2 个 Agent 回复 · 展开前面 1 条" / "2 个 Agent 回复 · 收起", 各只一条时块头只写 "2 个 Agent 回复" 不能点; 只 @ 一个时同 `ui.message.card.fold` | #877 |
| `agent.register.notice` | (父令牌 `parent`, 子令牌 `child`, 分组 `group`, 目标群 `room`) → `{ text?, skip? }` | 自助接入 (`POST /ctx/register`) 接进单个群后在该群以子 Agent 身份说一句, 不响铃, 群成员都看得到, 议题范围的说在它的议题里; core: 协议 `registerNoticeText` ("<名字> 经 <父令牌名> 自助接入了本群, 归入 <项目 · 用途 · 账号>"); 插件改 `text` 换文案, `skip` 静默; 切面出错不挡接入; 接进多群的范围令牌不说 (没有单个目标群) | #877 #892 |
| `ui.ctx.grant.perms` | 令牌页令牌卡的权限行; 接入窗口高级设置的权限勾选项 | (令牌的 `perms` / 种类可给的权限) → 每项的说法与默认勾选; core: 照协议 `CTX_PERM_LABEL` (安卓 `AgentConnect.PERM_LABEL`, 令牌页 Web `PERM_LABEL` / 安卓 `permLabel`), `register` 写用户语言 "可自助接入群" (`REGISTER_PERM_LABEL`), 默认不勾 (`CTX_PERMS_OPT_IN`); 两端常量 `POINT_CTX_GRANT_PERMS` | #877 #892 |
| `agent.grant.reconfigure` | (令牌 `grant`, 操作人 `by`, 新范围 `scope?`, 新权限 `perms?`) → `{ allow, reason? }` | 颁发人在群资料 → 管理里在线改已接入令牌的范围 (`PATCH /ctx/grants/{id}` 的 `scope`) 或权限; 令牌不换, 网关对话与工作区直授都留着; 入口只认颁发人本人的登录会话 (外接令牌走 `/ctx/*`, key 没有 member 身份, 都到不了); core: by 是颁发人, 新范围他看得到 (`issuerSeesScope`), 议题范围的议题在那个群; 权限之后照旧过 `agent.grant.scope` 收窄; 插件可再收紧 (如不许放到本工作区) | #1212 |
| `agent.workspace.provision` | (令牌 `grant`, 令牌明文 `token`, 请求 `CtxProvisionReq`, AIOA 地址 `base`) → `CtxProvisioned` (逐项核验 `steps`) | Agent 带 `provision` 权限时 `POST /ctx/workspaces` (`hxaioa workspaces new|check`) 开通工作区; 每个切面先 next 再补自己的项: hxoa (`server/src/hxoa/provision.ts`) 以颁发人的管理令牌在 near 那个工作区的同级建目录 (名字只许安全字符; 读那台的真状态最多等 45 秒, 不看列表 6 秒超时的在线标记, 连不上才 409 并带原话; 同名重跑接着配: 开通自己上次建的目录或工作区 (按接入记一笔), 上次开到一半留下的非 git 目录, 都认领再建库; 别人的 git 仓库, 登记在那个路径上的别的工作区, 没记过的同名工作区不收编; 同一主人同名的开通排队跑, 客户端重发不会并发建出半截), 登记成工作区 (workers, 允许执行), 直授给这把令牌 (有仓库时逻辑键按 GitHub 远端记), 点名项目且在令牌范围里, 颁发人能管时并进项目映射并重算继承仓库, 最后读一遍列表核对登录; gh (`server/src/gh/provision.ts`) 给了仓库时放行进 `rules.repos` (令牌看不到的, 多半是 GitHub 上还没建, 只有 owner 是授权账号本人时按名字预先放行, 建好后代办直接可用; 别人名下的不放, 免得别人以后建同名仓库被 AIOA 用主人令牌操作, #1327; 主人 deny 过的不放; 开通放的记一笔); core: 空, 缺的项由 `server/src/ctx/workspaces.ts` 补成未配或跳过; `check` 只核验不写; `drop` 清掉开通留下的 (#1327): hxoa 收开通建的 (记过账的) 那个同名工作区上的连接令牌, 指向它的直授与映射绑定, hxoad 登记与开通建的目录, gh 收开通记账的放行 (记账之前预先放行, GitHub 上至今看不到的也收), 别人的不动, 重跑幂等 | #1212 #1327 |
| `agent.workspace.grant` | (调度方令牌 `grant`, 令牌明文 `token`, 请求 `CtxWsGrantReq`) → `CtxWsGranted` | Agent 带 `provision` 权限时 `POST /ctx/workspaces/grant` (`hxaioa workspaces grant|ungrant`) 给已接入的人补授 / 收回工作区, 不等颁发人点浮窗; hxoa (`server/src/hxoa/grant-ws.ts`): 目标是同一颁发人颁发, 没过期, 能接工作区的另一把令牌 (不能是自己, 按 id 或唯一名字), add 每项必须在调度方自己的清单里 (不扩权) 且那一项在调度方清单里的来源 (机器主人) 就是颁发人 (别人的机器只有主人能授, 403); 归属与快照都取清单本身的来源与选中那台, 不另读颁发人机器 (#1767: 另读读不到 /state 或键对不上会误报 403), 与已有直授取并集减 drop, 写直授表, 开工作区标记, 当场收回 drop 的连接令牌, 重跑幂等; core: 409 (没启用 hxoa) | #1726 #1767 |
| `agent.grant.handover` | (旧令牌 `from`, 新令牌 `to?`) → `{ carried }` (搬过去的远端键) | 换令牌时: 自动换人 (#1853) 接手的新令牌颁发后, 取消重开 (#1821) 新令牌接成后; 旧令牌这时以吊销原因 `handover` 收回 (hxoa 的 `agent.grant.revoke` 切面照收连接令牌与会话, 先不删直授行); hxoa (`server/src/hxoa/grant-link.ts`): 同一颁发人时把旧令牌的直授行并进新令牌 (同远端键或同接入同工作区不重复, 勾选人照旧), 有搬到的开新令牌的工作区标记, 再删旧行, 新令牌下次查清单按直授当场签发自己的连接令牌; 没有 `to` (没接成) 或颁发人不同只删旧行; core: 不搬 (`server/src/ctx/workspaces.ts` `handoverGrant`) | #1899 |

## 13. 不做

- 不让 Hark 或宿主规则不允许的云 Agent 常驻群领单, 不为其加专用接法。
- 不建第三套令牌; AIOA 不代理文件读写 (CF 额度与延迟扛不住, hxoad 直连已可用)。
- 不做自动调度 (谁闲派给谁), 派活由主人决定。
- 不动本机驱动 Agent 的 Agent GUI (#126)。
- 工作区 (`w:`) 层不挂映射 (第 2 节)。

## 14. 待主人定

- 暂无。已定: 重置会话时网关那边的旧对话全部保留, 不删 (主人 2026-12-12 01:48: "你全部保留就行了。网关上面的旧会话你也不需要去删除, 毕竟我后续可能会切回来看, 或者作为 debug。反正我们永远只操作最新的就行"), 写进第 7 节。
