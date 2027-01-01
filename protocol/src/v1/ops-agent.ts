import { COST_LOCAL, COST_PUSH, opRow, SENSITIVE, type OpDef, type OpPerm } from "./ops-def";

// Agent 今天就能调的 op: 每行都有 cli, 覆盖 cli/src/main.mjs 的 COMMANDS 与 cli/src/ctx.mjs 的 CTX_COMMANDS (server/test/ops.test.ts 核对, 漏登记即红)
const READ: OpPerm = "read";
const SEND: OpPerm = "send";
const DISPATCH: OpPerm = "dispatch";
const KEY: OpPerm = "key";
const TOKEN: OpPerm = "token";
const NONE: OpPerm = "none";
const WAIT = "wait" as const;
const STREAM = "stream" as const;
// #1046 (CLI 0.9.16) 起 ctx await 与 dispatch --confirm 改走 WS 推送
const WS_AWAIT = { since: "0.9.16", issue: "#1046" };
const I1033 = "#1033";
const I998 = "#998";
const I1348 = "#1348";
// 等待走推, 但推的是 BotArk 事件流, 不是 CF
const COST_DIRECT_PUSH = { ...COST_PUSH, requests: 0 };

const grant = opRow("grant");
const read = opRow("read");
const listen = opRow("listen");
const msg = opRow("msg");
const topic = opRow("topic");
const gateway = opRow("gateway");
const workspace = opRow("workspace");
const patrol = opRow("patrol");
const local = opRow("local");
const thread = opRow("thread");
const I2425 = "#2425";

