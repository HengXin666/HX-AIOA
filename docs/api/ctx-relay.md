# 监听与巡检读的 VPS 读副本 (#1409, #1405 P1)

Agent 的监听 (`hxaioa ctx listen` / `ctx watch`) 与巡检读 (看板, 议题列表, bridges, 群尾巴) 默认读 VPS 上 hxoad 的本地副本, 不再每次请求 CF Hub DO。CF 只做写, 鉴权, 范围过滤, 与一条推给 hxoad 的休眠 WS。协议类型在 `protocol/src/v1/ctx-relay.ts`。

## 直连谁

- `GET /api/v1/ctx/relay` (任何权限的外接令牌), 切点 `ctx.relay.hosts`, core: 颁发人推送已登记总览公钥的 hxoad 接入 (同总览直连的主机口径)。回 `CtxRelayReply { hosts: [{ name, base }], ttlS }`, 只读内存, 不读行。
- CLI 存在本档 ctx.json 的 `relay` (`{ hosts, at, ttlS, miss? }`), 过期 (`ttlS`, 默认 1 天) 或所有主机都不通才再问; 空主机就全走 CF。

## Hub → hxoad: relay 流连接

- hxoad 对每把在用令牌开一条 `GET /api/v1/ctx/stream?relay=1[&cursor=n]` WS, 鉴权就是这把令牌 (`Authorization: Bearer hxc_...`), 要 `read` 与 `listen` 权限; 不带 Upgrade 回 400。休眠 API, 心跳发 `PING_TEXT` 由 auto-response 回, 不唤醒 DO。
- 帧 (都已按令牌范围, 读防护, 议题, `ctx.stream.match` / `agent.trigger.fire` 过滤):
  - `ctx_stream_hello { cursor, head, filter, heartbeatS, ask, relay: true }`
  - `ctx_stream { events, cursor, head, gap?, more? }`: 令牌可读的所有群的新消息 (群尾巴), 连上先从 cursor 补发。
  - `ctx_trigger { packet, text }`: listen 预设的触发 (同 `/ctx/listen`), `text` 是服务端渲染好的全文文本触发包; 连上先补发 cursor 之后积压的 (最多 `CTX_WS_BACKLOG`)。
  - `ctx_op { event }`, `ctx_ask { event }`: 同普通流。
  - `ctx_relay_dirty { what: "pdata" | "topics" | "room", room?, ts }`: 插件数据 (看板在待办插件里) / 议题 / 已有消息 (改, 表情, 投票, 钉) 变了。
- 关闭码 4401: 令牌吊销或过期, hxoad 丢掉这把令牌的全部副本。
- 只交给读副本的触发: Hub 记因果与已送达, 不亮 "处理中" (Agent 取走后 `--exec` 自己报)。

## hxoad → CLI: 同形只读接口

路径 = Hub 路径把 `/api/v1` 换成 `/v1/aioa` (`ctxRelayPath`), 查询参数与回应与 Hub 相同; 请求头带同一把 `Authorization: Bearer hxc_...`, hxoad 用它开上游连接 (CF 鉴权), 不自己判权限。回应带 `X-Aioa-Relay: hit|miss`。

| 端点 | 副本怎么答 |
| --- | --- |
| `GET /v1/aioa/ctx/listen?cursor&wait&format` | 触发环里 cursor 之后第一条; 没有就挂起到 wait 秒 (触发一到即回), 回 204 / `{idle, cursor}`; 文本模式回 `text` 并带 `X-Ctx-Cursor` `X-Ctx-Room` (`X-Ctx-Gap`) |
| `GET /v1/aioa/ctx/stream?cursor&wait` (不带过滤) | 消息环里 cursor 之后的批 `{events, cursor, head}`; 没有就挂起 |
| `GET /v1/aioa/ctx/board` `topics?room=` `bridges` `messages?room=` | 第一次去 Hub 取 (miss) 存起, 之后命中; `room` 的消息 (流里那个群有新消息), `ctx_relay_dirty` 与 `ctx_op` (bridges) 作废; 最长存 10 分钟 |

副本答不了时回落: 404 (这台没有副本接口, CLI 6 小时不再试), 409 (游标早于副本起点, 或带了 `max_chars` / 过滤参数), 503 (上游 4 秒内连不上或断了), 401 (上游说令牌失效, 原样)。CLI 遇到 404/409/503/超时/连不上当次改走 CF 现有接口, 行为不变; 写操作一律走 CF。

## 边界

- 不在 VPS 做鉴权决定, 副本只存这把令牌范围内的帧; 不改消息存储; 不改 Web/安卓长连接; 不新增 CF 轮询 (副本的取数只在 CLI 读且缓存已作废时发生)。
- 推送延迟: Hub 落库即推帧, hxoad 长轮询即醒, 仍 ≤3 秒。
