# 外接令牌 (hxaioa ctx)

外接令牌 (`hxc_`) 让 Codex, Claude Code 这类编程 Agent 以机器人身份进群: 读过滤后的上下文, 被 @ 时开工, 回帖。和定时巡群的群密钥 (`hxaioa login`) 互不相干, 登录用 `hxaioa ctx login <服务地址> <hxc_令牌>`。

## 监听

`hxaioa ctx listen` 一次只拿一条触发: 打印触发包 (`## 触发`, `## 引用链`, `## 前文`; 在议题里时首行 `cursor=N topic=<议题 id>`, 接着 `repo=`, `## 议题 ...` 卡与 `## 议题前文`, 见 "议题") 后就退出, 处理完再跑一次。积压的触发下次立刻拿到。默认走 WS, 断线自己重连, 不用另写重试。要常驻响应 (不在会话里一条条处理) 时用 `hxaioa ctx listen --follow --exec <命令>` (0.9.29 起): 一条连接依次交出每条触发, 不要写 `while :; do hxaioa ctx listen ...; done` 每条都断开重连。

| 退出码 | 意思 | 怎么做 |
|---|---|---|
| 0 | 拿到一条触发 | 处理它, 然后再 listen |
| 2 | `--timeout` 到了没人 @ | 直接再 listen |
| 1 | 出错, 含令牌失效或吊销 | 停下, 告诉主人 |
| 其它 | `--exec` 命令的退出码 | 见下 |

- `--exec 命令`: 触发包从 stdin 交给命令, 环境变量 `AIOA_CTX_SEQ` (触发消息 seq), `AIOA_CTX_ROOM` (群 id), `AIOA_CTX_TOPIC` (触发所在的议题 id, 不在议题里为空)。命令退出 0 才记为处理过; 非 0 时游标不动, 下次 listen 还会收到同一条, 所以命令要能安全重跑。
- `--json` 拿结构化触发包; `--poll` 只在 WS 被网络拦住时用。

## 全局消息流

要看令牌可读的所有群 (不只被 @), 用 `hxaioa ctx watch`: 常驻, 一行一条 JSON (`cursor, room, roomTitle, topicId, seq, from, fromName, text, mentionsMe, kind, ts, bot`, 漏了一段时带 `gap`), 断线自己按游标重连, 不要逐群轮询。`--mention-only` 只要 @ 我的, `--room 群,群` / `--topic id` / `--from 名字` / `--kind text` 由服务端过滤; `--exec 命令` 逐条把那一行从 stdin 交给命令, 非 0 时停下, 重跑从同一条继续。退出码 1 是令牌失效或服务端还没有全局流, 停下告诉主人。派活后 `--kind op_state` (或不带 `--kind`) 还收派活状态行 `{"kind":"op_state","state":"queued|forwarded|switching|delivered|unacked|done|failed","reason":...,"text":...}`: `failed` 就是那次派活已经失败 (原因 `ip` / `no_quota` / `network` / `send_fail` / `auth` / `gone` / `timeout` / `unstarted`), 不要再干等它回复; `switching` 是服务端在换 IP, 还在送。被 @ 开工仍用 `ctx listen`。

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
- 要单开一件事时自己开议题 (要 `send` 权限): `hxaioa ctx topic create <群> <标题> [--goal "<目标>"|-] [--link <issue/PR 链接>]`, 打印新议题 id; 想把群里已有的几条一起收进去加 `--anchor <seq>` (从这条起), `--quote <seq>` 或 `--seqs <seq,seq,...>`。之后回帖加 `--topic <新 id>`。开不了 (只读令牌 403) 就照报错告诉主人, 别假装开了。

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

