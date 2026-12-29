# 监听与巡检读的 VPS 读副本 (#1409, #1405 P1)

Agent 的监听 (`hxaioa ctx listen` / `ctx watch` / `ctx await`) 与巡检读 (看板, 议题列表, 单个议题, bridges, 群尾巴, 搜索, 后三样 #21337; ctx/me, 群议题 #22727; 回合结果, 引用链, 合并转发 #1744) 默认读 VPS 上 hxoad 的本地副本, 不再每次请求 CF Hub DO。CF 只做写, 鉴权, 范围过滤, 与一条推给 hxoad 的休眠 WS。协议类型在 `protocol/src/v1/ctx-relay.ts`。

## 直连谁

- `GET /api/v1/ctx/relay` (任何权限的外接令牌), 切点 `ctx.relay.hosts`, core: 颁发人推送已登记总览公钥的 hxoad 接入 (同总览直连的主机口径)。回 `CtxRelayReply { hosts: [{ name, base }], ttlS }`, 只读内存, 不读行。副本答不了的不给 (#1730): 令牌没有 `read` 回空; 没有 `listen` 只给最近一次心跳报的版本不低于 `HXOA_RELAY_RO_SINCE` 的 hxoad; 这次服务启动后还没收到某台的心跳时那台不给, 那台读副本 WS 开着 (Hub 刚醒, 心跳马上到) 时 `ttlS` 回 600 让 CLI 早点再问; WS 没开 (离线的机器) 不缩短缓存期 (#23241)。 登录时 `GET /ctx/me?relay=1` 顺带回同一份 (#1923), 新配置档登录后不再单独问这一次。
- CLI 存在本档 ctx.json 的 `relay` (`{ hosts, at, ttlS, miss?, skip? }`), 过期 (`ttlS`, 默认 1 天) 或所有主机都连不上才再问; 空主机就全走 CF。连上了但答 `relay_down` / `relay_unauthorized` 的主机没变, 不重问, 记进 `skip` 一段时间不试 (跨进程; `relay_down` 60 秒, `relay_unauthorized` 10 分钟), 其间读直接走 CF, 回落原因记 `backoff` (#1678)。

## Hub → hxoad: relay 流连接

- hxoad 对每把在用令牌开一条 `GET /api/v1/ctx/stream?relay=1[&cursor=n]` WS, 鉴权就是这把令牌 (`Authorization: Bearer hxc_...`), 要 `read` 与 `listen` 权限; 不带 Upgrade 回 400。没有 `listen` 的令牌 (#1730) 在 hxoad 多带 `ro=1` 时也放行: 不打 listen 预设标签, 不收 `ctx_trigger`, hello 带 `listen: false`, 只收流 (同普通 `/ctx/stream`, 只要 `read`) 与 dirty 帧; 不带 `ro=1` 照旧 403 (旧 hxoad 不认 `listen: false`)。休眠 API, 心跳发 `PING_TEXT` 由 auto-response 回, 不唤醒 DO。
- 帧 (都已按令牌范围, 读防护, 议题, `ctx.stream.match` / `agent.trigger.fire` 过滤):
  - `ctx_stream_hello { cursor, head, filter, heartbeatS, ask, relay: true, matchCore, listen? }`: `listen: false` 时副本的 `/ctx/listen` 回带副本头的 404 `relay_not_found`, CLI 当次回落 CF (由 CF 照旧回 403 缺少 listen 权限); `matchCore` 为真时切点 `ctx.stream.match` 对这把令牌只有 core (协议 `ctxStreamMatches`), 副本可照它答带过滤的流 (#21337)
  - `ctx_stream { events, cursor, head, gap?, more? }`: 令牌可读的所有群的新消息 (群尾巴), 连上先从 cursor 补发。不进这把令牌流的一条 (别的群, 看不到的议题) 推空批 `events: []`, `cursor` 是这一条的游标 (#1897): 副本流游标因此等于 Hub 全局头, `ctx/me` 与群尾巴 json 命中时 `head` 补成它, 与直读相同; 连上补发的一段全被过滤时也推一帧空批 (游标到全局头), 只订操作状态 / 回复到的令牌同样推; 旧副本只推进流游标。
  - `ctx_trigger { packet, text }`: listen 预设的触发 (同 `/ctx/listen`), `text` 是服务端渲染好的全文文本触发包; 连上先补发 cursor 之后积压的 (最多 `CTX_WS_BACKLOG`)。
  - `ctx_op { event }`, `ctx_ask { event }`: 同普通流。
  - `ctx_relay_dirty { what: "pdata" | "topics" | "room", room?, seq?, topic?, ts }`: 插件数据 (看板在待办插件里) / 议题 / 已有消息的正文 (改消息, 议题卡原地换内容) 变了。表情, 投票, 钉与回合临时帧不改外接读到的内容 (`CtxMsg` 与议题页里没有它们), 不推 (#1680)。
    外接读到的一条变了而流里不会再推它时同样推 `room` 带 `seq` (#1794 群尾巴收尾, `server/src/store-pending.ts` `touchedOf`): 进度卡同状态走一步与进行中的卡走一步 (只留内存, 读时盖上), 要持久的一步原地写, 补字段 (`fill`), 落定 (原地写记 rev, 流事件的 cursor 是旧 seq, 副本按游标丢掉) — 按 `ctxFromEnvelope` 归一后 (加群, 议题, 引用与合并转发的原消息号) 和上一版比, 只改了 `ts` 也算; 换新 seq 的覆盖 (换状态, 首段重插) 推旧号 (旧号还在副本窗口里)。不走 pipeline 的改写 (撤回 / 删除换墓碑, 手动收起, 撤通知, 清空记录, 删群, 群改名, 改昵称) 推这个群不带 seq 的 `room`, 都是人手操作。出站帧, 不读行。
  - `ctx_relay_dirty { what: "me", ts }` (群议题 #22727): ctx/me 取自的数据变了: 令牌行里进 ctx/me 的字段 (名字, 范围, 权限, 触发, 到期; 只改最近使用等不推), 直授工作区, 连接令牌 (只推给那把令牌的副本), 工作区映射 (影响哪些令牌算不清, 推给全部副本)。
  - `ctx_relay_dirty { what: "turn", room, seq, ts }` (#1744): 读得到的群里多了一条回复 (进不进这把令牌的流都推, 回合结果不受议题范围限制), `seq` 是它回复的那条; 出站帧, 不读行。旧副本不认 `turn`, 不作废任何东西 (它也不存回合结果)。
  - 精确失效字段 (#1680, 可选; 旧副本不认, 照整群作废): `room` 带 `seq` (正文改了的那条), `topic` (它所在的议题, 群流里的没有; 新字段不能和 hxoad 帧里已有的键同名换类型, 如 `text` 是触发帧的字符串, 否则旧版整帧解析失败); `topics` 带 `topic` 表示只改了这一个议题 (改卡, 改状态), 不带是群里多了或少了议题 (开议题)。
- 副本按精确失效字段作废 (#1680, hxoad 开关 `HXOAD_RELAY_PRECISE=0` 回到整群作废): `room` 带 `seq` 时, 议题里的消息 (带 `topic`) 只作废那个议题的页 (群尾巴与搜索都不扫议题里的消息); 群流里的作废那个群的群尾巴, seq 等于议题 id 的议题页 (议题卡), 以及扫描里有这个群的搜索 (Lanes 里没有这个群的不动, 没有 Lanes 的照旧作废)。不带 `seq` 照旧 (群尾巴, 群内全部议题页, 全部搜索)。`topics` 带 `topic` 只作废那个群的议题列表与这个议题的页; 不带照旧。重连照旧全部作废 (断线期间的 dirty 帧不补发)。 有页模型的页 (第三片起) 只在这条属于这一页时作废: 窗口里有它, 或窗口里有引用它的 / 有合并转发 (摘要可能按原消息重算); Hub 页模型带 `snap: true` (令牌没有过滤规则, 引用与转发摘要是消息里的快照, 读时不按原消息重算) 时只看窗口成员, 议题页有页模型时议题里窗口外的改动也不作废 (#1794, 改卡与改消息原来让引用它的群尾巴整页作废)。旧 Hub 不给 `snap`, 副本照旧。
- 关闭码 4401: 令牌吊销或过期, hxoad 丢掉这把令牌的全部副本。
- 只交给读副本的触发: Hub 记因果与已送达, 不亮 "处理中" (Agent 取走后 `--exec` 自己报)。

## hxoad → CLI: 同形只读接口

路径 = Hub 路径把 `/api/v1` 换成 `/v1/aioa` (`ctxRelayPath`), 查询参数与回应与 Hub 相同; 请求头带同一把 `Authorization: Bearer hxc_...`, hxoad 用它开上游连接 (CF 鉴权), 不自己判权限。回应带 `X-Aioa-Relay: hit|miss`。

| 端点 | 副本怎么答 |
| --- | --- |
| `GET /v1/aioa/ctx/listen?cursor&wait&format` | 触发环里 cursor 之后第一条; 没有就挂起到 wait 秒 (0 到 55, 不给按 55, #2003; 触发一到即回; 上游连上过又断着时最多等 25 秒回 relay_down, 不随 wait 拉长), 回 204 / `{idle, cursor}`; 文本模式回 `text` 并带 `X-Ctx-Cursor` `X-Ctx-Room` (`X-Ctx-Gap`) |
| `GET /v1/aioa/ctx/stream?cursor&wait[&room&topic&from&kind&mention&limit]` | 消息环里 cursor 之后的批 `{events, cursor, head}`; 没有就挂起。带过滤 (#21337) 只在 hello 的 `matchCore` 为真时照 `ctxStreamMatches` 答, 过滤掉的也算扫过, 批游标跟上; `agent` 只收窄操作状态, 不影响消息 |
| `GET /v1/aioa/ctx/board` `topics?room=` `bridges` `messages?room=` | 第一次去 Hub 取 (miss) 存起, 之后命中; `room` 的消息 (流里那个群有新消息), `ctx_relay_dirty` 与 `ctx_op` (bridges) 作废 (带 seq / topic 时只作废装着它的, #1680); 最长存 10 分钟 |
| `GET /v1/aioa/ctx/me` (群议题 #22727) | 第一次去 Hub 取 (miss) 存起, 之后命中; 命中时 `head` 补成 max(存的, 流游标, 触发游标), 其余字节原样。Hub 写到 ctx/me 取自的表 (令牌行 `ctx_grant`, 直授工作区, 映射, 连接令牌) 时推 `ctx_relay_dirty me`, `scope` 与重连也作废; 最长存 10 分钟。旧 hxoad 没有这个接口回带副本头的 404 `relay_not_found`, CLI 只这一次回落 CF, 不记 miss 不跳过这台 |
| `GET /v1/aioa/ctx/turn/<n>` `thread/<n>` `bundle/<n>` (#1744) | 同上存 Hub 的回应; Hub 回应头 `X-Ctx-Room` 给所在的群, 只在这把令牌此刻没有任务群时给 (有任务群时读防护随任务群变, 命中还要记跨群读, 副本不存)。作废: 回合结果 (`turn`) 按 `ctx_relay_dirty turn` (那一回合起点收到回复), 那个群的 `room` 与 `ctx_op`; 引用链 (`thread`) 按那个群的新消息, `row`, `room` 与 seq 等于根的 `turn`; 合并转发 (`bundle`) 按任何群的 `room` (原消息可在别的群); 三者都随 `tasks` `scope` `me` 与重连作废, 最长存 10 分钟。旧 hxoad 没有这几个接口回带副本头的 404 `relay_not_found`, CLI 只这一次回落 CF |
| `GET /v1/aioa/ctx/topics/<n>` (#21337) | 同上存 Hub 的回应; Hub 回应头 `X-Ctx-Room` 给议题所在的群 (有任务群时不给, 副本不存)。这个议题自己的新消息, 那个群的 `ctx_relay_dirty` topics / room 作废; 群流里别的消息不作废 |
| `GET /v1/aioa/ctx/search?q&room&from&has&after&before&limit` (#21337) | 先按令牌每分钟 10 次限速 (同 CF `ctx.allow`, 命中也计, 超了回同样的 429); 再同上存 Hub 的回应。Hub 回应头 `X-Ctx-Search-Scan: end=limit\|floor\|budget; read=n; oldest=ms; scoped=0\|1`, scoped=1 (有任务群或只读议题, 读防护与执行记录随任务变) 不存。新消息作废规则见下 |

搜索缓存作废 (#21337, #1529; 副本不自己搜, 只判 CF 现在搜会不会和存的不一样, 判不了就作废):
- 回应头: `X-Ctx-Search-Scan: end; read; oldest; scoped; until` (scoped=1 只读议题或指定 task, 不存; until = 有任务群时最早一个到期的毫秒, 0 = 没有), `X-Ctx-Search-Lanes: 群:取出条数:读的行数:标记,...` (x 群读完, f 读到 30 天外停, l 最后一条命中所在; 超过 400 个群不给, 不存), `X-Ctx-Search-Notes: 群,...` (命中所在而不是任务群的群)。
- 议题里的消息不在群流 (search 只扫 `topic IS NULL`), 不作废; 不在 Lanes 里的群 (room 条件外) 不作废。
- 群消息: 一定不命中 (纯文本, `seq == cursor`, 正文缺 q 的某个正向词或发送者不在 from 里) 且照 search.ts 分页 (10 起翻倍到 200) 算出各群多读的行合计 ≤ 2,000 时保留, 否则作废。新消息都比原来的新, 归并时先取出, 每群取出 popped + k 条; 群读完的多读 k 行, 其余读到覆盖它的那一页 (不是最后一条命中所在、也没读到 30 天外的群, 恰好取完一页还会补下一页)。
- `ctx_relay_dirty me` 只作废 ctx/me, 不动搜索。
- `ctx_relay_dirty row` (读得到的群里一条不进流的群消息) 按群计入 k; `tasks` (这把令牌的任务群可能变了: 转发行写入, 触发落库) 作废全部搜索; `scope` (读得到的群变了, 读不出群集合或一次变了超过 20 个群时才推) 作废全部缓存; 变的群不多时 Hub 改推每个变了的群一对 `room` + `topics` (不带 seq, #1794), 只作废那个群的群尾巴, 议题页, 议题列表, 碰到它的单条回应与全部搜索, 别的群的页与 ctx/me, bridges, 看板留着; `room` 作废全部搜索; until 到期、最早命中过了 30 天、10 分钟、重连都作废。
- 有 Notes 的搜索命中时, 副本经 relay WS 上行 `{"t":"ctx_relay_read","what":"search","q","rooms"}`, CF 按此刻的任务群给每个任务群记一行跨群读 (同直接搜索的执行记录; 只认令牌读得到的群, 最多 50 个); 上行不了当 miss (`miss_down`) 去 CF。
- 命中原样给回 Hub 回应的 `X-Ctx-Cursor` `X-Ctx-Gap` `X-Ctx-Room` 与上面三个头。

单个议题, 议题列表与群尾巴有任务群时 (#1557): 回应加 `X-Ctx-Read-Until` (最早一个任务群到期的毫秒) 与 `X-Ctx-Read-Notes` (读的群不是任务群时给它, encodeURIComponent); 单个议题照给 `X-Ctx-Room`。副本照存, 到期作废; 命中带 Notes 的缓存经 relay WS 上行 `{"t":"ctx_relay_read","what":"topic"|"messages","q":"","rooms":[群]}`, CF 照记 "读议题" / "读消息", 上行不了当 miss。CF 只在这把令牌的任务群真变了 (和上次推的比) 时推 `ctx_relay_dirty tasks`, 副本作废议题页, 议题列表, 群尾巴与搜索。

回落原因 (#21337): CLI 读副本答不了改走 CF 时带 `X-Aioa-Relay-Fallback: <原因>` (副本回的 code, 如 relay_stale relay_cut relay_filter relay_down; 或 timeout unreachable backoff relay_not_found); 副本自己去 Hub 取数带 `miss_<原因>`, User-Agent `hxoad-relay/<版本>`; 原因细分到哪一类 (#1794): `new` (这条键第一次), `boot` (这把令牌的副本建好 2 分钟内的第一次, 多是 hxoad 重启或新令牌), `lost` (上次取回时取数期间来了命中这条的作废, 没存), `err` (上次 Hub 回的不是 200, 不存), `expired`, `scoped`, `down`, `dirty_msg` (新消息), `dirty_op` (ctx_op), `dirty_hello` (重连整份作废), `dirty_<what>` (`ctx_relay_dirty` 的 what: room topics me tasks scope pdata row turn, 认不出记 other), `dirty_many` (在途期间作废太多合成一条)。取数期间只有命中这条键的作废才让结果不存 (#1794; 原来任何帧都让在途结果作废, 下一次照旧回落)。CF 把它记进入口计量, `hxaioa ctx cf --entry <关键词>` 里是 `· 回落 <原因>` 与 `· 副本`。`ctx await` (不要操作状态帧的 `streamWait`) 有副本时先长轮询副本, 副本答不了改开 CF 的 WS, 不变成 CF 长轮询。

`ctx await` 用 `hxaioa ctx login` 存进本档的令牌 id 认 "自己发的", 不再每次问 ctx/me (环境变量 `AIOA_CTX_TOKEN` 换了令牌时照旧问); `ctx login` 本身直问 CF (新令牌或新服务地址, 本档旧的副本主机不一定对得上)。

副本答不了时回落: 404 (不带副本头: 这台没有副本接口, CLI 6 小时不再试; 带副本头且 code 为 `relay_not_found`: 这台没有这一个接口, 只这一次回落), 409 (游标早于副本起点, 或 listen 带了 `max_chars`, 或流带过滤而 `matchCore` 不为真 `relay_cut`, 过滤参数副本判不了 `relay_filter`), 503 (上游从没连上过且 4 秒内连不上; 连上过又断 (Hub 部署, DO 重启) 时 hxoad 在重连: 普通读等它最多 10 秒, listen / stream / ops / ask 等待在这次请求的 wait 窗口里等它连上, 连上后照常答 (触发与流事件按游标续上, ops / ask 代号变了照下文), 窗口到了还没连上才 503, 不把断线期间说成没有; #1867, 原来一断就 503, CLI 把这台记 skip 10 分钟全走 CF), 401 (上游说令牌失效, 原样)。CLI 遇到 404/409/503/超时/连不上当次改走 CF 现有接口, 行为不变; 写操作一律走 CF。CLI 把答 503 `relay_down` / 401 `relay_unauthorized` 的这台记进本档 `relay.skip` (跨进程); 本档同时记每台最近一次答成的时刻 `relay.ok` (每台每分钟最多写一次), 答 `relay_down` 的只跳 60 秒 (#1922 答成过的, #2054 起没答成过的也是; 原来没答成过的跳 10 分钟, 其间读全进主 Hub), `relay_unauthorized` 跳 10 分钟; 读副本超时 (连上了答得慢, #23241) 同 `relay_down` 记 skip 60 秒, 不作废本档重问直连谁, 只有连不上才作废; 跳过期间回落带 `backoff`。

## 边界

- 不在 VPS 做鉴权决定, 副本只存这把令牌范围内的帧; 不改消息存储; 不改 Web/安卓长连接; 不新增 CF 轮询 (副本的取数只在 CLI 读且缓存已作废时发生)。
- 推送延迟: Hub 落库即推帧, hxoad 长轮询即醒, 仍 ≤3 秒。
- 回落的搜索在 CF 的读行 (#1606, #1687): Hub 记着每群扫过的群流段 (`server/src/store-rev.ts` `ScanRuns`), 再搜只读段外新来的行; 段按群存进边缘缓存 (`server/src/store-runs.ts`, Cache API, 同 ev 尾巴快照, 不占 DO 行读写), 冷实例搜一个群前先接上。段在内存时写入在段上改并回存; 不在内存时经同一条队列改边缘那份 (接段期间有这种改写就不接); 开张卡落定 (按预留的旧号插行) 按号插进段与边缘那份, 清墓碑只摘掉被清的行 (一次超过 200 行才换代号) (#1794); 清群只作废那个群; 尾巴快照对不上换代号, 旧段全部不认。议题卡叠加 (#1622) 按议题查卡只走 `topic_card` 部分索引 (`card IS NOT NULL`), 没改过或结过的卡查不到行, 不再每张卡读一行议题 (#1794)。回应与不用段时逐条相同, 读副本的缓存与作废规则不变。
- 回落的单个议题, 议题列表, 群尾巴与 bridges 在 CF 的读行 (#1741): 读防护按令牌触发 seq 取的时刻经 `EvStore.tsAt` 记住 (普通消息, 同 id 的写作废, 清群与清墓碑全丢); 群流与议题最新一页记在 `EventStore` 内存 (`store-rev.ts` `PageMemo`, 新入库追加, 覆盖, 原地改, 插旧号只作废那一页); 冷唤醒拉回桥接叠层不再作废各令牌最近一回合与它的边缘底, 改旧落定行只换那一把令牌。回应与不记时逐条相同, 读副本作废规则不变。

## 按页增量 (#1794)

议题详情 (`/ctx/topics/:n` 不带 before) 与群尾巴 (`/ctx/messages` 最新一页, 不带 anchor / before / after) 的文本读, hxoad 去 Hub 取时改带 `format=json&relay_model=1` (只在 hello 带 `model: true` 且 `matchCore` 时)。Hub 回应多带 `relay` (`CtxRelayModel`): `window` (这一页取到的每条 envelope 的 seq, 看得到的带原始消息 `m`, 同读接口归一, 未去重名未截断), `limit`, `maxChars`, `budget`, `tz` (不给是默认 480), `prefix` (议题页的卡片加换行, 群尾巴为空), `text` (与文本格式逐字节相同的正文), `cursor` (省略更早时的续读游标)。给不了页模型 (带 anchor 等) 时照文本格式回。

议题范围令牌 (#844, 范围是单群加议题) 读群尾巴, Hub 读的是它读得到的议题里最近 limit 条 (`topicsBefore`), 不是群流。第四片起 hxoad 带 `relay_model=2` (只带 1 的旧 hxoad 照旧拿文本): 这种页也给 `relay`, 另带 `topics` (读得到的议题 id); hxoad 只按这些议题的流事件补页, 不带 topic 的 row 帧 (群流里的) 不占窗口; 议题范围变了 (议题删了, 切点 `agent.topic.reach` 改了, 收进来的条数变了) 由订阅重算时推那个群的 `room` + `topics` 作废。议题范围的 anchor 读 (anchor 及之前最近 `before ?? limit` 条) 也从窗口切。

议题详情的 json 读 (`--json`, 最新一页) 也带 `relay_model=2` 去取: 回应去掉最后一个键 `relay` 就是同形状的 json 回应 (`server/test/ctx-relay.test.ts` 断言), hxoad 原样回给 CLI 并留着页模型; 文本读与 json 读互相答, 但 json 只在页没补过时 (议题里没来新消息; 条数, 最近时刻与参与者副本算不了) 且同 limit 同 max_chars 时答, 补过页后 json 读回 Hub。群尾巴的 json 读 (最新一页) 同样带 `relay_model=2` 去取并存页模型 (#1897): 议题里一条原地改 (`room` 带 seq 与 topic) 只在窗口里有它时作废, 补页与 row 挪窗口后 json 读回 Hub, 命中时 `head` 补成 max(存的, 流游标, 触发游标); Hub 不给页模型 (窗口里有撤回行 #1849) 时照原样存, 议题里的改动与 row 同群作废。

hxoad 按文本回给 CLI (`prefix + text`, `X-Ctx-Cursor`), 本地按窗口照 `renderCtx` 渲染与 `text` 逐字节相同才存页模型, 否则照旧整份存。之后:
- 流事件带 `msg` (只给读副本连接): 落在这一页的 (议题页按 topicId, 群尾巴按群且不在议题里) seq 比窗口新的补进页尾, 超出 limit 去掉最早一条, 重渲染; seq 不比窗口新 (原地改的旧条) 或没带 msg 的作废。
- `ctx_relay_dirty row` 带 seq (议题里的另带 topic): 令牌看不到的一行也占窗口, 比窗口新的挪窗口, 否则作废; 带 topic 的不算搜索读行。
- 改卡, 改消息, 表情 (`topics` / `room` dirty), 任务群变 (`tasks`), 到期 (`until`, 10 分钟) 照旧作废。
- 读得到的群变了 (Hub 订阅重算时发现, 不是新消息): 只按变了的群推 `room` + `topics`, 其余群的页留着继续补页; 群集合读不出或一次变了超过 20 个群才推 `scope` 整份作废 (`server/src/ctx/stream-hub.ts` `scopeDirty`)。

## 人员池 (`GET /ctx/agents`, #1803)

只走读副本, 不迁群消息存储; 忙闲与额度的时效同 Worker 代取 (每次现取网关工作区, 单账号额度照 Worker 的超时与等待), 不新增轮询。

- hxoad 拨 relay 流时多带 `agents=1`; 令牌有 `dispatch` 时 Hub 给这条连接打人员池标签, 连上与之后颁发人的调度状态变了 (桥接令牌与转发行, 在跑的发送, 额度记号, 拒接, 读数簿, 整份熔断, 下一次代取清单, 接入表) 在事件末重算镜像, 和上次推给这条连接的不同才推 `ctx_relay_agents { mirror: AgentsMirror | null, gw?: [{ id, base, token }], ts }` (`protocol/src/v1/agents-mirror.ts`)。`mirror` 为 null 是这把令牌此刻不能调度; `gw` 是网关直连地址与令牌, 只留在 hxoad 内存, 不给 CLI。
- `GET /v1/aioa/ctx/agents/src`: 镜像 + 现取的各网关 `/workspace` 原样回包 (取不到给 `wsError`) + 还没交回 Hub 的补读 (`reads`, 留 15 分钟)。镜像没到回 409 `agents_wait`, 不能调度回 409 `agents_none`。 带 `quota=1` (#1766) 再照主 DO 取各网关整份 `/quota`: 30 秒内取过的直接用, 同一网关同时一个在飞, 最多等 8 秒; 给 `quota` (原样) 与 `quotaAt`, 没等到标 `quotaPending` (`quota` 是上一份), 取不到给 `quotaError`; 取到的整份连同 `额度用完` 分组里的 Agent (`out`) 随下一批 `ctx_relay_quota` 的 `whole` 交回 Hub (同一份只交一次), Hub 照自己取到整份时一样记读数, 判越线, 解除整份熔断。CLI 合成带额度的人员池时用它, 不再因主 DO 要取整份回落 `agents_whole`; 旧 hxoad 不带就照旧回落。
- 桥接监控 (#2014): CLI 的 `GET /ctx/bridges` 先取上面的 `agents/src` (不带 quota), 用镜像的 `bridges` (颁发人没过期的桥接令牌与各自最近一回合) 照协议 `ctxBridgesOf` 合成, 与主 DO 同一份代码, 状态按 CLI 此刻判; 派活状态变了 (`ctx_op`) 不再因副本 `/ctx/bridges` 被作废回落 Hub。镜像没到或不能调度当次回落 (原因 `agents_<原因>`), 再照旧读副本 `/ctx/bridges`。
- 只要镜像 (#2019): 桥接监控取 `agents/src?ws=0`, hxoad 只回镜像与补读, 不为它现取各网关 `/workspace` (原来每次桥接轮询都取一份约 360KB 的工作区); 旧 hxoad 不认 `ws=0` 照取, 合成结果一样。
- 镜像落盘 (#2019, hxoad): 收到的 `ctx_relay_agents` (镜像 + `gw`) 按令牌哈希存进 hxoad 数据目录 `aioa-relay-agents.json` (0600, 原子写, 变了才写, 最多 64 把令牌); Hub 没推镜像 (hxoad 重启后的头几秒) 或上游没连上时 `agents/src` 与 `fill` 照落盘的那份直连网关答, 回应头 `X-Aioa-Relay: disk`, 包里带 `diskAt`; 镜像只用 10 分钟内的 (调度状态按时刻判), 超了照旧回 `agents_wait` / `relay_down`; 上游没连上时直取的整份额度不交回 Hub; 令牌吊销 (4401) 连落盘一起删。网关令牌仍不给 CLI。
- 人员池回落的计量入口再带命令行版本 (#2019, 如 `· 回落 agents_whole · 0.9.61`): 认出没带 `quota=1` 的旧命令行, 按版本推升级。
- `GET /v1/aioa/ctx/agents/fill?wait=<毫秒>&id=<网关>:<账号>` (可多个, 最多 64): 照 Worker 的取法直取单账号额度 (`/accounts/<id>/quota`, 超时 30 秒, 同时 4 个), 等到 wait (最多 10 秒) 回已到的 `{ reads: AgentsRead[] }`, 晚到的记着。网关回错照 Hub `callWith` 的文字 (PASS 状态用原文, 其余 `云端接口返回 <状态>`), 超时与连不上不带 q 也不带 error。
- 补读结果攒一批 (最多 60 秒, 一帧最多 200 条) 经 relay 连接上行 `ctx_relay_quota { reads }`; Hub 只认有 dispatch 的令牌与颁发人自己的网关, 照 Worker 代取送回读进读数簿 (读到记读数, 网关回错记失败退避, 都算排过), 交回的账号从下一次代取清单去掉。
- CLI 用与 Hub 同一份协议代码 (`composeAgents`, 打包成 `cli/src/agents-compose.gen.mjs`, `pnpm run gen:agents`) 合成: 有该补读的 (Hub 排下的与到期的, 每网关最多 24) 先 fill 一轮 (等 8 秒), 选人回填后仍无人可派先单查前 3 个 (等 6 秒), 读完再合成。Hub 这次要做副本做不了的事时回落 CF, 原因 `agents_<原因>`: `whole` (整份 /quota 没在熔断里, Hub 会取整份并判越线预警), `recycle` (要移出待命池), `aop` (切点有非 core 切面), `ws` (网关工作区取不到); 副本本身答不了的原因同上 (`agents_wait` `agents_none` `relay_down` ...)。

## 等待挂在副本上 (#1837)

`ctx sub` (等回合落定), `ctx dispatch --confirm` (等报到与操作状态), `ctx ask --wait` / `ctx reply --wait` / MCP `gateway_ask` (等回复到) 有副本时先长轮询 hxoad, 不再每次到主 DO 开一条 `/ctx/stream` WS 再断开; 副本答不了当次回落 CF WS 并带 `X-Aioa-Relay-Fallback`, 和 `ctx await` 同一套。`ctx watch` 从 CLI 0.9.65 起也先挂副本 (#1922, 见下)。协议类型在 `protocol/src/v1/ctx-relay.ts` (`CTX_RELAY_OPS` `CTX_RELAY_DISPATCH`)。

- relay 连接的 hello 多两项: `ops: true` (这条连接连上先收在跑回合快照 `ctx_op_snap`, 之后 `ctx_op` 与 `ctx_ask`; 旧 Hub 没有, 副本两个接口回带副本头的 404 `relay_not_found`), `opCore` (切点 `ctx.stream.op` 与 `ctx.stream.ask` 对这把令牌只有 core)。Hub 不为此加写库, 不加闹钟, 只在 hello 多算两次 `aop.bare`。
- hxoad 只存 Hub 已按令牌范围与切点放行推来的帧 (内存, 进程重启即丢), 不存消息: 在跑回合表 (快照替换, 之后的 `ctx_op` 按 `done` / `failed` 删、其余写入), 重连时的那份快照, 最近 500 条 `ctx_op` 的短环 (每条一个单调序号), 每条 ask 的回复到帧数 (按 `bareId` 认, 留最近 500 条)。连接代号 `gen` 每收到一次 hello 加一, 快照到前不答 (连着时等到 4 秒, 正在重连时等到这次请求的 wait 窗口, 不到回 503)。

| 端点 | 副本怎么答 |
| --- | --- |
| `GET /v1/aioa/ctx/ops?cursor&wait&agent&room` | 回 `CtxRelayOpsReply { snap?, ops, cursor }`, `cursor` 是 `<gen>.<序号>`。不带 cursor: 马上回此刻的在跑回合表 (按过滤) 当 `snap` 与 cursor。带了且代号没变: 等序号之后按过滤命中的帧, 到 wait 秒回空 `ops` (cursor 跟上, 过滤掉的也算扫过)。代号变了 (relay 重连过): 马上回重连前还没交出的帧 (`ops`) 与重连时的快照 (`snap`), CLI 先交帧再按 `SubBook` 对账快照 (同 WS 断线语义: 断线期间的帧不补, 靠快照认 "断线期间已落定")。序号早于短环回 409 `relay_stale`。带 `agent` / `room` 而 `opCore` 不为真回 409 `relay_filter`; 过滤只照协议 `ctxOpMatches` (kind 视为 op_state) |
| `GET /v1/aioa/ctx/dispatch/<messageId>?wait&n&gen` | 这条 ask 的回复到帧数大于 `n` 回 `{ asked: true, n, gen }`; `gen` 给了且和此刻的代号不同也马上回 `asked: true` (重连期间可能漏帧, 让 CLI 去 CF 对账一次); 否则等到 wait 秒回 `asked: false`。`opCore` 不为真回 409 `relay_filter`。回复正文仍由 CLI 去 CF 取 `GET /api/v1/ctx/dispatch/<id>` (Hub 是真源) |

CLI 一侧:
- `ctx sub`: 有副本先问一次不带 cursor 的 `ctx/ops` (等同 WS 连上的快照), 之后带 cursor 长轮询; 快照与帧交给同一个 `SubBook`, 输出与走 WS 逐条相同。答不了当次改开 CF 的 WS (`X-Aioa-Caller: sub` 与回落原因)。
- `ctx dispatch --confirm` (`streamWait` 带 `onOp`): 消息走副本的 `ctx/stream` (带 room / topic, 要 `matchCore`), 操作状态走 `ctx/ops` (带 room), 两条长轮询同时挂; 任一答不了就都停, 从已推进的游标改开 CF 的 WS。
- `ask --wait`: 先去 CF 取一次 (同 WS 连上时的对账), 还 pending 就长轮询副本的 `ctx/dispatch/<id>`, 回 `asked` 再去 CF 取一次, 到点照旧返回 pending; 副本答不了改开 CF 的 WS。
- CF 的 `/ctx/stream?wait=` 与 `/ctx/dispatch/<id>?wait=` 长轮询 (WS 连不上时的回退) 由 Worker 代等 (`server/src/ctx/stream-worker.ts`, 照 `listen-worker.ts`), DO 只收不等的请求与一条可休眠 WS。
- `ctx watch` (#1922): 有副本时消息走 `ctx/stream` (过滤原样带上), 操作状态走 `ctx/ops` (只带 room), 两条长轮询常驻, 同 `ctx dispatch --confirm`; 第一次从现在开始 (没存游标) 先问一次 `wait=0` 的 `ctx/stream` 拿起点存下 (同 WS hello)。副本答不了才开 CF 的 WS (带回落原因与 `watch`), 开着 WS 时每 10 分钟看一次副本能不能用, 能用就关 WS 按游标换回副本 (游标不大于已交出的不重复交)。`--poll` 照旧走 CF 长轮询。
- 开 CF 流 WS 或取回复时带 `X-Aioa-Caller: sub|confirm|ask|await|watch` (`CTX_WAIT_CALLER_HEADER`), 计量入口名多一段 `· <调用方>`, 认不出的不记。
