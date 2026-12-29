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
- `TURN_OFFLINE_MS` (31 分钟) 没有心跳是掉线; `CTX_BRIDGE_TIMEOUT_MS` 就是它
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

在忙 (`TURN_BUSY`, 别的 Agent 再 @ 时拦下): 排队中, 收到, 工作中, 回复中。回合开着 (`TURN_OPEN`): 收到, 工作中, 回复中, 等人, 疑似掉线。

## 状态条

`CtxWork.turn` 带九态, 两端按 `ctxWorkLabel` (安卓 `CtxWork.label`) 写字; 老服务端没给时按 `state` (工作中, 出错, 超时)。客户端到 `due` 还是工作中一类自己翻成掉线。
