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

主人定 (2026-12-26): "选并进卡 …: 首段插 1 行把位置定住, 定稿原地 UPDATE, 回执并进最终卡, 每回合群里 1 条、约 5,870 行/天。消息条数按最终回复 1 条算"。

| 一步 | 存哪 | ev 语句 | 计费行 (非议题群) |
| --- | --- | --- | --- |
| 开张 (首段之前的 "正在思考") | 主人 VPS (`store.vps.call` 命名空间 `cloud-agent.turns`) + DO 内存 + 临时帧 `turn` | 无 | 0 |
| 首段 (hook 第一次 `append`) | 插 ev 一行把位置定住: 同 id, 同去重键 `bridge:<起回合那条 seq>`, 同引用, 同议题, 同来源, 同路由与推送 (经 pipeline, ev 帧与 `onSaved` 同 core 首段); 卡的 seq 就是 core 首段删旧插新后卡的位置。VPS 与临时帧同时更新 (之后的帧带这一行的 seq) | `INSERT` 1 (只插, 不发 `DELETE`) | 5: 表, `id` 唯一索引, `ev_dedupe`, `ev_stream`, `sqlite_sequence` |
| 后续段 (`bridgeMore`), 动态, 附件, 人插的补充 | VPS + DO 内存 + 临时帧; ev 那一行不动 | 无 | 0 |
| 落定 | 原地写那一行 (pipeline `settle` → `EventStore.settleInPlace` → `store-rev.ts` `settleRow`, 记 rev, seq 不变), 正文是最终整张卡, 回执的 @ 带在它上面 (`mentions` + `data.rcpt`, 收件人与判据同 core 发回执那一刻); 再删 VPS 副本, 发 `turn_gone` | `UPDATE ev` 1 (+ `UPDATE sqlite_sequence` 1) | 3: 表, `ev_rev`, `sqlite_sequence` |
| 回执 | 并进上一步, 不另发 | 无 | 0 |
| 合计 | 群里这一回合 1 条消息 | INSERT 1, DELETE 0, UPDATE 1 | 8 (议题里 9: 插入多 `ev_topic` + `ev_grp_topic`, 少 `ev_stream`) |

