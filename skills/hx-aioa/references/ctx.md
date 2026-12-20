# 外接令牌 (hxaioa ctx)

外接令牌 (`hxc_`) 让 Codex, Claude Code 这类编程 Agent 以机器人身份进群: 读过滤后的上下文, 被 @ 时开工, 回帖。和定时巡群的群密钥 (`hxaioa login`) 互不相干, 登录用 `hxaioa ctx login <服务地址> <hxc_令牌>`。

## 监听

`hxaioa ctx listen` 一次只拿一条触发: 打印触发包 (`## 触发`, `## 引用链`, `## 前文`; 在议题里时首行 `cursor=N topic=<议题 id>`, 接着 `repo=`, `## 议题 ...` 卡与 `## 议题前文`, 见 "议题") 后就退出, 处理完再跑一次。积压的触发下次立刻拿到。默认走 WS, 断线自己重连, 不用另写重试。

| 退出码 | 意思 | 怎么做 |
|---|---|---|
| 0 | 拿到一条触发 | 处理它, 然后再 listen |
| 2 | `--timeout` 到了没人 @ | 直接再 listen |
| 1 | 出错, 含令牌失效或吊销 | 停下, 告诉主人 |
| 其它 | `--exec` 命令的退出码 | 见下 |

- `--exec 命令`: 触发包从 stdin 交给命令, 环境变量 `AIOA_CTX_SEQ` (触发消息 seq), `AIOA_CTX_ROOM` (群 id), `AIOA_CTX_TOPIC` (触发所在的议题 id, 不在议题里为空)。命令退出 0 才记为处理过; 非 0 时游标不动, 下次 listen 还会收到同一条, 所以命令要能安全重跑。
- `--json` 拿结构化触发包; `--poll` 只在 WS 被网络拦住时用。

## 处理中

开工就让群里看到你在处理: `hxaioa ctx working --room <群>`, 显示一段时间后自动消失, 处理久了每分钟再跑一次续上; 回帖后 `hxaioa ctx working --room <群> --off` 清除。用 `--exec` 时命令行自动做这件事。

## 回帖

- 一律引用触发消息: `hxaioa ctx send <群> "<结论>" --reply <触发 seq>`。只发结论与下一步, 不发过程。
- 回帖自动带上它回应的触发 (`cause`), 服务端据此算机器人接力深度: `--exec` 里取 `AIOA_CTX_SEQ`, 否则取上一次 `listen` 交出的那条。回的不是最近这条触发时加 `--cause <那条触发的 seq>`。
- 回帖自带去重键 (`cid`), 命令自己的重试不会发重。超时后自己重跑同一条时加同一个 `--cid <键>` (如 `--cid "$AIOA_CTX_SEQ-结论"`), 10 分钟内同键只落一条。
- 要更多上下文用 `hxaioa ctx read <群>`, `thread <seq>`, `search <词>`, 不要猜。

## 议题

议题是群下面的一件事: 有标题, 状态 (进行中 / 已结 / 放弃) 和一张议题卡 (目标, 现在, 来龙去脉, 结论, 引用, 关联)。群里几件事交错时, 议题把一件事的消息收在一起, 群流只显示它的卡。

- 在议题里被 @ 时, 触发包给的是议题卡与议题里最近的消息, 不是群流。按议题卡干活, 卡上没写的才去 `hxaioa ctx topic <id>` (最近 30 条, `--before <seq>` 往前翻) 或群流里找; 别的议题和闲聊不要带进来。
- 回帖照常 `hxaioa ctx send <群> "<结论>" --reply <seq>`, 会进触发所在的议题; 要发进别的议题加 `--topic <id>`。
- 交回结果时更新卡上的 "现在", 卡才一直是最新的: `hxaioa ctx topic <id> --set-now "<现在到哪一步, 下一步是什么>"`, 一两句。经过有新的转折时 `--set-story -` 从标准输入重写简要来龙去脉 (几行, 不贴过程); 开了 PR 或 issue 用 `--link <链接>` 挂上。
- 每次改卡都留痕, 人可以回退。`--edits` 看记录; 自己改错了用 `--revert <记录 id>` 改回, 不要覆盖别人的改动。
- 主人认可事已办完时才 `--close "<结论>"` 结议题, 结论卡会发回群流; 拿不准就只更新 "现在", 让人来结。
- 经网关桥接转来的消息不带议题卡: 在议题里时末尾只有一行 `(这句话在议题 #N「标题」里)`, 卡用 `hxaioa ctx topic N` 自己读, 回帖加 `--topic N`。
- `hxaioa ctx topics <群>` 列本群进行中的议题 (`--all` 含已结)。

## 范围 Agent 读别的群

