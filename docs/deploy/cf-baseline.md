# CF 点位基准 (#1043 #1080)

每个模块每个会读写 DO SQLite 的点位一行: 每次调用读几行, 写几行, 每天跑几次, 合起来每天多少。后续改动按这里比, PR 的 `## CF 额度评审` 写 "点位 X 从 a 变 b, 每天 ±n" 即可。表由 NeKo-PM 维护; 改了点位的 PR 同一提交改对应行。

- 读写行按 CF 的 `rowsRead` / `rowsWritten` 口径: 扫过的行都算读; 写一行另加每个受影响的索引一行。
- "依据" 一栏: 计划 = 单测里 `EXPLAIN QUERY PLAN` 走索引 (测试文件名); 估 = 按代码推算, 未经线上 `GET /api/v1/cf/sql` 核对。上线后按计量回填, 改成 "量 YYYY-MM-DD"。
- 频次是 2026-12-22 的量级估计 (DO 请求约 2.7 万 / 天), 不是上限。

符号: W 每天 Hub 唤醒次数 (计量里的 `init` 次数; hxoa 断线提醒每 30 秒一个闹钟, 空闲时每次闹钟都是一次唤醒, 所以 W 至少约 2,880); G `ctx_grant` 行数 (90 天有效期内颁发的令牌); Bg 一把令牌一周内的转发行; Rr 一个群一周内的转发行; S 一周内的云 Agent 发送行; Gw 开着后台提醒的网关接入数; F 在跟进的发送 (近 31 分钟发出)。

## 令牌与桥接 (服务端性能-清晏)

代码: `server/src/ctx/store.ts`, `server/src/ctx/service.ts` 桥接段, `server/src/cloud-agent/plugin.ts` 与 `service.ts` 的发送表。

### 每次唤醒

