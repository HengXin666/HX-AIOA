# 按群调度统计 (#1159)

云 Agent 页右上角 "调度统计" 打开一张表: 一行一个群, 列是近 3 天的 派活 / 完成 / 失败 / 超时, 和此刻的 在跑。Web 是弹窗 (`client/web/src/ui/cloudagent/DispatchStats.tsx`), 安卓是云 Agent 页顶行图表按钮打开的底部浮层 (画法 `app/src/pages/.../cloudagent/DispatchStatsView.kt`, 读与在跑本地刷新 `app/src/main/.../cloudagent/DispatchStatsSheet.kt`, 解码与文字 `proto/DispatchStats.kt`, 单测 `DispatchStatsTest`, 截图 `AppShotsHxoaTest` 49-ca-dispatch-stats-*)。安卓的 "在跑" 跟 `ChatPresence` 收到的 presence 帧本地变 (打开后收到过推送的群才换本地数)。

## 口径

- 只算群里 @ 经网关接入的云 Agent (桥接转发, #672): 每次 @ 转给一个 Agent 在 Hub 的 `ctx_bridge` 表落一行, 数就从这张表现算。工作区派活进度卡, 定时巡群的触发不算。
- 派活: 窗口内 (`at` 在近 3 天) 的行数, 一条 @ 转给两个 Agent 算两次。
- 完成 `replied`, 失败 `failed` (网关没送到, 回复出错, 原消息被删)。
- 超时: 还没落定, 但按协议 `ctxBridgeTurnOpen` 回合已过点 (等回调过 31 分钟, 或盯梢过最近一条回复 31 分钟)。与群里 "工作中" 胶囊翻超时同一个判法。
- 在跑: 此刻回合还开着或在排队的 Agent 数 (按 Agent 去重, 不限窗口); 有排队时写 "N · 排队 Q"。
- 议题里的 @ 记的就是议题所属的群 (`ev.channel`), 自动归到群那一行。
- 窗口以服务端此刻为准; 表只留 7 天 (`BRIDGE_KEEP_MS`), 所以窗口最多能放到 7 天。

## 谁能看

- 主人: 他看得到的所有群。
- 普通成员: 只有自己在的群 (`roleIn` 有身份)。
- 外接令牌 `GET /api/v1/ctx/dispatch/stats` (要 `read`): 只有令牌读得到的群, 用于取证对账。

## 怎么算, 花多少

- `GET /api/v1/dispatch/stats` → `RoomDispatchStats {since, now, windowMs, rooms: {room, name, sent, done, failed, timeout, running, queued}[]}` (协议 `protocol/src/v1/dispatch-stats.ts`)。
- 一条 SQL (`server/src/ctx/dispatch-stats.ts`): 近 3 天落定的走部分索引 `ctx_bridge_settled (done)`, 此刻开着的走 `ctx_bridge_open (room)`, 用 `INDEXED BY` 钉住; 不建表, 不建索引, 派活路径不加写。一次读行 ≈ 近 3 天落定数 + 此刻开着数, 不随 7 天总量涨。
- 打开读一次, 回到前台读一次, 点刷新读一次; 不设定时器。开着时 "在跑" 跟着已有的群在线状态推送 (typing 的工作状态) 在本地变, 不发请求; 派活与完成以 "截至 HH:MM" 为准。

## 切点

- `dispatch.stats.read` (服务端, 登记在协议 `AOP_POINTS`): 入参 `{ uid, since, now }`, 结果 `RoomDispatchStats`; `core:bridge-window` 就是上面那条查询加协议 `dispatchStatsCount` 归总。插件可改口径或加群; 出口再按看的人收窄群, 切面放宽不了可见范围。

- 可比 (#1736): 超时含落定原因是超时的, 响应带 `totals` / `prev` / `quant`, 见 [quant-compare.md](quant-compare.md)。