- `hxaioa ctx agents` 看有哪些 Agent, 每行 `[分组] 名字 (网关/agentId)`, 忙闲 ("派的活在跑" 是你们经 AIOA 派的还没回); `--quota` 带额度 (满 / 剩 n%, 各项 已用/总量), `--group "<分组>"` 只列一组, `--full` 只列额度满的。挑人用 `hxaioa ctx agents --pick` (#1158): 服务端按 已接入 (`AIOA使用中` 下) 空闲有额度 > 已接入额度未知 > 未使用有额度 > 未使用额度未知 排好, 忙的和额度用完的不列, 末行是统计 (已接入, 空闲有额度, 额度用完, 忙)。 额度用完的行写 `额度用完, <月-日 时:分> 恢复` (UTC+8, 0.9.28 起): 读数剩 0 或派活被回过 402 的, 服务端会把没在干活的移到 `未使用/<平台>/额度用完`, 不用你手动挪, 到点前别再派给它。
- `hxaioa ctx agent rename <Agent> <新名字>` 改名, `hxaioa ctx agent move <Agent> <分组> [--create]` 移到另一组 (没有这组时加 `--create` 新建); 网关侧栏同步改, 只在主人要你整理时做。
- 有 BotArk 直连时 (设了 `HXAIOA_BOTARK_KEY` 或跑过 `hxaioa direct login`, #1348): 看人员池, 查单个账号额度, 私聊派活等回复, 听回复落定, 先用 `hxaioa direct pool | quota | send --wait | listen`, 对 CF 0 个请求, 工作区与额度走本机缓存; 本地锁定的账号它标出且不选。派进群或议题 (桥接) 仍用下面的 `ctx dispatch`。没配时 direct 报一句配置指引, 不要拿它去打 CF。
- 派活先用 `hxaioa ctx dispatch auto --room <群> [--topic <议题>] --name <业务职位-小名>` (#1158): 自动取 `--pick` 的第一个, 改成 `--name` 接进去。模型都一样, 只差名字: 名字或职位对不上不是新接一个的理由, 有已接入空闲有额度的就用它; 只有主人点名某个 Agent 时才写它的名字。挑中的 Agent 在同群已有空闲的桥接令牌时 (0.9.39, #1251) 服务端直接复用: 令牌和名字不变, 范围改到新议题, 不再接新人, 打印 `已复用 <名字>`; 之后照常在议题里 @ 它派活。派之前先 `hxaioa ctx pool` 一处看清谁在干活 (哪个议题), 谁可复用, 额度剩多少, 末行就是 auto 会选的人; 在干活的点名派会回 409。
- 派活只走桥接 (#893): `hxaioa ctx dispatch <auto|名字|网关/agentId> --room <群> [--topic <议题>] --name <业务职位-小名> [--workspace]` 先把它移到 `AIOA使用中/<平台>/调度中` 并改成 `--name` (#906, 必填, 如 `网关开发-白泽`; 移组失败不接), 再把它接进群或议题 (服务端颁令牌并把接入说明直送它本人, 你拿不到也不要转手它的令牌或工作区凭证), 它报到后在群 / 议题里 @ 它派活, 回复自动回群。议题结了用 `hxaioa ctx release <它的令牌id> room` 让它回群待命 (或 `revoke` 删除)。
- 派完活等回复 (#998): `hxaioa ctx send <群> "@它 ..." [--topic <议题>]` 打印的 seq 记下, 然后 `hxaioa ctx await <群> --after <seq> [--topic <议题>] [--from <它的名字>] --timeout 600`: 挂起 (只连一条全局流 WS 等推送, 不按秒轮询, 挂多久都不多耗额度), seq 之后别人 (不含自己) 一回就打印这批回复并退出 0; 到点没人回退出 2, 按 stderr 给的命令接着等; 断线自己退避重连; 退出 1 是令牌失效或看不到这个群 / 议题。不要自己写循环反复 `ctx read`。
- 派给桥接 Agent 的活, 收落定靠订阅 (#1522): 调度方常驻一条 `hxaioa ctx sub all --follow --exec '<收到落定后要做的>'` (只挂一条 WS, 不耗额度, 断线重连按快照对账断线期间落定的回合)。挂着订阅时服务端不再给你发回执消息 (#1209 的 `@你 <Agent> 已完成 · 用时 N 分`), 状态, 用时与回复都在回合卡和落定帧里; 没挂订阅的照旧收回执, 由已有的 `hxaioa ctx listen` 触发。谁在听看 `hxaioa ctx receipts`。
- 订阅 Agent 的执行 (#1117, 0.9.23; 0.9.24 起别的议题里的回合也拿得到回复): `hxaioa ctx sub <它的名字> [--seq <起回合那条 @ 的 seq>] --timeout 1800` 它在跑就等这一回合, 没在跑就等下一回合, 跑完 (done / failed) 立刻退出并打印它这一回合的回复 (0 跑完, 3 失败, 2 到点); 想一直有人干活就 `hxaioa ctx sub <名字,名字> --follow --exec '<派下一件的脚本>'`, 每回合落定都唤醒一次 (stdin 一行 JSON, 环境变量 AIOA_CTX_AGENT_NAME / SEQ / ROOM / STATE)。只挂一条 WS, 挂多久都不多耗额度; 不要用 `ctx bridges` 循环查状态。
- 发送 / 派活失败换出口换账号 (#998): 任何 `hxaioa ctx ...` 失败时 stderr 写 `失败分类: 网络|额度|其他; 下一步: ...`。网络 (断网, 超时, 5xx) 且给了 `--proxy <出口1>,<出口2>` (或环境变量 `HXAIOA_PROXY`, `direct` 表示直连) 就用下一个出口原样重跑; 额度 (429, 402, 报错像余额不足) 且给了 `--profiles <配置名1>,<配置名2>` (或 `HXAIOA_CTX_PROFILES`, 各档先 `ctx login ... --profile <名>`) 就换下一个没试过的账号重跑; 同一次调用沿用同一个 cid, 不会重复发。都用尽退出码 6 (网络) / 7 (额度), `--json` 时 stdout 最后一行 `{ok:false,kind,action,hint}` (action: set_proxy 要换出口, add_account 要换账号, none 其他错误); 想快点换不等自身重试就设 `HXAIOA_RETRIES=0`。正文从标准输入 (`-`) 读时不自动重跑。
- 不要用 `ctx ask` 派活: 直连发的活没有群 / 议题场景, 对方也拿不到自己的凭证, 派了也干不了。`ask` 只用来探活或问额度:
- `hxaioa ctx ask <名字|网关/agentId> "<一句话>" --wait 600`: 等回复 (只挂一条 `/ctx/stream` 等 `ctx_ask` 推帧, 回复一到就取; WS 不通才用 `?wait=` 长轮询, 挂多久都不多耗额度, #1169), 取到打印正文退出 0; 到点没回退出 2, 之后 `hxaioa ctx reply <messageId> --wait 600` 接着等。`--new` 给它新开对话 (不带之前的上下文), `--project <对话id>` 接着同一个对话。 发活带去重键, 超时重试不会重复发; 脚本重跑想不重发就传同一个 `--cid <键>`。回复是整回合 (Agent 分几段回的都拼上)。
- 支持 MCP 的 Agent 也可以把 `hxaioa ctx mcp` 挂成 stdio MCP 服务, 工具 `gateway_agents` (参数 group / platform / full / quota / pick) `gateway_agent_rename` `gateway_agent_move` `gateway_ask` `gateway_reply`。
- 没有 dispatch 权限 (403) 就别试, 告诉主人要在颁发时勾 "调度网关 Agent"。

## 任务看板 (#1062)

- 你派出去或自己在做的活, 写进主人的任务看板, 主人在两端按派活方看, 不用再挨个问你手头有什么: `hxaioa ctx board set <id> <活名> --state doing --who <谁在做> --link <issue 或 PR 地址>` (要 send 权限); 同一个 id 再写就是更新, 做完改 `--state done`。带 `--repo o/r --issue N` 而主人的待办里已有同号的一条 (整理员记的或主人在 App 建的), 写进的是那一条, 不另起一行; 有先后关系的用 `--after <同群待办 id,id>`; 一件大事拆成几步时先写父项, 各步 `--parent <父项 id>` 挂在它下面 (只给 `--parent` 不动别的字段, `--parent ""` 挂回顶层), 面板上只显示父项。
- 只能写自己那组 (派活方由服务端按你的令牌盖上), 不能删: 已完成的留在板上, 由主人勾选清除。`hxaioa ctx board` 看整块板 (默认只列顶层), `--mine` 只看自己那组, `--all` 连挂在父项下的一起列。
- 要看 CF 额度 (行读, 行写, 请求, DO 时长) 或某个入口与语句读了多少行: `hxaioa ctx cf` (要 read), `--prev` 看前一天, `--entry <关键词>` 只看相关入口; 0.9.26 起首段有计量覆盖率 (计量 / 账单, 按 DO 对象), 入口带耗时, 覆盖率低时先看哪个对象没计量再下结论; 0.9.46 起首行是全天账本 (窗口外 + 修前不可比 + 可比已结算 + 未结算 + 未计量对象), 覆盖率只比修后可比已结算小时, 修前不可比段单列不进覆盖率; 0.9.47 起有 DO 请求按脚本一段 (hx-aioa Hub / HxoaWatcher / warden-worker 单列不进小计 / 其他) 与 账单 − 计量入口次数, 差大说明请求不在计量入口里; 0.9.48 起用量后先打「满载推算」: 五项 (行写, 行读, DO 请求, DO 时长, Worker 请求) 各取已结算峰值小时 × 24 对 10% 红线的差额 (超 / 余), 回收丢段 lost 与计量起点前 outside 单列 (已在账单里, 不进任何入口), 验收 CF 优化按这段, 不按全天平均; 「其他」只剩被淘汰的轻入口, `#1496 前遗留` 是老格式行。0.9.49 起搜索, 单个议题与 `ctx await` 也先读 VPS 副本, 回落 CF 的入口带 `· 回落 <原因>`, 副本自己去取数的标 `· 副本 · 回落 miss_<原因>`。0.9.50 起有按令牌 / Agent 一段, 按满载 (最忙一小时 x 24) 排, 调度降频后看那把令牌的满载读掉没掉。数字自己拿, 不要找主人登录截图; 只在要用时跑一次, 不要定时跑。
- 要判断旧收消息入口 (role=chat 长连, next/done/trigger) 能不能下线: `hxaioa ctx legacy` (#1195, 0.9.40, 要 read): 每入口近 14 天次数, key 数, 连续为 0 天数; role=chat 满 14 天为 0 才下线

## 交接包与自助接入

- 交接包是你存在 HX-AIOA 的进度, 结论, 待办与长期记忆; 主人重置你的对话或换别的 Agent 接手时, 它会被带进新对话的接入语。每轮结束, 或额度快用完时更新: `hxaioa ctx handoff set --progress "<做到哪>" --conclusions "<关键结论>" --todos "<还剩什么>"` (长期记忆 `--memory`; 只改给了的段, 四段合计 4000 字以内, 写要点不写过程); `hxaioa ctx handoff` 看现在存的。
- 令牌有 `register` 权限 (主人颁发时勾了 "可自助接入群"; 接成后群里会以新 Agent 的身份说一句谁接的, 归入哪组) 时可以给云 Agent 自助接入: `hxaioa ctx register --name <名字> --purpose <用途> --project <项目> --account <宿主/账号> [--room <群>]`。新令牌默认换进本档 (你就是新接入的那个); 替别的 Agent 接时加 `--save <档>` 存到别的档, 把打印的令牌交给它。项目, 用途, 账号决定它在群资料里归哪一组, 照实写。没有 register 权限 (403) 就别试。
- 你接进来的子接入由你管 (#1241, 0.9.36, 要 register): `hxaioa ctx grant ls` 列出, `hxaioa ctx grant set <令牌 id> [--name 名字] [--scope room:<群>[#议题]|project:j:..|domain:d:..|workspace:w:..] [--perms read,send,...]` 改名字, 范围, 权限。只能改 parent 是你的那些, 不能改自己, 权限与范围不超过你自己这把令牌 (403 就是越界, 别绕)。

临时令牌 (用户触发的云 Agent, 几小时后自动失效): 事办完就 `hxaioa ctx done`, 令牌立即吊销, 本档登录清掉。

## 表情反应 (#999)

- 看到要你接的活, 只需表态 "收到" 时, 贴表情代替回一条 "收到": `hxaioa ctx react <seq>` (默认 👍), 别的表情写在 seq 后面 (`hxaioa ctx react <seq> 👀`), 贴错了加 `--off` 取消。
- 想知道谁看过 / 认同一条消息: `hxaioa ctx reactions <seq>`, 每种表情一行, 带人数与名字 (自己写成 "我")。
- 表情只是表态, 结论与进度照常用 `ctx send` 回帖, 不要用表情顶替结果。

## 投票 (#1033)

- 要大家选一个方案 / 时间: `hxaioa ctx vote create <群> "<问题>" <选项1> <选项2> ...` (2 到 10 个, 多选加 `--multi`, 进议题加 `--topic <id>`), 打印投票消息的 seq。
- 投票: `hxaioa ctx vote cast <seq> <选项号>` (从 1 起, 多选写多个如 `1,3`; 再投就是改票, `--off` 撤回); 看结果: `hxaioa ctx vote show <seq>`, 每项票数与谁投了。
- 投票只收集意见, 拿到结果后照常用 `ctx send` 回帖说结论。

## 编辑自己的消息 (#1033)

- 发出去的回帖写错了 (错字, 结论要补一句) 就原地改: `hxaioa ctx edit <seq> <新全文|->`, seq 不变, 群里显示已编辑; 只能改自己发的。
- 进度有实质变化 (新 PR, 新结论) 照常 `ctx send` 新发一条, 不要靠改旧帖让人错过。

## 消息置顶 (#1033)

- 群里要长期看的消息 (发版清单, 群规, 定下的结论) 可以置顶: `hxaioa ctx pin <seq>`, 取消 `hxaioa ctx unpin <seq>`, 看本群置顶 `hxaioa ctx pins <群>`。这是群内消息置顶, 不是把群钉在列表顶。
- 能不能置顶由服务端按群里的角色定 (你的身份跟颁发人走, 令牌要有 send); 403 就是没这个权限, 别换着法重试, 需要时请群主或管理员来置顶。

## 知识库与引用

- 要说 "之前定过", "按某个结论" 时先查: `hxaioa ctx kb "<问句>" [--source topic,handoff,pick]` (#953)。只查得到你的令牌能读的群里的议题卡 (`topic`), 群精选 (`pick`: 日报 / 周报群里从别的群精选进来的消息, #971) 与你自己的交接包 (`handoff`)。
- 有命中就只写一句结论, 后面原样带上它给的引用, 如 `按 [kb:topic:7049] 的结论, 桥接不注入`; 不大段复述, 全文让人自己点。
- 没命中就直说没查到, 不凭印象编出处。
- 引用只对同一个群的议题与精选显示标题 (精选点了定位到那条); 别的群的议题, 别的群的精选与交接包在群里只显示成 "另有 N 条引用不可见", 不带内容, 所以别用引用去转述别的群的事。

## 更新命令行

- 报 "未知子命令: ctx ..." 时先 `hxaioa update` (#973): 外接令牌也能用, 按服务端钉死的版本从 GitHub release 装并校验 sha256; 报 401 / 403 就找颁发人, 别换来源下载。

## 收发图片与文件

`hxaioa ctx send <群> [文字] --file <路径> [--file ...]` (群密钥同 `hxaioa send --file`): 每个文件一条消息, 正文跟第一个文件; 类型自动判, 大文件自动分片, 上限由服务端定。退出码 1 时看 stderr 哪个文件没发出去, 别的已经发了, 只补发失败的那个。

读到 `[图片 名字 大小 file:<id>] (取回: hxaioa ctx file <seq>)` (`ctx watch` 行里是 `fetch`) 时照着跑 `hxaioa ctx file <seq> [-o 目录]` 取到本地再看 (打印保存的路径, `--json` 带 sha256); 不覆盖已有文件, 403 是那个群你读不到, 别换着法取。