| 点位 | 读 / 次 | 写 / 次 | 频次 / 天 | 读 / 天 | 依据 |
|---|---|---|---|---|---|
| `CtxStore` 构造: 读迁移标记 `ctx_mark` | ≤2 | 0 | W | ≤2W | 估 (#1045) |
| 第一次用到令牌: 读快照 `ctx_snap` 一行进内存 (`cache()`); 没有快照 (老库或超 1.5 MB) 才整表读并写快照 | 改前 G, 改后 1 | 0 (没快照那次 1) | 有外接令牌活动的唤醒 | 改前 ≤G·W, 改后 ≤W | 计划 ctx-grant-cache |
| 桥接工作态重建 `warm()`: `bridgeRooms` + `queuedGrants` | 开着的转发 + 近 33 分钟落定的 | 0 | 推在线状态的唤醒 | 个位到几十 × W | 计划 do-rows-1043 |
| 云 Agent 插件 boot `resume()` → `following()` | 改前: S (按接入整段扫一周发送); 改后: Gw + F | 0 | W | 改前 S·W, 改后 (Gw+F)·W | 计划 cf-rows-bridge |

### 外接令牌请求

| 点位 | 读 / 次 | 写 / 次 | 频次 / 天 | 依据 |
|---|---|---|---|---|
| 认证 `bySecret` (内存) | 0; 快照里 used 超 10 分钟时本次唤醒第一次碰这把按主键对库 1 | 每把令牌 10 分钟最多 1 (`used`); 只改 used 时快照最多每小时并进一次 (+1) | 每个 ctx 请求 | 计划 ctx-grant-cache |
| `grant` / `live` / `grants` / `roomGrants` / `expired` (内存) | 0 | 0 | 每条带 @ 的消息, 每次回帖算名字 | 估 (#1045) |
| 过滤器 `filter` (`ctx_filter` 主键) | 1 | 0 | 带过滤器的令牌每个请求 | 估 |
| 触发接力 `causeOf` / `noteCause` (`ctx_cause` 主键) | 1 / 1 | 0 / ≤1 | 每次回帖 / 每次送达 | 估 |
| 跨群读 `activeRooms` | 改前 Bg, 改后该令牌开着的转发 + 该令牌的群数 | 0 | 范围令牌每次跨群读 | 计划 cf-rows-bridge |
| 跨群读记录 `noteRead` / `reads` | 0 / ≤50 (索引 `(gid, task, at)`) | 2 / 0 | 每次跨群读 / 看执行记录 | 估 |
| 每群对话 `session` / `saveSession` (主键) | 1 / 1 | 0 / 1 | 每次桥接转发 / 新开对话 | 估 |
| 颁发 `add` | 0 | 4 (行 + hash 唯一索引 + uid 索引 + 快照) | 每次接入 | 估 |
| 改授权 `update` / `join` / `open` / `rekey` | 1 | 2 (行 + 快照; rekey 另 +2 hash 索引) | 改名, 第一次接入, 重置 | 估 |
| 吊销 `revoke` | 1 + 该令牌的触发行 | 4 + 触发行 (含快照) | 每次结束 | 估 |

### 桥接转发 (`ctx_bridge`, 一行一次 @ 转发)

| 点位 | 读 / 次 | 写 / 次 | 频次 / 天 | 依据 |
|---|---|---|---|---|
| 判坑位 `busyRooms` + 排队 `queued` (部分索引 `ctx_bridge_gopen`) | 改前 2Bg, 改后该令牌开着的转发 ×2 | 0 | 每次转发 | 计划 cf-rows-bridge |
| 记转发 `bridge` (upsert) | 1 | 约 5 到 6 (行 + mid, room, 两个开着的部分索引) | 每次转发 | 估 |
| 回调对上 `bridgeByMid` (索引 `(gateway, mid)`) | 1 | 0 | 每次回调, 进度, 盯梢 | 估 |
| `bridgeFirst` / `bridgeDone` / `bridgeSeen` / `bridgeEnd` (部分索引 `ctx_bridge_gopen`) | 改前 Bg, 改后该令牌开着的转发 | 改到的行 × 约 4 (状态换两个部分索引) | 每次回调与盯梢 | 计划 cf-rows-bridge |
| `bridgeAlive` (主键前缀 gid, 要碰已失败的行) | Bg | 改到的行 × 约 4 | 网关说还在跑时 | 估 |
| `bridgeDoing` (主键) | 1 | 1 | 每次上游动态 | 估 |
| 工作态 `bridgeRoom` | 本群开着的 + 近 33 分钟落定的 | 0 | 每次转发, 回调, 31 秒存活检查 | 计划 do-rows-1043 |
| 执行记录 `bridgeAt` (索引 `(room, at)`) | Rr | 0 | 点开回合卡的执行记录 | 估 |
| `bridgeBefore` / `bridgeLatest` / `bridgeOf` | ≤Bg / 1 / 1 | 0 | 补充判定 / 监控 / 每次转发 | 估 |

### 云 Agent 发送 (桥接走网关时每次一行)

| 点位 | 读 / 次 | 写 / 次 | 频次 / 天 | 依据 |
|---|---|---|---|---|
| 记发送 `recordSent` (upsert) | 1 | 3 (行 + 主键 + `(gateway, at)` 索引); 同 id 重发改 at 再 +2 | 每次桥接或派活发出 | 计划 cf-rows-bridge |
| 跟进闹钟 `fire()` → `following()` | 改前 S, 改后 Gw + F | 0 | 有在跟的发送时每分钟到每 5 分钟 | 计划 cf-rows-bridge |
| 最近 24 小时列表 `runs` | 改前该接入一周的发送, 改后 ≤50 | 0 | 打开接入页 | 计划 cf-rows-bridge |
| 回调去重 `claimDelivery` / `finishRun` / `sentOf` (主键) | 1 | 1 到 2 | 每次回调 | 估 |

### 每天一次

| 点位 | 读 | 写 | 依据 |
|---|---|---|---|
| 令牌清理 `prune`: 过期令牌, 已不在的令牌的触发, 转发, 对话, 跨群读 | G + 各表整表 (NOT IN 子查询) | 删掉的行 × (1 + 索引数) | 估 |
| 发送与投递清理 (`at < 一周前`) | S + 投递表整表 (一天一次, 可以接受) | 同上 | 估 |

## 其它模块

轮询与卡片删插 (服务端性能-归朴) 与其余模块按同样格式补在这里。