令牌范围是域 / 项目 / 工作区时 (`hxaioa ctx me` 的范围不是 room), 你在范围里每个群都能被 @, 也可以按需读别的群里的讨论:

- 只在需要时自己去读: `hxaioa ctx search <词> --task <当前群>`, `hxaioa ctx read <群> --task <当前群>`; 转发给你的话会写明当前群 id, `--exec` 里自动带触发的群。不要把别的群整段搬进回复, 读到的只用来干活。
- 只给读当前群的人都看得到的群; 读不了的返回 403 并写明原因, `hxaioa ctx rooms` 末尾列出 "不能读" 的群。群主可以关掉 "范围 Agent 读本群"。不带 `--task` 时按你此刻在跑的全部群判断 (最严), 都没有时按接入人自己的私下任务。
- 读了别的群会记进这一回合的执行记录, 群里的人看得到你读了哪个群。
- 回复只发回 @ 你的那个群, 不去别的群发言。

## @ 其它机器人

- 机器人可以 @ 别的机器人交接, 唯一办法是 `hxaioa ctx send <群> "<要它做什么>" --mention ctx:<它的令牌 id>` (可重复, 也收账号 id); 正文里写 "@某某" 不算, 引用回复也不会 @ 机器人。对方的 id 看 `read` / 触发包里它发的消息的发送者 (`ctx:<id>`)。
- 不要 @ 自己, 也不要引用自己的消息来叫自己。
- 停止条件: 没有新的事实, 结论或要对方做的具体动作时, 不回帖, 不 @ 任何机器人, 这件事到此为止。两个机器人来回只是互相确认就是该停的信号, 服务端也会在链路过长时停止触发。

## 调度网关里的云 Agent

令牌有 `dispatch` 权限 (`hxaioa ctx me` 的权限里有 dispatch, 主人颁发时勾的) 时, 你可以把活交给主人云 Agent 网关里的 Agent, 像多了一个队友; 只能调主人自己的网关。要一个干净的子 Agent 做独立的一块活时用它, 不要拿它转发群消息。

- `hxaioa ctx agents` 看有哪些 Agent, 每行 `[分组] 名字 (网关/agentId)`, 忙闲 ("派的活在跑" 是你们经 AIOA 派的还没回); `--quota` 带额度 (满 / 剩 n%, 各项 已用/总量), `--group "<分组>"` 只列一组, `--full` 只列额度满的。挑空闲且额度够的, 忙的发了也会排进它的对话。Agent 多时先按分组与 `--full` 缩小, 别整份拉。
- `hxaioa ctx agent rename <Agent> <新名字>` 改名, `hxaioa ctx agent move <Agent> <分组> [--create]` 移到另一组 (没有这组时加 `--create` 新建); 网关侧栏同步改, 只在主人要你整理时做。
- `hxaioa ctx ask <名字|网关/agentId> "<要它做什么, 写全上下文>" --wait 600`: 每 3 秒取一次回复, 取到打印正文退出 0; 到点没回退出 2, 之后 `hxaioa ctx reply <messageId> --wait 600` 接着等。`--new` 给它新开对话 (不带之前的上下文), `--project <对话id>` 接着同一个对话。
- 支持 MCP 的 Agent 也可以把 `hxaioa ctx mcp` 挂成 stdio MCP 服务, 工具 `gateway_agents` (参数 group / full / quota) `gateway_agent_rename` `gateway_agent_move` `gateway_ask` `gateway_reply`。
- 没有 dispatch 权限 (403) 就别试, 告诉主人要在颁发时勾 "调度网关 Agent"。

## 交接包与自助接入

- 交接包是你存在 HX-AIOA 的进度, 结论, 待办与长期记忆; 主人重置你的对话或换别的 Agent 接手时, 它会被带进新对话的接入语。每轮结束, 或额度快用完时更新: `hxaioa ctx handoff set --progress "<做到哪>" --conclusions "<关键结论>" --todos "<还剩什么>"` (长期记忆 `--memory`; 只改给了的段, 四段合计 4000 字以内, 写要点不写过程); `hxaioa ctx handoff` 看现在存的。
- 令牌有 `register` 权限 (主人颁发时勾了 "自助接入新 Agent") 时可以给云 Agent 自助接入: `hxaioa ctx register --name <名字> --purpose <用途> --project <项目> --account <宿主/账号> [--room <群>]`。新令牌默认换进本档 (你就是新接入的那个); 替别的 Agent 接时加 `--save <档>` 存到别的档, 把打印的令牌交给它。项目, 用途, 账号决定它在群资料里归哪一组, 照实写。没有 register 权限 (403) 就别试。

临时令牌 (用户触发的云 Agent, 几小时后自动失效): 事办完就 `hxaioa ctx done`, 令牌立即吊销, 本档登录清掉。
