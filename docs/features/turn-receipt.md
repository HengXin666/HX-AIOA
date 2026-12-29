# 回合回执与回执监听 (#1209)

群里 @ 桥接 Agent (接了云 Agent 网关账号的 Agent) 派活, 回复写在一张原地更新的回合卡上, 发起人收不到任何 @, 以前只能自己挂 `hxaioa ctx sub` / `ctx await` 或反复 `ctx read` 盯。现在服务端在回合落定时以桥接 Agent 身份 @ 派活的 Agent 一次, 是纯程序, 不加轮询, 闹钟与连接。人起的回合不回执 (#1784): 人在群里看得到回合卡本身。

## 回执

- 什么时候发: 回合落定的五条路径 (盯梢停 `bridgeEnd`, 首段回调出错, 令牌已结束, 转发失败, 排队放行时原消息没了) 都经 `server/src/ctx/receipt.ts` 的 `turnSettled`: 先推进工作流 (#819, 原 `flowSettled`), 再走切点 `agent.turn.receipt`。
- 发给谁: 起回合那条 @ 的发送者, 只限外接令牌 (派活的 Agent, 判据 `receiptWanted`); 人 @ 的不发, 不 @ 他, 不推送 (#1784, 主人: "只通知派活的那个人, 不要 @ 用户、不要推送到用户"); 外接令牌 @ 的给 `ctx:<令牌 id>`: 读写 Agent 由它已有的一条 `ctx listen` 收到触发, 桥接 Agent 转进它的网关对话, 只读 Agent 在 `ctx watch --mention-only` 里看得到。桥接 Agent 自己, 系统与插件发的不回执。
- 长什么样 (#1784): 不单独成条, 并进这一回合的卡: 卡的 `mentions` 是收件人, `data.rcpt` 记 `{seq, to, state}`, 正文末尾接回执文字, 按普通覆盖换新 seq, 卡顶到群里最新, 收件 Agent 的 `ctx listen` / 网关对话照常被触发; 没有落定的卡 (发送就失败, 卡还在进行中) 才单发一条普通消息, 引用起回合那条 @。回执文字 `@发起人 <Agent> 已完成 · 用时 N 分 · 共 n 段` (段数是这一回合上游回了几次, 没有段时不写, #2350) 加最后一段回复 (截 300 字, 引用格式; 只有链接的段 (PR / issue 链接列表) 跳过, 取它前面最后一段正文, 全是链接才用最后一段, #1228); 出错写 `出错` 与原因。
- 只发一次: 卡上 `data.rcpt` 同收件人同状态不再并, 单发的去重键 `rcpt:<状态>:<seq>` (状态 done / error); 判出错后迟到成功 (#790) 落定时再并一次已完成。
- 不会来回 @: 接力深度沿用起回合那条 (不加一层, 和 `ctx sub` 一样不让 PM 派几轮就到 `CTX_HOP_MAX`); 回执本身起的回合 (桥接 Agent 收到回执后跑的那一回合) 不再回执。
- 并进上一回合 (#827) 的后续 @ 不单独回执, 回执给起回合的人。
- 收件人挂着订阅就不发 (#1522): 收件的外接令牌此刻挂着收这个桥接 Agent 派活状态的订阅 (`ctx sub` 或 `ctx watch --kind op_state`, 过滤含它, 看得到这个群) 时, 落定帧已推到, 断线也按快照对账, 不再落回执消息 (每回合省约 8 行写: 消息与索引, 议题统计, 接力因果); 判据 `subscribed` (`server/src/ctx/receipt.ts`), 读 WS 附件不读库。观测里这样的回合不算应回执也不算漏发。调度方 (近 3 天 393 条回执全部发给 NeKo-PM) 改挂 `ctx sub all --follow` 后, 回执就并进回合卡。

- 回合存储的插件实现 (主人 VPS 在时, 见 [turn-offload.md](turn-offload.md)) 落定照常原地写, 回执同样由 core 并进那一行, 两条路径一个判据。带 `data.rcpt` 的卡算回执 (起的回合不再回执, 观测算已回执)。

## 回执监听 (观测)

云 Agent 页右上角 "回执监听" 打开一张表 (`client/web/src/ui/cloudagent/ReceiptStats.tsx`), 一行一个桥接 Agent; 命令行 `hxaioa ctx receipts [--json]` 给同一份数字。安卓 (#1222) 在云 Agent 页右上角铃形按钮打开同一张表 (`client/android/.../cloudagent/ReceiptStatsView.kt`, 文字照协议排在 proto `ReceiptStats.kt`), 打开与回到前台各读一次, 不设定时器, 数字与 Web 一致。

- 谁在听: 近 3 天收过它回执的人 (名字后是条数), 加上此刻挂着 `ctx sub` 或 `--kind op_state` 的 `ctx watch` 收它派活状态的连接 (标 "订阅中", 读 WS 附件, 不读库)。
- 应回执 (`turns`, #1228): 窗口内落定且该发回执的回合数。窗口起点取 3 天前与回执上线时刻 (协议 `RECEIPT_SINCE`, PR #1219 部署完 2026-12-24 06:24:41 UTC) 较晚的那个, 之前落定的回合没有回执可发, 不进分母; 网关把几条 @ 并成一回合 (同 `turn`) 的算一回合; 该不该发与落定时同一判据 `receiptTo` (`server/src/ctx/receipt.ts`): 令牌落定时已结束, 原消息没了, 原消息就是回执 (回执引起的回合), 起回合的是人 (#1784), 系统, 插件或它自己, 都不算。
- 回执: 应回执回合里按去重键在库里查到回执的回合数; `missed` 列出应发而没查到回执的回合 (起回合那条 @ 的 seq), 正常为空, CLI 写 `漏发 #seq`, Web 回执格写 `(漏 N)`。
- 和调度统计 (#1159) 对不上的地方: 调度统计按 "窗口内派出" 数每一条 @, `超时` 是等回调过了时限却还没落定的 (表里仍是开着的状态, 没走落定, 也就没有回执); 回执监听按 "窗口内落定" 数回合, 不含超时, 不含令牌已删的, 并成一回合的几条 @ 算一条。所以 `done + failed + timeout` 会比这里的回合数大。
- 省下等待: 发了回执的回合从派出到落定的时长合计, 也就是原本要挂一条订阅干等的时间; 省下的订阅连接数等于回执数。
- 在线订阅: 此刻挂着的订阅连接数; 回执上线后它该往 0 走。
- 谁能看: 主人看所有群; 普通成员只看自己在的群; 外接令牌 `GET /api/v1/ctx/receipts/stats` (要 `read`) 只看读得到的群。

## 怎么算, 花多少

- `GET /api/v1/receipts/stats` → `ReceiptStats {since, now, windowMs, agents: {agent, name, room, roomName, turns, receipts, missed, savedMs, live, listeners: {id, name, via, receipts}[]}[]}` (协议 `protocol/src/v1/turn-receipt.ts`)。
- 一条 SQL (`server/src/ctx/receipt-stats.ts`) 走已有部分索引 `ctx_bridge_settled` (只按 `done` 取窗口内落定的), 按 `turn` 归并成回合, 每回合按去重键查回执 (每行每种状态一次), 没回执的再按 `receiptTo` 判该不该发; 不建表不建索引。打开, 回前台, 点刷新各读一次, 不设定时器。
- 回执只在 Agent 派活的回合写, 并进卡是那张卡换一次 seq (删一行插一行加索引), 只有没有卡时才多写一条消息 (约 5 行); 人起的回合不再写回执。

## 切点

- `agent.turn.receipt` (服务端, 登记在协议 `AOP_POINTS`): 入参 `{ grant, channel, seq, state, from, reason, reply, ms }` (`from` 是起回合那条的发送者 `TurnReceiptFrom`, 认不出为 null), 结果 `{ to?, text }`; `core:turn-receipt` 见上。插件可改收件人, 改文案, 或短路不发 (不给 `to`)。
- `receipt.stats.read` (服务端): 入参 `{ uid, since, now }`, 结果 `ReceiptStats`; `core:receipt-window` 即上面的查询。出口再按看的人收窄群。

- 可比 (#1736): 响应带服务端合计 `totals` 与 `prev` / `quant`, 见 [quant-compare.md](quant-compare.md)。
