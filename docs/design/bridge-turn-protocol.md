# 桥接回合状态机 (#2350)

经网关桥接的云 Agent 被 @ 后, 这一回合此刻是什么状态, 只由协议纯函数 `turnStateOf` 判。两端状态条, ctx 渲染, 回执, `ctx bridges`, 调度都调它, 不各自再写判断。

- 实现: `protocol/src/v1/turn-state.ts` (判据), `protocol/src/v1/turn-work.ts` (转发记录到状态条, 切点 `agent.mention.work` 的 core)
- 安卓同名移植: `client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/TurnState.kt`
- 共用样例: `protocol/fixtures/turn-state/cases.json`, 服务端 `server/test/turn-state.test.ts`, Web `client/web/src/ui/chat/rail.check.ts`, 安卓 `TurnStateTest` 读同一份

## 签名

```ts
turnStateOf(row: TurnRow, facts: TurnFacts, now: number): TurnView
TurnRow   = { state: "forwarded" | "watching" | "replied" | "failed" | "queued"; at; done; reason }
TurnFacts = { beat?; seg?; ask?; probe?: { at; ok; running? } }
TurnView  = { state: TurnState; beat; start; seg?; reason?; verify?: true }
```

## 规则

- 心跳只认服务端看到的事实: 网关说会话在跑 (`row.done`), 盯梢或 hxoad 取到在跑与新段到达 (`facts.beat`), 问网关说还在跑 (`probe.running`)。Agent 文字写 "正在做" 不算
- 不加定时心跳。心跳超过 `TURN_VERIFY_MS` (2 分钟) 时结果带 `verify`, 要据状态做决定的调用方问一次网关, 结论管 `TURN_PROBE_TTL_MS` (60 秒); 问不到是疑似掉线
- 问网关会话忙闲是三态 (#2403, `gatewayRunOf`): working, idle, unknown。请求出错, 超时, 缺 `accountId` / `projectId` 都是问不到 (`probe.ok=false`); 问到了但列表里缺这一会话或没给状态是 unknown, 只记问到, 不写 `running=false`; 只有明确给了非 working 的状态才算已不在跑
- 不报状态的网关是第四态 none (#2403 回归, Loai): `/projects` 请求成功但整表没有一项带 `status`, 或会话是不进列表的 `loai_*` 别名。Loai 的 webhook 也永远 `final: false`, 没有别的可等, 盯梢回到 #2407 之前的行为: 安静满 `CTX_BRIDGE_IDLE_MS` 按完成落定 (同 idle), 不走 unknown 退避与 31 分钟兜底; 探活只记问到 (不写 `running`)。网关报状态时 (任一会话带 `status`) 列表里缺这一项或缺 key 仍是 unknown; 上游以后给了 `status` 或 `final: true` 自动走三态与 final 落定
- 按会话报状态的 Loai (#2403 回归二, BotArk v1.13.30 / botark#114): `/projects` 混合返回, 本进程在途发送 `working`, 收齐回复 `idle`, 发送失败或不是本进程发起的会话 (如 VPS 重启前的老会话) 不带 `status`; `loai_new_*` 别名有状态时单独一行带 `aliasOf`。所以按会话与网关类型判, 不按 "列表里有没有别的 status": `gatewayRunAt` 先按列表判, 问不清 (unknown) 时查一次账号平台 (`/workspace`, 进程内按 网关|账号 记住), 平台是 Loai (`meta-mmai`) 或会话是 `loai_*` 时条目在但无 `status` 为 none; `aliasOf` 把别名与真实会话互相映射 (问别名时别名行没状态看真实会话, 问真实会话时它没状态看指向它的别名行)。Hark 等报状态的网关缺 `status` 仍是 unknown; 列表里缺这一项 (非 `loai_*`) 也仍是 unknown
- 盯梢 (`bridge-watch.ts`) 取到会话时没有进行中的块不等于停了 (过渡纯文本, 等测试): 不写 `running=false`; 安静满 `CTX_BRIDGE_IDLE_MS` (2 分钟, 从最近一条接上的回复起算) 问一次网关, 只有 idle 落定, working 按 5 分钟兜底等 final, unknown 退避 1, 2, 5 分钟重查, 安静满 `TURN_UNSURE_CAP_MS` (= 31 分钟) 才兜底落定, 落成出错 (`BRIDGE_REASON.unsure`, 卡上写一行原因, 回执写 `出错` 带原因), 不说已完成
- `TURN_OFFLINE_MS` (31 分钟) 没有心跳是掉线; `CTX_BRIDGE_TIMEOUT_MS` 就是它
- 中途断了不算完成 (#2403): 盯梢中网关回调 `interrupted` / `error` 且带 `final: true` (BotArk #111: 游标丢失, 轮询持续出错) 记下原因, 取完剩下的回复按出错落定 (`BRIDGE_REASON.interrupted` 加上游原话); 会话里其实还在生成就撤掉标记接着盯 (同 #790)。不带 `final` 的照 #1266 当网关等不及。盯梢取不到超过 `CTX_BRIDGE_TIMEOUT_MS` 落成出错 (`BRIDGE_REASON.unreach`)。这三类不自动换人 (`swapUnstarted` 只管没开工, 开工后没动静)
- 盯梢中 `run.failed` 不是 #1266 的等不及 (额度, 鉴权, 连不上) 落成出错, 原因进回执; 像额度用完的照首条前失败一样走 `quotaFailed` (#877: 移出可派, 交接包, 同组接手或群里一行卡点)
- 全局流事件 (`CtxStreamEvent.turnState`) 带回合卡的回合状态, `hxaioa ctx await` 据它不把进行中卡上的过渡话当回完
- 已完成只看上游回合结束; 等人只认 Agent 明确声明 (ctx ask, 需要我卡)

## 判据表 (按顺序, 先中先得)

| 顺序 | 条件 | 状态 |
| --- | --- | --- |
| 1 | 记录是 failed | 出错 failed (带原因) |
| 2 | `facts.ask >= row.at` (本回合里声明等人, 回合结束也算) | 等人 blocked |
| 3 | 记录是 replied | 已完成 done |
| 4 | 记录是 queued | 排队中 queued |
| 5 | `now - 心跳 >= 31 分钟` | 掉线 offline |
| 6 | 60 秒内问过网关且问不到 | 疑似掉线 stale |
| 7 | 60 秒内问过网关, 说已不在跑 | 已完成 done |
| 8 | 记录是 watching | 回复中 replying |
| 9 | 心跳晚于转发时间 | 工作中 working |
| 10 | 其余 | 收到 delivered |

心跳 = max(转发时间, `row.done`, `facts.beat`, 问到在跑的时间)。5 到 10 里心跳超过 2 分钟又没有新鲜核实时带 `verify`。

在忙 (`TURN_BUSY`): 排队中, 收到, 工作中, 回复中; 别的 Agent 再 @ 时拦下的是在忙加疑似掉线 (#2403, 问不清忙闲不重复派单)。回合开着 (`TURN_OPEN`): 收到, 工作中, 回复中, 等人, 疑似掉线。

## 状态条

`CtxWork.turn` 带九态, 两端按 `ctxWorkLabel` (安卓 `CtxWork.label`) 写字; 老服务端没给时按 `state` (工作中, 出错, 超时)。客户端到 `due` 还是工作中一类自己翻成掉线。

- 只靠推送 (#2403 Web 实时): 状态条, 一件事一张卡的头行胶囊, "N 个 Agent 工作中" 都只读在线状态帧 (`presence` 的 `typing[].work`), 端上不轮询。服务端在转发, 回调, 接上新段, 落定时重算并推帧; 两端按帧里的 `until` 自己隐藏, 到 `due` 自己翻超时 (Web 到点换新对象重画)
- 盯梢心跳进帧 (#2403): `agent.mention.work` 入参多 `facts` (最新一回合开着时 `BridgeMem` 里的 `beat` 与 `unsure`)。网关说还在跑却久没新回复 (过渡一句后跑测试) 的回合不再在最后回复 31 分钟后从帧里消失; 盯梢见在跑而上次推帧已过 `BEAT_PUSH_MS` (10 分钟) 时推一帧续上, 只在盯梢本来醒着的那一轮推, 不多醒
- 问不清忙闲 (#2403 三态 unknown): 盯梢退避重查期间 `CtxWork.unsure`, `ctxWorkLabel` 写 `TURN_UNSURE_LABEL` (确认中), 仍是工作中一类 (不算已完成, 不算掉线); 进出问不清各推一帧。安卓暂按九态写 (回复中)
- 断线重连: Web 一条共享 WebSocket (`client/web/src/core/link-hub.ts`), 25 秒 ping (服务端自动回 pong, 不叫醒 DO), 一个周期没回音重建并带 `since` 补发; 回到前台, `online`, 换网 (`navigator.connection` change), 睡眠唤醒 (心跳定时器隔两个周期以上) 都当场探活。新连接 `welcome` 后服务端补此刻有状态的群, 端上宽限 3 秒 (`ResyncGrace`) 才清没补到的, 补帧前不闪 已回复

## 在忙时拦下 Agent 催促 (P4)

- 实现: `protocol/src/v1/turn-nudge.ts` (切点 core 与事实行), `server/src/ctx/nudge.ts` (取状态, 拦下, 放行), 测试 `server/test/turn-nudge-2350.test.ts`
- 只看令牌来源 (Agent, 巡检) 发的新 @: 它在本群开着的最新一回合按 `turnStateOf` 判, 心跳旧了 (`verify`) 先问一次网关 (`TURN_PROBE_TTL_MS` 内复用)。人发的 @, 排过队重走的, 完成门退回的, 都不走这条
- `agent.bridge.admit` 入参多 `nudge` (发 @ 的 Agent, 回合状态, 被 @ 的名字), core `bridgeAdmitCore` 在 `TURN_BUSY` 或疑似掉线时给 `held`: 不转发, 不登记转发, 不占坑; 拦下的话以 `insert` 插进那一回合卡时间线 (正文 `催促, 未转发: 原话`, 落库), 再以调度提醒身份静音 @ 发 @ 的 Agent 一行事实 (`nudgeHeldLine`, 它是这一回合回执收件人时才写 "回合落定时回执会 @ 你"); 投递状态写 `NUDGE_HELD_REASON`
- 掉线, 出错, 已完成, 等人时照常转发 (与 #723 同群追加一致); 疑似掉线 (问不清) #2403 起也拦下, 回合落定 (最迟 31 分钟兜底) 后合成一条转过去
- 回合落定 (`turnSettled` 最后) 读那一回合卡上标了催促的几条, 经切点 `agent.mention.nudge` (core `nudgeCore`: 去掉 @, 常见催促词 `NUDGE_WORDS` 与标点后为空算纯催) 留下有新内容的合成一条 (`期间收到 N 条:` 每条 `- 谁: 原话`), 以留下的最后一条的 seq 转给它, 开新一回合; 纯催丢弃。留下的有了转发记录就算放过, 重复落定不再放
- 拦下的那几条不算并进回合 (`insOf` 跳过), 新回合不会接回已落定的旧卡