export const AGENT_OPS: readonly OpDef[] = [
  grant("login", "保存外接令牌并验证, 可 --profile 分档", TOKEN, { cli: "hxaioa ctx login <服务地址> <hxc_令牌>", http: "GET /api/v1/ctx/me" }, { issue: "#266" }),
  grant("me", "看令牌的身份, 范围与权限", TOKEN, { cli: "hxaioa ctx me", http: "GET /api/v1/ctx/me" }),
  grant("done", "办完结束: 吊销自己这把令牌并清掉本档登录", TOKEN, { cli: "hxaioa ctx done", http: "DELETE /api/v1/ctx/me" }),
  grant("register", "有 register 权限时给自己或别的云 Agent 自助接入", "register", { cli: "hxaioa ctx register --name <名字> [--purpose 用途] [--room 群]", http: "POST /api/v1/ctx/register" }, SENSITIVE),
  grant("e2e", "自助线上测试: 建一次性测试群, 颁只进这个群的限时群密钥 (每把令牌 1 个群, 每群 2 把, 最长 30 分钟), 造测试成员与测试员登录 (每群 80 个账号, #1295), 验完删群或到期自动清 (账号一起删)", SEND, { http: "POST /api/v1/ctx/e2e-rooms" }, { issue: "#1195" }),
  grant("children", "列出自己 (register 令牌) 接进来的子接入", "register", { cli: "hxaioa ctx grant ls", http: "GET /api/v1/ctx/grants" }, { issue: "#1241" }),
  grant("set", "改自己接进来的子接入的名字, 范围与权限: 不能改自己, 放权不超过自己", "register", { cli: "hxaioa ctx grant set <令牌 id> [--name 名字] [--scope 范围] [--perms read,send,...]", http: "PATCH /api/v1/ctx/grants/{id}" }, { ...SENSITIVE, issue: "#1241" }),

  read("rooms", "列令牌能读的群", READ, { cli: "hxaioa ctx rooms", http: "GET /api/v1/ctx/rooms", web: true }),
  read("messages", "读一个群的消息", READ, { cli: "hxaioa ctx read <群> [--around seq|时间] [--limit n]", http: "GET /api/v1/ctx/messages", web: true }),
  read("thread", "看一条消息的上下文", READ, { cli: "hxaioa ctx thread <seq>", http: "GET /api/v1/ctx/thread/{seq}", web: true }),
  read("bundle", "取一条消息的打包上下文", READ, { cli: "hxaioa ctx bundle <seq>", http: "GET /api/v1/ctx/bundle/{seq}" }),
  read("search", "按词, 群, 作者, 时间搜消息", READ, { cli: "hxaioa ctx search <关键词> [--room 群] [--from 名字]", http: "GET /api/v1/ctx/search", web: true }),
  read("context", "装载群的共享上下文 (约束规章 skill): 第一次全文, 之后只给增删行, 没变一行沿用; 装完自动回执", READ, { cli: "hxaioa ctx context <群>", http: "GET /api/v1/ctx/context", web: true }, { issue: "#2127" }),
  read("context-skill", "把群的共享上下文导出成标准 skill 包 (SKILL.md 与 manifest.json), 放进任意 Agent 的 skills 目录就能装", READ, { cli: "hxaioa ctx context <群> --export <目录>", http: "GET /api/v1/ctx/context/skill" }, { issue: "#2191" }),
  read("context-ack", "交回共享上下文的装载回执 (版本与方式), 群里看得到谁还没重载", READ, { cli: "hxaioa ctx context <群>", http: "POST /api/v1/ctx/context/ack" }, { issue: "#2127" }),
  msg("context-set", "改本群的共享上下文 (群层), 写明理由, 留修订记录", SEND, { cli: "hxaioa ctx context <群> --set <文件> --reason <理由>", http: "PUT /api/v1/ctx/context" }, { issue: "#2127" }),
  read("space", "读群的作用域文件树 (项目 / 域 / 群各层的 skill, 记忆, 文档, 规章合成), 指纹没变只回沿用", READ, { cli: "hxaioa ctx space <群> [--dir 目录]", http: "GET /api/v1/ctx/space", web: true }, { issue: "#2263" }),
  read("space-raw", "读作用域文件里一层的一个文件的正文", READ, { cli: "hxaioa ctx space <群> [--dir 目录]", http: "GET /api/v1/ctx/space/raw" }, { issue: "#2263" }),
  read("space-history", "读作用域文件里一个文件的修订历史", READ, { http: "GET /api/v1/ctx/space/history" }, { issue: "#2263" }),
  msg("space-put", "写本群的作用域文件 (群层 memory/ 与 wiki/; 令牌另有 skills 权限时也能写 skills/), 没变不写, 留修订记录", SEND, { cli: "hxaioa ctx space put <群> <路径> --reason 理由 < 文件", http: "PUT /api/v1/ctx/space" }, { issue: "#2263" }),
  msg("space-delete", "删本群的作用域文件 (群层 memory/ 与 wiki/; 令牌另有 skills 权限时也能删 skills/), 留修订记录", SEND, { cli: "hxaioa ctx space rm <群> <路径>", http: "DELETE /api/v1/ctx/space" }, { issue: "#2263" }),
  read("kb", "查工作区知识库", READ, { cli: 'hxaioa ctx kb "<问句>" [--source topic,handoff,pick]', http: "GET /api/v1/ctx/kb" }),
  read("file", "取群里的图片与文件到本地, 按 seq 或文件 id", READ, { cli: "hxaioa ctx file <seq|文件 id> [-o 路径|目录] [--force] [--json]", http: "GET /api/v1/ctx/file/{id}" }, { since: "0.9.17", issue: "#1047" }),
  read("workspaces", "列能用的工作区与该连哪台", READ, { cli: "hxaioa ctx workspaces [--prompt 名字]", alias: "hxaioa workspaces", http: "GET /api/v1/ctx/workspaces" }),
  read("board", "读任务看板, board set 写自己那组 (要 send)", READ, { cli: "hxaioa ctx board [--mine] [--all] | board set <id> [标题] [--state doing|done] [--parent id]", http: "GET /api/v1/ctx/board" }, { issue: "#1062" }),
  read("todos", "读本群待办 (含关联本群议题的看板活), 可只看关联某个议题的", READ, { cli: "hxaioa ctx todos <群> [--topic id]", http: "GET /api/v1/ctx/todos" }, { since: "0.9.80", issue: "#2149" }),
  read("ledger", "读落实总账: 令牌范围内每句原话走到哪一步, 带已发的落实提醒, 自己核推进与通知幂等", READ, { http: "GET /api/v1/ctx/ledger" }, { issue: "#2259" }),
  read("overview-token", "取 1 小时只读总览令牌, 直连 hxoad 的 /v1/overview (只含能用的工作区)", READ, { http: "GET /api/v1/ctx/overview/token" }, { issue: "#1115" }),
  read("relay", "问一次哪些 hxoad 有这把令牌的读副本 (监听与巡检读先读它, 不通回落 CF)", READ, { http: "GET /api/v1/ctx/relay" }, { issue: "#1409" }),
  read("cf", "看 CF 行读写, 请求, 时长与入口语句明细", READ, { cli: "hxaioa ctx cf [--prev] [--top n] [--entry 关键词]", http: "GET /api/v1/ctx/cf" }, { since: "0.9.22", issue: "#1106" }),
  read("legacy", "看旧收消息入口 (role=chat 长连, next/done/trigger) 近 14 天调用与连续为 0 天数, 判断能否下线", READ, { cli: "hxaioa ctx legacy [--json]", http: "GET /api/v1/ctx/legacy-use" }, { since: "0.9.40", issue: "#1195" }),

  listen("mention", "阻塞到被 @, 打印触发包后退出", "listen", { cli: "hxaioa ctx listen [--exec 命令] [--timeout 秒]", http: "GET /api/v1/ctx/listen" }, { mode: WAIT, cost: COST_PUSH }),
  listen("stream", "全局消息流: 一条连接收所有可读群, 一行一条", READ, { cli: "hxaioa ctx watch [--mention-only] [--room 群] [--exec 命令]", http: "GET /api/v1/ctx/stream" }, { mode: STREAM, cost: COST_PUSH, issue: I1033 }),
  listen("sub", "订阅 Agent 的执行, 它这一回合跑完立刻唤醒并拿结果, --follow 每回合都唤醒", READ, { cli: "hxaioa ctx sub <Agent 名|令牌 id|all> [--seq n] [--follow] [--exec 命令]", http: "GET /api/v1/ctx/stream" }, { mode: WAIT, cost: COST_PUSH, since: "0.9.23", issue: "#1117" }),
  listen("await", "派活后挂起等回复, 有人回立即退出", READ, { cli: "hxaioa ctx await <群> --after seq [--topic id] [--timeout 秒]", http: "GET /api/v1/ctx/stream" }, { mode: WAIT, cost: COST_PUSH, ...WS_AWAIT }),

  msg("send", "发消息: 引用, @, 去重键, 议题, 图片与文件 (--file, 先传到本群存储)", SEND, { cli: "hxaioa ctx send <群> <文字|-> [--reply seq] [--mention id] [--file 路径]", http: "POST /api/v1/ctx/send", web: true }, { since: "0.9.12", issue: I1033 }),
  msg("working", '在群里显示或清除 "处理中"', READ, { cli: "hxaioa ctx working --room <群> [--off]", http: "POST /api/v1/ctx/working" }),
  msg("status", "本地 Agent 上报状态: 在做哪一步与进度, 阻塞原因 (没登录, 没额度, 要人, 等依赖) 与恢复时间, 能力, 额度; 回执收到的指令", READ, { cli: "hxaioa ctx status [--phase 阶段] [--blocked 原因] [--product 产品] [--quota-left n] [--ack id]", http: "POST /api/v1/ctx/status" }, { since: "0.9.93", issue: "#2419" }),
  msg("react", "贴或取消表情", SEND, { cli: "hxaioa ctx react <seq> [表情] [--off]", http: "PUT /api/v1/ctx/events/seq/{seq}/reactions", web: true }, { issue: "#999" }),
  msg("reactions", "看一条消息谁贴了什么表情", READ, { cli: "hxaioa ctx reactions <seq>", http: "GET /api/v1/ctx/events/seq/{seq}/reactions", web: true }, { issue: "#999" }),
  msg("vote", "发起投票, 投票改票撤回, 看结果", SEND, { cli: "hxaioa ctx vote create <群> <问题> <选项...> | cast <seq> <选项号> | show <seq>", http: "POST /api/v1/ctx/polls", web: true }, { issue: I1033 }),
  msg("edit", "改自己发过的消息, seq 不变, 带已编辑标记", SEND, { cli: "hxaioa ctx edit <seq> <文字|->", http: "PUT /api/v1/ctx/events/seq/{seq}/edit", web: true }, { issue: I1033 }),
  msg("pin", "把一条消息置顶到群里", SEND, { cli: "hxaioa ctx pin <seq>", http: "PUT /api/v1/ctx/msg-pins/{seq}", web: true }, { issue: I1033 }),
  msg("unpin", "取消一条消息的置顶", SEND, { cli: "hxaioa ctx unpin <seq>", http: "DELETE /api/v1/ctx/msg-pins/{seq}", web: true }, { issue: I1033 }),
  msg("pins", "列一个群的置顶消息", READ, { cli: "hxaioa ctx pins <群>", http: "GET /api/v1/ctx/msg-pins", web: true }, { issue: I1033 }),

  topic("list", "列本群议题, 进行中在前", READ, { cli: "hxaioa ctx topics <群> [--all]", http: "GET /api/v1/ctx/topics", web: true }),
  topic("create", "开议题, 可带目标, 链接与引用的消息", SEND, { cli: "hxaioa ctx topic create <群> <标题> [--goal 文字] [--anchor seq]", http: "POST /api/v1/ctx/topics", web: true }),
  topic("read", "读议题卡与议题里最近的消息", READ, { cli: "hxaioa ctx topic <id> [--limit n]", http: "GET /api/v1/ctx/topics/{id}", web: true }),
  topic("update", "改议题卡: 现状, 来龙去脉, 目标, 链接; 结构化字段 状态, 负责人 (租约与续租), 验收, 交付, 原话 (#2423)", SEND, { cli: "hxaioa ctx topic <id> [--set-now 文字] [--set-story 文字] [--set-goal 文字] [--state 状态] [--owner id] [--accept 一条] [--deliver pr <url>] [--source 群:seq] [--heartbeat]", http: "PATCH /api/v1/ctx/topics/{id}", web: true }),
  topic("close", "结议题并写结论", SEND, { cli: "hxaioa ctx topic <id> --close <结论>", http: "POST /api/v1/ctx/topics/{id}/close", web: true }),
  topic("revert", "看改卡记录, 回退其中一项", SEND, { cli: "hxaioa ctx topic <id> --edits | --revert <记录 id>", http: "POST /api/v1/ctx/topics/{id}/edits/{edit}/revert", web: true }),

  gateway("agents", "按分组列可调度的网关 Agent, --quota 带额度, --pick 排好可派的 (已接入空闲有额度优先) 并给统计", DISPATCH, { cli: "hxaioa ctx agents [--quota] [--pick] [--group 分组路径]", http: "GET /api/v1/ctx/agents", web: true }),
  gateway("agent-rename", "改网关 Agent 的名字", DISPATCH, { cli: "hxaioa ctx agent rename <Agent> <新名字>", http: "PATCH /api/v1/ctx/agents/{gateway}/{agentId}", web: true }),
  gateway("agent-move", "把网关 Agent 移到别的分组", DISPATCH, { cli: "hxaioa ctx agent move <Agent> <分组> [--create]", http: "PATCH /api/v1/ctx/agents/{gateway}/{agentId}", web: true }),
  gateway("dispatch", "把网关 Agent 桥接进群或议题, 派活只走这条", DISPATCH, { cli: "hxaioa ctx dispatch <Agent|auto> --room <群> [--topic id] --name <名> [--confirm 秒]", http: "POST /api/v1/ctx/dispatch-bridge" }, { mode: WAIT, cost: { requests: 2, wait: "push" }, ...WS_AWAIT }),
  gateway("release", "让调度进来的 Agent 回群待命或删除 (删除不看议题开没开, 群里待命的也能删)", DISPATCH, { cli: "hxaioa ctx release <令牌id> room|revoke", http: "POST /api/v1/ctx/grants/{id}/release" }, { issue: I998 }),
  gateway("reconnect", "连不上工作区的 Agent 取消接入并带工作区重新接 (议题开着, 群里待命, 在跑都行)", DISPATCH, { cli: "hxaioa ctx reconnect <令牌id|名字> | --stale", http: "POST /api/v1/ctx/grants/{id}/reconnect", web: true }, { issue: "#1821", since: "0.9.59" }),
  gateway("bridges", "桥接 Agent 监控: 状态, 派活, 最后活动, 忙闲与额度", DISPATCH, { cli: "hxaioa ctx bridges [--json]", http: "GET /api/v1/ctx/bridges" }, { issue: I998 }),
  gateway("pool", "人员池一处看清: 谁在干活 (哪个议题), 谁可复用, 未接入可派, 额度", DISPATCH, { cli: "hxaioa ctx pool [--json]", http: "GET /api/v1/ctx/agents?pick=1" }, { issue: "#1251", since: "0.9.39" }),
  gateway("idle", "无人干活对账送达簿: 最近几轮送了哪个群, 消息 seq, @ 了谁, 没送的原因", DISPATCH, { cli: "hxaioa ctx idle [--json]", http: "GET /api/v1/ctx/idle" }, { issue: "#1918", since: "0.9.66" }),
  gateway("pause", "全局急停: 暂停或恢复所有派活出口 (派活, 群里 @ 转发, 对账换人, 推进器), 被拦的各留一条 已暂停, 未投递", DISPATCH, { cli: "hxaioa ctx pause", alias: "hxaioa ctx resume", http: "POST /api/v1/ctx/pause" }, { issue: "#2424", since: "0.9.93" }),
  gateway("idle-run", "当场跑一轮无人干活对账 (--force 跳过 3 小时去重), 回这一轮送达与跳过", DISPATCH, { cli: "hxaioa ctx idle --run [--force]", http: "POST /api/v1/ctx/idle" }, { issue: "#1918", since: "0.9.66" }),
  gateway("receipts", "回执监听观测: 每个桥接 Agent 谁在听, 回执数, 省下的等待, 在线订阅", READ, { cli: "hxaioa ctx receipts [--json]", http: "GET /api/v1/ctx/receipts/stats" }, { issue: "#1209", since: "0.9.33" }),
  gateway("ctl", "给同一接入人的本地 Agent 发取消 / 续跑: 在线的 ctx listen 马上收到, 离线的上线补投, 回执前每次连上都补", DISPATCH, { cli: "hxaioa ctx ctl <令牌 id|名字> cancel|resume <会话> [--checkpoint seq]", http: "POST /api/v1/ctx/ctl" }, { since: "0.9.93", issue: "#2419" }),
  gateway("swap", "超时或异常时选接手人, --apply 收回原令牌", DISPATCH, { cli: "hxaioa ctx swap [--apply]", http: "GET /api/v1/ctx/bridges" }, { cost: { requests: 2 }, issue: I998 }),
  gateway("ask", "会诊的别名 (thread.open --mode consult, 下一版删): 问颁发人网关里的云 Agent, 不挂议题, 记成一条只问不落议题的线程; 探活或问额度, 不派活", DISPATCH, { cli: "hxaioa ctx ask <Agent> <文字|-> [--project 对话id | --new] [--wait 秒]", http: "POST /api/v1/ctx/dispatch" }, { mode: WAIT, cost: COST_PUSH, issue: I2425 }),
  gateway("reply", "会诊别名的取回复 (下一版删): 按 messageId 取回复, 回复同时记成那条线程的 answer", DISPATCH, { cli: "hxaioa ctx reply <messageId> [--wait 秒]", http: "GET /api/v1/ctx/dispatch/{messageId}" }, { mode: WAIT, cost: COST_PUSH, issue: I2425 }),
  gateway("mcp", "把调度命令包成 stdio MCP 服务", DISPATCH, { cli: "hxaioa ctx mcp" }, { mode: STREAM }),

  thread("open", "在议题里给另一个 Agent 开协作线程: 委派 / 移交 / 会诊 / 评审, 发 request 带交接包 (目标, 验收, 已做, 已定, 待答, 产物, 约束)", SEND, { cli: "hxaioa ctx thread open <议题> --to <Agent> --mode delegate|transfer|consult|review --packet <文件|->", http: "POST /api/v1/ctx/topics/{id}/threads" }, { issue: I2425 }),
  thread("say", "在线程里发一条类型化消息: ack 复述, question / answer, progress, result 带证据, accept / reject", SEND, { cli: "hxaioa ctx thread say <线程> <ack|question|answer|progress|result|accept|reject> [文字] [--re seq] [--evidence 种类:引用]", http: "POST /api/v1/ctx/threads/{id}/msgs" }, { issue: I2425 }),
  thread("escalate", "手动把线程升级给上级 (父线程的发起方, 到顶是主人的需要我)", SEND, { cli: "hxaioa ctx thread escalate <线程> --why <原因> [文字]", http: "POST /api/v1/ctx/threads/{id}/escalate" }, { issue: I2425 }),
  thread("claim", "接手发给我的线程升级 (多个收件人先到先得), 议题里提示其余收件人", SEND, { cli: "hxaioa ctx thread claim <线程>", http: "POST /api/v1/ctx/threads/{id}/claim" }, { issue: "#2545", since: "0.9.97" }),
  thread("list", "列一个议题的协作线程与升级账本 (收件人, 已读, 接手)", READ, { cli: "hxaioa ctx thread list <议题>", http: "GET /api/v1/ctx/topics/{id}/threads", web: true }, { issue: I2425 }),
  thread("read", "读一条线程的类型化时间线, 可只取某个 seq 之后的; 升级收件人也能读", READ, { cli: "hxaioa ctx thread read <线程> [--after seq]", http: "GET /api/v1/ctx/threads/{id}" }, { issue: I2425 }),
  thread("inbox", "取信箱: 发给我还没送达的线程消息 (离线期间的按 seq 补投, request 回 ack 前一直在), --wait 等新消息走推送", READ, { cli: "hxaioa ctx thread inbox [--wait 秒]", http: "POST /api/v1/ctx/threads/inbox" }, { mode: WAIT, cost: COST_PUSH, issue: I2425 }),

  workspace("handoff", "看交接包: 进度, 结论, 待办, 记忆", READ, { cli: "hxaioa ctx handoff", http: "GET /api/v1/ctx/handoff" }),
  workspace("handoff-set", "更新交接包, 换对话或换人时带给下一位", SEND, { cli: "hxaioa ctx handoff set --progress 文字 --conclusions 文字 --todos 文字", http: "PUT /api/v1/ctx/handoff" }),
  workspace("provision", "开通工作区: 建在已能用的工作区旁边, 直授给自己, 并进项目映射, 放行 GitHub 仓库, 逐项核验", "provision", { cli: "hxaioa workspaces new <名字> [--near 工作区] [--repo owner/name] [--project 项目]", http: "POST /api/v1/ctx/workspaces" }, { ...SENSITIVE, issue: "#1212" }),
  workspace("grant", "转授工作区: 把自己清单里, 颁发人机器上的工作区直授给同一颁发人颁发的另一把令牌 (或收回), 它再查清单当场带登录", "provision", { cli: "hxaioa workspaces grant|ungrant <令牌 id 或名字> <工作区...>", http: "POST /api/v1/ctx/workspaces/grant" }, { ...SENSITIVE, issue: "#1726" }),
  workspace("check", "工作区自检: 清单里每个带登录的工作区真登录, 读一行代码, git ls-remote origin, 结果回报; 不过的人员池与两端写原因, 不可派", READ, { cli: "hxaioa workspaces selfcheck", http: "POST /api/v1/ctx/workspaces/check" }, { issue: "#2024" }),
  workspace("provision-check", "只核验开通的工作区各项配好没有, 不写", "provision", { cli: "hxaioa workspaces check <名字> [--repo owner/name] [--project 项目]", http: "POST /api/v1/ctx/workspaces" }, { issue: "#1212" }),

  patrol("login", "保存服务地址与群密钥并验证", KEY, { cli: "hxaioa login <服务地址> <密钥>", http: "GET /api/v1/chat-agent/me" }),
  patrol("me", "我是谁: 名字, 本群, 可读的群", KEY, { cli: "hxaioa me", http: "GET /api/v1/chat-agent/me" }),
  patrol("trigger", "上报定时触发方式与本机时区", KEY, { cli: "hxaioa me --trigger <定时表达式>", http: "POST /api/v1/chat-agent/trigger" }),
  patrol("guide", "打印 SKILL.md 与简报, 或专属指令, --ack 报到", KEY, { cli: "hxaioa guide [--ack]", http: "GET /api/v1/chat-agent/guide" }),
  patrol("next", "一轮: 取待处理消息, 没有就等人说话", KEY, { cli: "hxaioa next [--wait 秒] [--timeout 秒]", http: "GET /api/v1/chat-agent/next" }, { mode: WAIT, cost: COST_PUSH }),
  patrol("watch", "单群或 --all 等新消息, 可 --exec", KEY, { cli: "hxaioa watch [-c 群] [--all] [--exec 命令]", http: "GET /api/v1/stream" }, { mode: STREAM, cost: COST_PUSH }),
  patrol("plan", "按群事件时段与额度给定时建议", KEY, { cli: "hxaioa plan [--pool-used %] [--daily-used %] [--json]", http: "POST /api/v1/chat-agent/plan" }),
  patrol("send", "发消息, --covers 顺带记为已处理, --file 发图片与文件", KEY, { cli: "hxaioa send <文字|-> [-c 群] [--reply seq] [--covers seq,...]", http: "POST /api/v1/messages", web: true }),
  patrol("done", "不用回复的 seq 记为已处理", KEY, { cli: "hxaioa done <seq...>", http: "POST /api/v1/chat-agent/done" }),
  patrol("read", "读本群或指定群的消息", KEY, { cli: "hxaioa read [-c 群] [--new] [--since seq] [--limit n]", http: "GET /api/v1/chats/{channel}/messages", web: true }),
  patrol("memory", "服务端长期记忆, 最多 4000 字", KEY, { cli: "hxaioa memory [--add 一句话] [--set 全文|-]", http: "PUT /api/v1/chat-agent/memory" }, { cost: { requests: 2 } }),
  patrol("history", "历史增量存本地文件, 打印路径", KEY, { cli: "hxaioa history [-c 群] [--limit 条数]", http: "GET /api/v1/chats/{channel}/messages" }),
  patrol("todo", "待办: 加, 改, 完成", KEY, { cli: "hxaioa todo add <标题> | set <id> ... | done <id>", http: "PUT /api/v1/pdata/{plugin}/{coll}/{id}", web: true }),
  patrol("plugin", "列与执行插件通用动作 (清单 actions 声明)", KEY, { cli: "hxaioa plugin ls | run <插件> <动作> ['{...}']", http: "POST /api/v1/plugin-actions/{id}/{action}" }, { issue: "#1170", since: "0.9.30" }),
  patrol("todos", "列本群待办", KEY, { cli: "hxaioa todos [-c 群] [--all]", http: "GET /api/v1/chats/{channel}/todos", web: true }),
  patrol("typing", '告诉群里 "正在输入"', KEY, { cli: "hxaioa typing [-c 群]", http: "POST /api/v1/chats/{channel}/typing" }),
  patrol("recall", "撤回一条消息", KEY, { cli: "hxaioa recall <seq>", http: "DELETE /api/v1/events/seq/{seq}?mode=recall", web: true }),
  patrol("delete", "删除一条消息", KEY, { cli: "hxaioa delete <seq>", http: "DELETE /api/v1/events/seq/{seq}?mode=delete", web: true }),
  patrol("edit", "改自己发过的消息, seq 不变, 带已编辑标记", KEY, { cli: "hxaioa edit <seq> <文字|->", http: "PUT /api/v1/events/seq/{seq}/edit", web: true }),
  patrol("report", "发报告卡", KEY, { cli: "hxaioa report --title 标题 [--summary 摘要] [--file 正文.md]", http: "POST /api/v1/events" }),
  patrol("feedback", "读主人对信息流条目的反馈", KEY, { cli: "hxaioa feedback --new [--json]", http: "GET /api/v1/feed/signals" }),
  patrol("api", "直接调服务端接口, 能做什么取决于群密钥", KEY, { cli: "hxaioa api <METHOD> <路径> [JSON|-]" }, SENSITIVE),

  // 直连 BotArk (#1348): 走网关 REST v1, 对 CF 0 个请求; 工作区 10 分钟与额度 5 分钟缓存在本机
  local("direct-login", "存 BotArk 网关地址与管理密钥 (密钥从标准输入或环境变量读, 文件 600) 并试取一次工作区", NONE, { cli: "hxaioa direct login <网关地址>" }, { cost: COST_LOCAL, issue: I1348 }),
  local("direct-pool", "直连人员池: 忙, 空闲可派, 本地锁定 (不选), 离线; 按组限量查额度, 命中缓存不发请求", NONE, { cli: "hxaioa direct pool [--group 名] [--quota] [--limit n] [--refresh]" }, { cost: COST_LOCAL, issue: I1348 }),
  local("direct-quota", "直连查单个账号额度 (harkTokens 日额与池额), 5 分钟缓存", NONE, { cli: "hxaioa direct quota <账号|handle|Agent 名>" }, { cost: COST_LOCAL, issue: I1348 }),
  local("direct-send", "直连给 Agent 发任务, 本地锁定账号本地拒发; --wait 先连事件流再发, 等回复落定 (按 messageId 去重)", NONE, { cli: "hxaioa direct send <账号|Agent 名> <文字|-> [--project id] [--wait 秒]" }, { mode: WAIT, cost: COST_DIRECT_PUSH, issue: I1348 }),
  local("direct-listen", "直连听终局事件: 回复落定一行一条 NDJSON, 去重, 断线退避重连", NONE, { cli: "hxaioa direct listen [--account id] [--timeout 秒]" }, { mode: STREAM, cost: COST_DIRECT_PUSH, issue: I1348 }),
  local("direct-cache", "看或清直连的本地缓存: 位置, 每项年龄, 是否新鲜", NONE, { cli: "hxaioa direct cache [--clear]" }, { cost: COST_LOCAL, issue: I1348 }),
  local("update", "更新 skill 与命令行, 只装官方 release 并校验 sha256", NONE, { cli: "hxaioa update [--check] [--major]", alias: "hxaioa upgrade" }, { cost: COST_LOCAL }),
  local("skill", "从 GitHub release 装核心 skill 并校验 sha256", NONE, { cli: "hxaioa skill install [--setup N] [--dir 目录]" }, { cost: COST_LOCAL }),
  local("version", "只打印一行纯版本号", NONE, { cli: "hxaioa version" }, { cost: COST_LOCAL }),
  local("help", "打印全部命令与用法", NONE, { cli: "hxaioa help" }, { cost: COST_LOCAL }),
];