- 拆出 `#2..` (一张装满 `MAX_CARD_BYTES` 另起) 的长回合: 拆出的卡进行中只在 VPS (临时帧画在最后), 落定时各只插 1 行 (状态已是落定, 不再 UPDATE); 每多一张多 INSERT 1 (5 行)。2 张的回合: INSERT 2, DELETE 0, UPDATE 1 = 13 行 (core 同样 2 张: 开张 5 + 首段 9 + `#2` 5 + 两张落定 6 + 回执 5 = 30)。
- 定稿到回执一段 (#1861, `CtxService.bridgeEnd` 包在 `store.settleBatch` 里): 回执要换新 seq 顶到最新 (#1784) 时, 定稿那次原地 `UPDATE ev` 只记内存 (读与实时帧照旧是落定版), 被回执的删旧插新整条盖掉就不进库; 人起的回合没有回执, 段末按同一个 rev 照写。
- 刷新: `GET /api/v1/chats/{channel}/turns` 回这个群进行中的卡; 长连接连上时服务端紧跟在线状态补每个有进行中卡的群一帧 `turn` (`full`)。DO 醒来第一次用到时从 VPS 整份拉回 (`list`), 超过 24 小时没更新的删掉。
- 客户端 (Web `client/web/src/core/live-turns-model.ts` `liveMerge`, 协议 `liveTurnsMerge`): 已加载的消息里有同 key (`<来源 id>|<dedupeKey>`) 或同 id 的那一行, 临时卡原地盖在它上面 (同 seq, 同位置, 首段之后进来的消息照旧在它后面); 那一行已落定 (带 rev 或卡不在进行中) 或撤回时以 ev 为准; 还没有那一行的 (首段之前的开张卡, 拆出的 `#2`) 画在群流 (或议题) 最后。
- VPS 没接或连不上: 新回合照 core 写 ev; 进行中掉线的那一回合整份退回 ev: 首段插过的那一行原地写进最新版 (`durable`, 不删不插), 还不在 ev 的照 core 写 (插), 临时卡撤掉, 段落不丢; 退回后这一回合就是 core (回执单发)。

## 不变的

- 进度卡冷唤醒 (#1350 #1367): 醒来从 VPS 拉回的卡标 `lost` (不是本实例写的), 落定前与回收后第一轮照旧按网关会话重建 (`cloud-agent/turn-rebuild.ts`), 重建的写法也经切点 `agent.turn.store`。
- `server/src/store-rev.ts` 与 `ev_rev`: 没改。插件落定与 core 落定走同一个原地写 (`settleInPlace`), 客户端按 `evCursor` = max(seq, rev) 补拉。
- 位置: 卡停在首段那一刻 (同 core); 回合进行中有人插话, 插话在卡后面, 落定后卡不挪 (测试 `位置同 core`)。
- 推送: 回合卡的路由只走长连接 (`hintRoute("room")` / `"quiet"`), 不走厂商推送, 两条路径厂商推送都是 0。首段那一下 ev 帧与 `onSaved` 各 1 次 (同 core 首段); 回执的 @ 在落定那一刻随这一行到起回合的人 (ev 帧 1 次, `onSaved` 的 @ 触发 1 次; 安卓 `MessageDb.insert` 把同 id 同 seq 从进行中变落定当新消息提醒一次, 同 core 原地落定), 测试 `server/test/turn-offload.test.ts` 逐项对照。
- 卡怎么画: 两端照旧用回合卡的件 (Web `MessageItem` → `TurnCardView`, 切点 `ui.message.card`)。

## 变了的 (主人定的口径带来的)

- 群里这一回合从 "回合卡 + 一条回执" 两条变成一条: 回执是过程状态, 它的 @ 并进落定那一下。收件人, 时刻, 通道不变; 回执正文 (`已完成 · 用时 N 分` 与最后一段) 不再单独成条, 通知正文是回合卡的正文。
- 回合进行中, 外接令牌读群 (`ctx read`) 与 ev 补拉看到的是首段那一版 (之后的段在 VPS); 落定后是最终版。
- 并进上一回合 (#827) 的后续 @ 的回执, 收件人与落定那条带的不同时照旧单发 (多 1 行插入)。

## 切点

| 切点 | 入参 | 结果 | `core:` |
| --- | --- | --- | --- |
| `agent.turn.load` | `{ grant, room, sid, key }` | `{ cards: TurnSlot[] }` | 按去重键从 ev 读 (`ctx/send.ts` `turnSlots`) |
| `agent.turn.store` | `{ grant, room, key, source, writes: TurnWrite[], ref, durable, settle }` | `{ stored }` | 经 pipeline 按去重键写 ev (`ctx/send.ts` `writeTurn`) |
| `agent.turn.replay` | `{ uid, room? }` | `{ turns: LiveTurn[] }` | 空 |
| `agent.turn.receipt.post` | `{ grant, channel, seq, state, to, text }` | `{ posted }` | 回执并进落定的回合卡, 没有卡才单发 (`ctx/receipt.ts` `postReceipt`, #1784) |

云 Agent 插件 (`server/src/cloud-agent/turn-live.ts`) 在四个点上各一层; 存储走已有的 `store.vps.call` (hxoa 插件那层转 hxoad pstore)。Web 端: `client/web/src/core/live-turns.ts` (帧与刷新), 纯逻辑 `live-turns-model.ts` (自测 `live-turns.check.ts`)。

## 额度

按主人给的满载口径: 云 Agent 回合约 16,152 行写 / 天, core 每回合 22 行 (开张 5 + 首段 9 + 落定 3 + 回执 5), 即 16,152 / 22 ≈ 734.2 回合 / 天。

- 改后每回合 8 行 (首段 INSERT 5 + 落定 UPDATE 3): 734.2 × 8 ≈ 5,873 行 / 天 (主人估 ≈ 5,870), 每天少 ≈ 10,279 行 (−63.6%)。
- 语句: core INSERT 3 / DELETE 3 (删 1 行) / UPDATE 1; 插件 INSERT 1 / DELETE 0 / UPDATE 1 (另各有落定记 rev 的 `UPDATE sqlite_sequence` 1)。
- 每回合多几次 VPS 写 (每一步一次 `put`, 落定一次 `delete`), 是 DO 的子请求, 不算 Worker / DO 请求, 不占 SQLite 行。

## 网关逐条回调在 Worker 转 hxoad (#1882)

hxoad 已在盯的桥接回合 (#1407 交接后, 盯梢行有 `vps`), 网关首条之后的非 final 回调不再进主 DO:

- 主 Hub 处理回调后, 若 Worker 在请求头 `X-Aioa-Hook-Vps: 1` 问了, 回包头带 `{ replyTo, watch, base, until }` (只读盯梢内存表与 hxoa 接入地址, `server/src/cloud-agent/hook-kind.ts`); Worker 入口剥掉外部带来的同名头, 回给网关前也剥掉。
- Worker (`server/src/cloud-agent/hook-worker.ts`, 挂在 `bus/worker-hub.ts` `toHub` 链) 实例内存记 (网关, replyTo) → hxoad; 记着、`until` 没过、回调是 `message.completed` 成功且 `final=false` 不是 `via=hxoad` 时, 原样转 `POST {base}/v1/aioa/watch/nudge?gw&watch`, 2 秒内 2xx 就回网关 200。
- hxoad (`internal/server/watch_nudge.go`, v2.31.31 起) 用盯梢里的回调密钥按网关规则验签、按投递去重, 立刻取一轮, 变了照原逻辑带原文回调主 Hub 一次。
- 其余照原路进主 DO: 首条, `final=true`, `error` / `interrupted`, `run.started` / `run.failed`, hxoad 自己的回调, Worker 没记着 (换了实例), hxoad 回非 2xx 或超时。
- 不改回调处理里的任何写, 不加轮询或定时器, 回合卡内容与接上时机不变 (网关一回调 hxoad 就去取)。
- 计量: 回调入口名按种类加后缀 (`· 运行` `· 首条` `· 后续` `· 后续在盯` `· 定稿` `· 出错` `· 非桥接`), 转走的不再出现在主 DO; hxoad `GET /v1/admin/watch` 的 `nudge` 计数是转走了多少。
