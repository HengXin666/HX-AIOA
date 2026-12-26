# 回合过程状态存插件后端 (#22166)

主人原话 (2026-12-25): "回合的过程状态 (开张卡, 段落, 盯梢, 回执) 存插件自己的后端 (VPS), 实时显示走 WS 临时帧不落库; 客户端刷新或 DO 醒来时从插件后端拉进行中的回合, 补回「正在…」卡, 刷新后看得到这个行为不能丢。CF ev 每回合最多留 1 行最终回复, 它算群里一条原生消息。回合存储与回放挂具名切点, core: 实现就是现在的落 ev, 纯 CF 部署行为不变。"

## 现在 (core, 纯 CF 部署, 不变)

群里 @ 一个桥接云 Agent, 一回合在 `ev` 里写 (#1350 #1463 #1209):

| 一步 | 语句 | 计费行 (非议题群) |
| --- | --- | --- |
| 开张 (回调前的动态 "正在思考") | `DELETE FROM ev WHERE id` (删 0 行) + `INSERT INTO ev` | 5: 表, `id` 唯一索引, `ev_dedupe`, `ev_stream`, `sqlite_sequence` |
| 首段正文 (删卡重插换新 seq, 推送) | `DELETE` (删 1 行) + `INSERT` | 4 + 5 = 9 |
| 后续段, 动态 | 只发实时帧 (DO 内存) | 0 |
| 落定 (原地写, 记 rev) | `UPDATE` | 3: 表, `ev_rev`, `sqlite_sequence` |
| 回执 (@ 回起回合的人) | `DELETE` (删 0 行) + `INSERT` | 5 |
| 合计 | INSERT 3, DELETE 语句 3 (删 1 行), UPDATE 1 | 22 (议题里的回合 26: 多 `ev_topic` / `ev_grp_topic` 各 1) |

## 改后 (云 Agent 插件, 主人 VPS 在时)

- 进行中的卡 (开张, 段落, 动态, 人插的补充) 存主人 VPS 的插件派生态存储: 切点 `store.vps.call`, 命名空间 `cloud-agent.turns` (同 #1439 #1441: hxoa 插件转主人那台 hxoad 的 pstore), 键 `<群>␟<来源 id>␟<去重键>`, 值是这张卡此刻的消息 (seq 为 0) 与更新时间; DO 内存留一份。
- 实时只发临时帧 `turn` (协议 `protocol/src/v1/live-turn.ts`, 没有 seq, 不落库, 不按游标补拉), 收件人同这条消息的 ev 帧 (`Sockets.toEvAudience`)。
- 刷新: `GET /api/v1/chats/{channel}/turns` 回这个群进行中的卡; 长连接连上时服务端紧跟在线状态补每个有进行中卡的群一帧 `turn` (`full`)。DO 醒来第一次用到时从 VPS 整份拉回 (`list`), 超过 24 小时没更新的删掉。
- 落定: 整回合写进 ev, 一张卡一行, 只 `INSERT` (库里本来没有, 不发 `DELETE`), 同 id 同去重键同引用同议题同路由; 回执的 @ 直接带在第一张上 (`mentions` + `data.rcpt`), 不另发一条。之后删 VPS 副本, 发 `turn_gone`。
- 合计: INSERT 1, DELETE 0, 计费 5 行 (议题里 6)。
- VPS 没接或连不上: 新回合照 core 写 ev; 进行中掉线的那一回合整份退回 ev (当场 `INSERT`), 临时卡撤掉, 段落不丢。

## 不变的

- 进度卡冷唤醒 (#1350 #1367): 醒来从 VPS 拉回的卡标 `lost` (不是本实例写的), 落定前与回收后第一轮照旧按网关会话重建 (`cloud-agent/turn-rebuild.ts`), 重建的写法也经切点 `agent.turn.store`。
- `server/src/store-rev.ts` 与 `ev_rev`: 没改。core 落定照旧原地写记 rev; 插件落定是新插的一行, 不带 rev, 按 seq 补拉。
- 推送: 回合卡与回执的路由都只走长连接 (`hintRoute("room")` / `"quiet"`), 不走厂商推送, 两条路径厂商推送都是 0。回执的 @ 在落定那一刻随一条新消息到起回合的人 (同 core: ev 帧 1 次, `onSaved` 的 @ 触发 1 次, 安卓按新消息提醒), 测试 `server/test/turn-offload.test.ts` 逐项对照。
- 卡怎么画: 两端照旧用回合卡的件 (Web `MessageItem` → `TurnCardView`, 切点 `ui.message.card`), 临时卡画在群流 (或议题) 最后, 落定那条到了以它为准 (协议 `liveTurnsShown`)。

## 变了的 (主人定的口径带来的)

- 群里这一回合从 "回合卡 + 一条回执" 两条变成一条: 回执是过程状态, 它的 @ 并进落定那条。收件人, 时刻, 通道不变; 回执正文 (`已完成 · 用时 N 分` 与最后一段) 不再单独成条, 通知正文是回合卡的正文。
- 落定那条是新插的, 在群流最后 (原来回执的位置); 回合进行中有人插话时, 原来卡停在首段那一刻的位置, 现在临时卡与落定那条都在最后。
- 回合进行中, 外接令牌读群 (`ctx read`) 看不到进行中的卡 (它不在 ev); 落定后照常。
- 并进上一回合 (#827) 的后续 @ 的回执, 收件人与落定那条带的不同时照旧单发 (多 1 行插入)。

## 切点

| 切点 | 入参 | 结果 | `core:` |
| --- | --- | --- | --- |
| `agent.turn.load` | `{ grant, room, sid, key }` | `{ cards: TurnSlot[] }` | 按去重键从 ev 读 (`ctx/send.ts` `turnSlots`) |
| `agent.turn.store` | `{ grant, room, key, source, writes: TurnWrite[], ref, durable, settle }` | `{ stored }` | 经 pipeline 按去重键写 ev (`ctx/send.ts` `writeTurn`) |
| `agent.turn.replay` | `{ uid, room? }` | `{ turns: LiveTurn[] }` | 空 |
| `agent.turn.receipt.post` | `{ grant, channel, seq, state, to, text }` | `{ posted }` | 单发一条回执消息 (`ctx/receipt.ts` `postReceipt`) |

云 Agent 插件 (`server/src/cloud-agent/turn-live.ts`) 在四个点上各一层; 存储走已有的 `store.vps.call` (hxoa 插件那层转 hxoad pstore)。Web 端: `client/web/src/core/live-turns.ts` (帧与刷新), 纯逻辑 `live-turns-model.ts` (自测 `live-turns.check.ts`)。

## 额度

见 PR 的 `## CF 额度评审`。按主人给的满载口径 (云 Agent 回合约 16,152 行写 / 天, 每回合 22 行, 约 734 回合): 改后每回合 5 行, 约 3,670 行 / 天; 每回合多 1 次 VPS 写 (每一步一次 `put`, 落定一次 `delete`), 是 DO 的子请求, 不算 Worker / DO 请求, 不占 SQLite 行。
