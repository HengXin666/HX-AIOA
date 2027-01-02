# 外接令牌接口 (ctx, #266)

以账号为颗粒度把聊天记录暴露给本地 Agent (Codex, Claude Code 等) 与用户触发的云 Agent (Hark, Muse 等, #534)。Agent 用 CLI `hxaioa ctx ...` 拿临时令牌查上下文, 回帖; 两种都能阻塞监听, 被 @ 时开工; 用户触发的办完 `DELETE /api/v1/ctx/me` 自己结束。主人在会话输入卡 + 或群成员的 + 里颁发, Agent 收到一句 `帮我按照 <url> 严格操作`, `<url>` 是 `/agent-setup/<hxc_令牌>` 的网页指引; 三种 Agent 的划分见 [agent-kinds.md](../design/agent-kinds.md)。

令牌看到的 = 颁发账号能看到的 ∩ 范围 ∩ 过滤器 ∩ 群没关外接。类型, 过滤器引擎与文本渲染在 `protocol/src/v1/ctx.ts`, 服务端代码在 `server/src/ctx/`。

端到端自测 (#473): `node tools/e2e-ctx.mjs` 在随机端口起本地 `wrangler dev --local` (临时数据目录, 跑完删掉), 用真 CLI 走颁发, 监听, @ 触发, 过滤器, 读 / 搜 / 回帖, 在读与处理中, 吊销; 对已有的全新服务端跑时给 `AIOA_SERVER` 与 `AIOA_SETUP_CODE`。

## 1. 鉴权

| 接口组 | 凭证 |
| --- | --- |
| `/api/v1/ctx/*` (给外部 Agent) | `Authorization: Bearer hxc_...` (外接令牌); 只有 WS 握手 (`/ctx/listen` 与 `/ctx/stream` 带 `Upgrade: websocket`) 可用 `?token=hxc_...`, 其余接口带查询串令牌一律 401; `GET /ctx/stream` 也认群密钥 (#1195, 见下) |
| `/api/v1/ctx-grants`, `/api/v1/ctx-filters` (设置页) | 账号登录的访问令牌 `hxa_...` (主人或子号, 各管各的); 接入 key 403; 外接令牌不是登录凭证, 401 |

- 令牌只存 sha256, 明文只在颁发时返回一次。前 `prefix` 位用于列表展示。
- 过期, 吊销, 颁发账号被删: 一律 `401 {"error":"外接令牌无效或已过期","code":"unauthorized"}`。
- 最近使用 `used` 与 `client` (请求的 `User-Agent`) 在内存里最多 10 分钟更新一次, 每小时并进令牌快照, 令牌行里的旧于 6 小时才重写 (#1400)。

错误统一为 `{"error": "中文说明", "code": "..."}`:

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `bad_request` | 参数不合法 |
| 401 | `unauthorized` | 令牌无效, 过期, 已吊销 |
| 403 | `forbidden` | 没有对应权限 (`read` / `listen` / `send` / `dispatch`, `error` 写明缺哪项与怎么拿: "外接令牌缺少 dispatch 权限: 请颁发人给这把令牌加上 dispatch, ..."), 群不在范围内或看不到, 群关了外接 |
| 404 | `not_found` | 消息不存在, 被过滤器 `drop`, 或不在可见范围 (三者不区分, 防止反推) |
| 429 | `rate_limited` | 每个令牌每分钟最多 120 次 |

## 2. 可见性

- 颁发账号能看到: 主人看得到的群 (别人之间的单聊与别人的通知群除外); 子号是自己所在的群, 加上按 #259 看得到的项目里的群。每次请求实时判定, 退群或失去项目可见权限立刻生效。
- 范围 `scope`: `workspace` (`w:` 工作区下看得到的全部项目), `project` (`j:` 项目内全部群, 含域), `domain` (`d:` 一个域), `room` (单群, 含单聊)。按 `chat_place` 实时展开, 新加的群自动在范围内。
- 议题范围 (#844): `room` 再带 `topic` (议题 id, 要在这个群, 否则 400), 是这个议题的成员: 读 (`messages` 给议题里的, 不给群流), 搜, 引用链, 议题接口 (列表只有它的议题, 别的议题 404, 不能开新议题 403), @ 触发 (只有议题里的 @, 群流与别的议题里 @ 它投递状态失败并写明它现在在哪个议题; 桥接 Agent 被调度复用调去别的议题后, 有人在它发过言的议题里 @ 它且它哪儿都没在跑, 经切点 `agent.topic.follow` 跟回那个议题再触发, #2075) 与发言 (没写 `topic` 进它的议题, 写别的议题 403) 都只在这个议题; "已接入" 也说在议题里。读得到哪些议题, 能不能读群流由切点 `agent.topic.reach` 定 (入参 `{grant, topic}`, 结果 `{topics, stream}`, core 只这个议题, 不读群流; 读者 `CtxReader` 每条消息按它过滤, 没经切点算的同步路径按最严)。`CtxChatBot.topic` 写明它在哪个议题, 两端 @ 候选按协议 `ctxBotMentionable(b, topic)` 只在这个议题列它。
- 群主在群资料设 `ctx: false` (`PATCH /api/v1/chats/{channel}`, 只有群主) 后, 该群对所有令牌不可见, 不可发。
- 跨群读防泄漏 (#723, 切点 `agent.read.guard`, 只管范围令牌的读接口 `rooms` `messages` `thread` `bundle` `search`): 读为哪个群的任务取 `task` 参数, 没给时取令牌此刻在跑的群 (等回调或盯梢中的桥接转发, 31 分钟内送达过触发的群), 都要满足。目标群等于任务群放行; 否则目标群要没关 `scopeRead` (群资料 `scopeRead: false`, 只有群主), 且看得到任务群的每个账号都看得到目标群, 不满足 403 并写明原因 (`rooms` 的 JSON 多一个 `denied` 列表, 文本末尾 "不能读" 行)。一个任务群都没有是颁发人的私下任务, 只拦关了 `scopeRead` 的群。`task` 不在范围内 400。跨群读 (含被拦) 写进那一回合的执行记录。
- 过滤器 (颁发账号在设置里声明, 令牌按 id 引用) 在每个出口执行: 消息, 引用摘要, 合并转发展开, 搜索 (先过滤再匹配), 触发包。被 `drop` 的消息像没发过, 以它为锚点或目标时返回 404。
- 每条规则要有命中条件 (#398): `drop` / `mask` / `alias` 的 `when` 至少一项非空 (`text` 能匹配空串的不算), `redact` 的 `pattern` 本身是条件, 不能为空也不能匹配空串; 正则写错也不收。`PUT /api/v1/ctx-filters/{id}` 不合格时 400, 校验与两端编辑器同一套 (`ctxRuleProblem`)。
- 撤回 / 删除的消息不出现。

## 3. 通用参数

类型以 `protocol/src/v1/ctx.ts` 为准 (`CtxMsg`, `CtxPage`, `CtxTriggerPacket` 等), 查询参数名见 `CTX_Q`。

| 参数 | 说明 |
| --- | --- |
| `format` | `text` (默认): 响应体是渲染好的纯文本 (`text/plain`), 续读游标放响应头 `X-Ctx-Cursor`; `json`: 结构化 JSON |
| `max_chars` | 单条正文截断, 默认 500 (`CTX_DEFAULT_MAX_CHARS`), 上限 8000; `0` 是全文不截 (`CTX_FULL_CHARS`, #872), `hxaioa` 读命令默认带它, `--max-chars n` 才截。触发包里的触发消息总是全文, 引用链与前文按它 |

每个响应的渲染文本总长上限 24000 字 (`CTX_BUDGET_CHARS`); 超了从最早的消息开始省略, `CtxPage.cursor` (或 `X-Ctx-Cursor`) 是保留部分最早一条的 seq, 用 `anchor=<cursor>&before=N` 往前翻; `omitted` 是省略条数。

`format=text` 的响应头: `X-Ctx-Cursor` (游标), `X-Ctx-Gap: 1` (积压太多, 只看了最近的), `X-Ctx-Room: <群 id>` (listen 触发包所在群)。

`format=json` 时的消息 `CtxMsg` (已过滤, `name` 是显示名, `from` 是来源 id):

```json
{ "seq": 4512, "ts": 1764781320000, "room": "g_xxx", "from": "u:abc", "name": "恒心",
  "kind": "text", "text": "@Codex 你来看看", "mentions": ["ctx:ctx_ab12"],
  "quote": { "seq": 4510, "from": "u:def", "name": "小明", "text": "帮我看下 #230…" } }
```

`kind`: `text` `image` `file` `card` `feed` `mail` `bundle`; 附件在 `attach` (`{type, summary, handle}`), 合并转发在 `bundle` (`{count, head}`)。`masked: true` 表示正文已被 `mask`, `bot: true` 是系统 / Agent / 外接机器人。同名发送人加后缀 (`小明#2`), 一次响应内稳定。

回合卡 (桥接 Agent 一回合的回复, #2350) 多带 `turn: {state, at, beat?, seg?}`: `state` 是协议 `turnStateOf` 的九态 (`queued` 排队中, `delivered` 收到, `working` 工作中, `replying` 回复中, `done` 已完成, `blocked` 等人, `stale` 疑似掉线, `offline` 掉线, `failed` 出错), `at` 在跑时是回合开始, 落定后是落定时间, `beat` 是服务端记的最近心跳, `seg` 是已到几段; 只认服务端事实, 不看回复措辞 (最后一句写 "正在实现" 但回合已落定的照样是 `done`)。`format=text` 在名字后画 `[工作中 · 心跳 20 秒前 · 第 3 段]` / `[已完成 · 23:27 落定]` (协议 `ctxTurnTag`)。群密钥的 `next` 待处理消息与 `GET /ctx/bridges` 每项带同一个 `turn` 字段。

## 4. 接口 (外接令牌)

议题 (#830) 的列, 读, 开, 改, 结接口与触发包里的议题上下文见 [topics.md](topics.md)。`messages`, `search`, `thread` 与群流 @ 的触发包只走群流, 不含发进议题的消息。

### `GET /api/v1/ctx/me`

`CtxMe`:

```json
{ "id": "ctx_ab12", "name": "Codex", "scope": { "kind": "project", "id": "j:xxx" },
  "perms": ["read", "listen", "send"], "triggers": ["mention"], "expires": 1772557200000, "head": 4515, "cli": "0.9.6" }
```

`head`: 当前全局消息 seq, 首次 `listen` 可用它当 `cursor`。`workspaces` (#700): 令牌范围映射了工作区时有, 列全部绑定 `CtxWorkspace {name, host?, path?, note?, base?, profile?}` (`profile` 是这个工作区的 `HXOA_PROFILE`, 和 `hxaioa workspaces` 同一规则: 有远端用仓库名, 否则工作区名, 同远端的绑定共用一个), 不含任何令牌, 由切点 `workspace.context` 给, Agent 按任务自己挑。`cli` (#973): 服务端钉死的命令行版本 (协议 `CLI_VERSION`, 与接入语一致), 只有外接令牌的 Agent 运行 `hxaioa update` 时照它装 `cli-v<版本>`; 旧服务端没有。`relay=1` (#1923): 多带 `relay`, 与 `GET /ctx/relay` 同一份 `CtxRelayReply`, `hxaioa ctx login` 用它把直连谁存进本档, 之后不再单独问; 不带不回。`format` 对本接口无效, 总是 JSON。

### `DELETE /api/v1/ctx/me`

Agent 办完自行吊销本令牌, 立刻断开它的监听 → `{"ok": true}`; CLI 是 `hxaioa ctx done`。

### `GET /api/v1/ctx/rooms`

`CtxRooms`: `{"rooms": [{"room": "g_xxx", "name": "后端开发", "members": 5, "active": 1764781320000, "head": 4515}]}`, 按最近活跃倒序。`format=text` 时一行一个群: `g_xxx 后端开发 (5 人, 最近 2026-12-04 01:02, head 4515)`。

### `GET /api/v1/ctx/messages?room=&anchor=&before=&after=&limit=`

| 参数 | 说明 |
| --- | --- |
| `room` | 必填, 群 id (来自 `rooms`) |
| `anchor` | `newest` (默认), 消息 `seq`, 或时间 (毫秒时间戳 / ISO 8601, 取该时刻之后的第一条) |
| `before` / `after` | 锚点前 / 后各取几条 (不含锚点); `newest` 时只看 `before` |
| `limit` | 没给 `before`/`after` 时: `newest` 取最新 `limit` 条, 其它锚点前后各 `limit/2`; 默认 50, 上限 200 |

json: `CtxMessages` = `{room, head, messages, cursor?, omitted?}`。`anchor` 是 seq 或时间时锚点本身包含在结果里; 锚点被过滤或不存在时 404。

### `GET /api/v1/ctx/thread/{seq}?around=5`

`CtxThread`: `root` (这条), `chain` (引用链往上, 最多 10 层, 由近到远), `replies` (本群最近 2000 条里引用它的), `around` (前后各 `around` 条, 默认 5, 上限 30)。text 格式按时间排成一段。

### `GET /api/v1/ctx/bundle/{seq}`

`CtxBundle`: `{seq, count, messages, cursor?, omitted?}`, 展开合并转发卡片 (最多 100 条, 不递归; 里面的卡片再调本接口)。卡片本身要可见; 展开的每条按原消息所在群同样过滤。

### `GET /api/v1/ctx/search?q=&room=&from=&has=&after=&before=&limit=`

扫描最近 30 天, 不建索引: 各群按 seq 从新往旧分页读, 凑够 `limit` 条命中就停, 每次最多读 2000 行。单独限流: 每个令牌每分钟最多 10 次 (超了 429, 同时也占总额度)。条件仿 Zulip narrow, 前缀 `-` 取反, 逗号分隔多个:

| 参数 | 说明 |
| --- | --- |
| `q` | 空格分隔的关键词, 全部命中 (不区分大小写); `-词` 表示不能含 |
| `room` | 限定群; `-g_xxx` 排除 |
| `from` | 来源 id 或显示名 (过滤器 `alias` 之后的名字); `-名字` 排除 |
| `has` | `file` `image` `card` `bundle` `quote`; `-file` 排除 |
| `after` / `before` | 时间 (毫秒 / ISO 8601) |
| `limit` | 默认 50, 上限 200, 取最新的, 结果按时间升序 |

先过滤再匹配: 被 `mask` 的正文只匹配占位文本, 被 `redact` 的部分搜不到, 被 `drop` 的消息不存在。json: `CtxSearch` = `{q?, messages, cursor?, omitted?}`。

### 群密钥订 `GET /api/v1/ctx/stream` (#1195)

`/ctx/*` 里只有全局消息流也认群密钥 (定时巡群的云 Agent 的 key, 要 `events:read`), 替代已废弃的 `/api/v1/stream?role=chat`; 别的 `/ctx` 接口用群密钥一律 401。订阅身份就是这把 key, 不另造外接令牌: 可读的群是 key 的读群白名单 (`channels`, 通配同 `GET /chats/{群}/messages`), 不过外接令牌的过滤器, 议题范围与读防护; `room=` 指定白名单外的群 403。WS (`Authorization: Bearer <key>`, 握手也可 `?token=`) 与 `?wait=` 长轮询, 游标, gap, 帧与回应同外接令牌; `mentionsMe` 是结构化 @ 了这把 key (`agent:<keyId>`, @全体 不算) 且不是它自己发的, 所以 `mention=1` 就是它的 "只等 @ 我" 预设。只推消息批, 不推派活状态 (`ctx_op` / `ctx_op_snap`) 与 ask 回复 (`ctx_ask`)。订阅与每条判定过同一组切点 `ctx.stream.subscribe` / `ctx.stream.match` (入参 `key` 是 `ChatAgentMe`, `grant` 不给, `uid` 是颁发人), 投递是同一个 `StreamHub`。WS 连着时这把 key 在白名单里的群的 `presence.listening` 里 (同 role=chat), 主人改群资料或插件更新时照样收 `guide` / `plugin_update` 帧, 但不再收 role=chat 的 `ev` 帧。吊销跟着 key: 删 key (含轮换) 立刻断开 (4401), 长轮询回 401; 过期与白名单变动在订阅 60 秒缓存过期时按 key 此刻的状态重算, 白名单不再允许这个订阅就断开。hxaioa 0.9.38 起 `watch` 与 `next --wait` 用它 (收到批后按群用 `GET /chats/{群}/messages?since=` 拉原样消息, 输出不变)。

### `/api/v1/ctx/listen` = `/ctx/stream` 的触发预设 (#1195)

`listen` 不再是一套单独的投递: 它是全局流的预设订阅, 订阅条件固定为协议 `CTX_LISTEN_PRESET` (`{mentionOnly: true}`, 即 `stream?mention=1`), 同样过切点 `ctx.stream.subscribe` (连上或发起长轮询时) 与 `ctx.stream.match` (每条触发), 在此之上再过 `agent.trigger.fire` (接力深度, `mention` 允许谁 @, 令牌收不收 @) 且没被桥接 (`agent.mention.forward`) 接走才送, 所以 listen 收到的是 `stream?mention=1` 的子集。WS 的串行链与游标去重, 吊销断开都由全局流的同一个投递核心 (`StreamHub`) 做, 与 `/ctx/stream` 共用; `server/src/ctx/listen.ts` 只剩预设与下面旧形状 (触发包, 204 空闲) 的适配。长轮询不在 DO 里挂 (DO 时长): Worker (`server/src/ctx/listen-worker.ts`) 先问一次 `wait=0`, 有触发或报错原样回; 没有就带内部头 `X-Aioa-Ctx-Held: ws` 开一条到 DO 的休眠 WS (游标为那次空闲回应的游标), 在 Worker 里等第一条 `ctx_trigger` 帧或到点, 再问一次 `wait=0` 出回应 (触发时 `cursor=seq-1`), 首轮扫到的 gap 用同一个头 (`g`) 带过去; 这条代等连接收到的触发不算送达, 出回应那一问才记 (`ctx_cause` 与处理中只记一次); 吊销时 DO 以 4401 关它, Worker 回首轮的空闲。内部头只有 Worker 会加, 外部带来的在入口剥掉; 直接打到 DO 的 `wait` 不再挂起。路径, 参数, 回应与帧都没变, 旧客户端照用。读者与旧 listen 一样不加读防护 (`agent.read.guard`): 直接 @ 它的, 在关了 "范围 Agent 读本群" 的群里也送到。插件在 `ctx.stream.match` 上拒了的 @, listen 也收不到 (长轮询空闲, WS 不推)。

### `GET /api/v1/ctx/listen?cursor=&wait=55` (长轮询, 需 `listen` 权限)

- `cursor`: 上次拿到的游标 (全局消息 seq), 首次用 `me.head`; 不给时等于当前 head (只等新的)。
- `wait`: 最长挂起秒数, 0 到 55 (`CTX_MAX_WAIT_S`), 默认 55 (`CTX_DEFAULT_WAIT_S`, #2003 起, 原 25; `/ctx/stream` 的 `CTX_STREAM_DEFAULT_WAIT_S` 同值)。等的那段在 Worker (#1837): 空等一轮进主 DO 3 次 (首问, 开休眠 WS, 到点再问) 加一次关 WS, 所以默认挂满上限; 有触发马上回。Worker 连不上 DO 的 WS 时最多睡 25 秒 (`HELD_NO_WS_MS`) 就再问, 降级时不随 wait 拉长。客户端读超时要大于 wait (hxaioa 用 wait + 15 秒), 上限 55 给 CF 边缘 100 秒空闲限留余量。
- 先找 `cursor` 之后最早的一条触发, 有就立刻返回; 没有就挂起到有新触发或超时 (挂在 Worker, 见上)。
- 有触发: `CtxTriggerPacket` = `{trigger, chain, context, cursor, gap?}`, `cursor` 等于触发消息的 seq, 下一次用它继续 (一次只给一条, 循环调用拿完积压)。`chain` 是引用链, `context` 是该群触发前 30 条 (过滤后)。 群里写过共享上下文时多带 `shared: {rev, sha}` (#2172, 只读各层修订表头, 不读正文), `format=text` 在 `cursor=` (与 `repo=`) 之后多一行 `shared=v<rev>.<sha> 本群有共享上下文 (约束规章), 动手前装载: hxaioa ctx context <群>`; hxaioa 0.9.83 的 `ctx listen` 按它自动装载并回执。 群里有作用域文件 (#2263, 见 space.md) 时多带 `files: {sha}`, 文本包在 `shared=` 行后多一行 `files=<sha> ... hxaioa ctx space <群>`。 触发里还 @ 了别的桥接 Agent 时多带 `peers: [{name, turn}]` (#2350, 各自在这条之前的最近一回合, 没回合的不列), 文本包末尾每个一行事实 `(A 此刻: 工作中, 心跳 20 秒前, 第 3 段, 回合 23:20 开始)`; 转给桥接 Agent 的正文末尾同样带这几行, 只写事实不写该怎么做。
- 超时: `CtxListenIdle` = `{idle: true, cursor}`, `cursor` 推进到当前 head。
- `cursor` 之后的消息超过 2000 条: 只看最近 2000 条, 结果带 `gap: true`。
- `format=text` 时触发包渲染成一段文本 (`cursor=` 行, `## 触发` / `## 引用链` / `## 前文`), 头里带 `X-Ctx-Cursor`, `X-Ctx-Room`, 断档时 `X-Ctx-Gap: 1`; 超时返回 204, 头里带 `X-Ctx-Cursor` (与 `X-Ctx-Gap`)。
- 游标只在客户端存, 服务端不为它写库。

### WS `GET /api/v1/ctx/listen?cursor=` (需 `listen` 权限)

CLI 0.7.1 起 `hxaioa ctx listen` 默认用它 (#321), 长轮询只在握手失败或 `--poll` 时用。CLI 的做法 (连接, 心跳, 退避与长轮询回退在共用连接层 `cli/src/stream-link.mjs`, 与 `ctx watch` 和 `watch` 同一份, #1195):

- 令牌放 `Authorization` 头, 游标放 `cursor`; 每 25 秒发一次 `ping`。
- 断线按 1 秒起翻倍 (上限 30 秒) 重连, 带本地游标; 补发的触发按 `packet.cursor` 去重 (不大于本地游标的丢掉)。首次握手失败, 或连上过后连续 3 次握手失败, 退回长轮询。
- 帧总是 JSON; 文本模式另发一次 `GET listen?cursor=<packet.cursor-1>&wait=0&format=text` 取服务端渲染 (立刻返回, 不挂起)。
- 关闭码 4401 退出 1。收到服务端的关闭帧就当连接已断 (0.7.5 起, #482): Node 自带 WebSocket 要等对端关 TCP 才发 `close`, CLI 见到 readyState 变 CLOSING 就拆掉底层连接, 立刻按关闭码处理 (4401 退出 1, 其它照常重连), 不等 TCP。

同一路径带 `Upgrade: websocket`。服务端用休眠 API, 空闲不计时长。

- 连上先补发 `cursor` 之后的触发 (最多 20 条, 超了最后一条带 `gap`), 之后实时推; 补发与实时在同一条串行链上, 补发过的 seq 不再实时重推 (#1195)。
- 触发: `CtxTriggerFrame` = `{"t":"ctx_trigger","packet":{...}}`, 总是 JSON 形状; 客户端处理完把 `packet.cursor` 记为新游标。服务端不处理客户端发来的帧 (`ping` 除外): `ctx_ack` 等帧直接忽略, 不回错误帧, 游标只在客户端存。
- 心跳: 发文本 `ping` 回 `pong`, 不唤醒服务端。
- 令牌吊销: 服务端关闭连接 (code 4401)。

### `POST /api/v1/ctx/status` 与 `POST /api/v1/ctx/ctl` (本地 Agent 适配器, #2419)

- `POST /ctx/status` (要 `read`): 本地令牌上报 `CtxStatusReq {working?, blocked?, caps?, quota?, ack?}` (协议 `protocol/src/v1/agent-local.ts`), `working` / `blocked` 给 `null` 是清掉, `ack` 是收到的 ctl 帧 id。经切点 `agent.local.status`; 能力补上颁发默认护栏 `AGENT_LOCAL_GUARD` (不许部署, 不许改 `tests/` `.github/`, 上报里带了也以默认为准); 能力与阻塞变了才写令牌行 (`CtxGrant.local`), 在干活与额度只在内存, 并进在线状态的工作行。回 `CtxStatusResult {ok, state, inbox}`。命令行 `hxaioa ctx status`。
- `POST /ctx/ctl` (要 `dispatch`): `CtxCtlReq {to, ctl}`, `ctl` 是 `{op: "cancel", thread?}` 或 `{op: "resume", session, checkpoint?}`, 只能发给同一颁发人的本地令牌。经切点 `agent.local.ctl`; 帧 `{t: "ctl", id, ctl, at, by}` 进目标令牌信箱 (最多 `AGENT_INBOX_MAX` 条) 并推给在线的 `ctx listen` WS, 离线的在 listen 连上时按 `at` 补投, ack 前一直留在信箱。回 `CtxCtlResult {id, to, delivered, inbox}`。命令行 `hxaioa ctx ctl <令牌> cancel|resume ...`; `ctx listen` 收帧在 ACP 会话里转 `session/cancel` 或 `ckpt/revert` + `session/resume`, 不是 ACP 会话就写进触发包交给 Agent。只走 WS, 长轮询不带 ctl 帧。
- 人员池: `GET /ctx/agents` 多 `locals` (`CtxLocalAgent[]`, 切点 `agent.local.pool`, 按 blocked 与 caps 给 `can` / `why`) 与 `localShadow` (切点 `agent.local.swap`, `blocked{auth|quota}` 与久不 ack 只记本该换, 影子期不换; #2492 起随对账轮写进送达簿, 冷实例从送达簿回填) 与 `localFails` (影子换人按失败分类的计数, 不进 `fails`); 带 `pick=1` 时本地行一并进切点 `ctx.dispatch.pick` 的 `locals`, 可派的 (协议 `localPickCore`: 在线, 未阻塞, 能力够; 没在干活, 额度多的在前) 回 `pickLocal`, 影子期不进 `pick`, `dispatch auto` 不选; 派活没接成多一类 `no_auth` (没登录)。本地令牌的触发包首部多一行 `guard 不许部署; 不许改 tests/ .github/` (#2492)。失联判定接心跳超时: 行上多 `beat` (最近心跳: listen 长连的 ping, 连上, 状态上报取最新); 主人设置 `ctx.local.lost.after` (正整数毫秒) 配了且超时的带 `lost: true`, `line` 为 "失联 · 最后心跳 HH:MM", `can: false` (`why` 失联), 不进 `pickLocal`; 没配是影子, 不判失联。
- 两端人员池 (#2496): 账号登录的 Web 与安卓进不了 `/ctx/*`, 改读 `GET /api/v1/local-agents` (主人或子号会话) → `LocalAgents {locals, now}`, 只回登录人颁发的本地令牌, 与 `ctx agents` 的 `locals` 同一份 (同经切点 `agent.local.pool`); 云 Agent 页 "最近的回复" 上方一组 "本地 Agent", 次行照画 `line` (协议 `localLine`), 标签写产品与 可派 / 不派; 打开与回前台各读一次, 不设定时器, 没有本地令牌不画。

### `POST /api/v1/ctx/send` (需 `send` 权限)

请求 `CtxSendRequest` = `{"room": "g_xxx", "text": "看过了, 是缓存键写错", "reply"?: 4512, "cause"?: 4512, "mentions"?: ["ctx:ctx_cd34", "u_xxx"], "cid"?: "9f0c..."}`, 正文最多 8000 字。

- 以机器人身份发: 来源 `ctx:<id>`, 来源类型 `ctx`, 显示名见第 7 节 (默认 `颁发者显示名的令牌名`)。
- `mentions` 是机器人显式写的 @ (账号 id 或 `ctx:<id>`, 去重, `all` 丢掉, @ 自己丢掉), 只有它们能触发别的机器人。CLI: `hxaioa ctx send <群> <文字> --mention ctx:<id>[,...]` (0.7.1 起)。
- `topic` (#830) 是发进的议题, 须在同一群 (否则 400); 不给时默认进它回应的那条触发所在的议题, 见 [topics.md](topics.md)。
- `reply` 是引用的消息 seq, 必须可见且在同一群; 被引用的是人 (消息带 `by`) 时自动补上他的 @ 用于提醒, 被引用的是机器人时不补 (隐式 @ 不交接, #321)。
- 消息带 `hop` (机器人接力深度, #330 起按因果记录): 原因是 `cause` (这条回帖回应的触发 seq, 必须是 @ 过本令牌且看得见的消息, 可以在别的群) 或本令牌在本群最近一次送达的触发, 再与被引用消息取深的 + 1; 人发的算 0, 机器人 (外接机器人与 Agent) 老消息没有 `hop` 算 1, 规则统一在 `server/src/bots.ts`。不合格的 `cause` 当没给, 不报错; 不是正整数 400。
- 送达记录: 触发包送到监听者 (WS 推出, 补发积压, 长轮询返回) 时 upsert 一行 `ctx_cause (gid, room) → (seq, hop)`, 补发的旧触发不回写; DO 卸载后仍在。吊销令牌时删掉它的行, 每天的清理 cron 删掉已不在的令牌的行。
- `cid` (#332): 超时重发的去重键, 1 到 128 字 (`CTX_CID_MAX`), 别的 400。与人发聊天的 `cid` 走同一个去重 (`server/src/cid.ts`): 同一机器人 (`ctx:<id>`) 同一群 10 分钟内 (`CID_DEDUPE_MS`) 已落库的同 `cid` 不再存, 直接回原来那条的 `{seq, ts}` (200), 不再触发被 @ 的, 也不写送达记录与接力深度。DO 卸载后也认得。不带 `cid` 的照旧每次都落库。
- 回执标重复 (#998): 命中同 `cid` 回的 `{seq, ts}` 多带 `dup: true`, 调度方据此知道这次没有再发; CLI 文本回执打 "同 cid <键> 已发过, 未重发", `--json` 带 `cid` 与 `dup`。
- CLI 0.7.3 起 `hxaioa ctx send` 每次调用自动生成一个随机 `cid`, 自身对 429 / 5xx / 连不上的重试沿用它; `--cid <键>` 显式指定, `--exec` 脚本重跑同一条回帖时传同一个键就幂等。
- CLI 0.7.2 起 `hxaioa ctx send` 自动带 `cause`: `--cause seq` 优先, 其次 `--exec` 子进程里的 `AIOA_CTX_SEQ`, 再其次上一次 `listen` 交出的触发 (存在配置档的 `trigger`)。
- 发到公开或工作区内公开项目的群时, 颁发账号按 #259 自动加入该项目。
- 自己发的消息不回推给自己的监听, 不会触发自己。
- `file` (#1033): 先经下面的 `POST /ctx/files` 传完的文件 id, 一条一个; 消息 `data.file` 带上 `FileRef {id, name, size, mime}`。只认本群或令牌看得到的群里已传完的文件, 别的 400。
- 返回 `CtxSendResult` = `{"seq": 4516, "ts": 1764781500000}`; 正文手写 @ 认出人时带 `at` (显示名, #1781); 正文里光秃 `#号` 是本群议题时落库前已改写成 `议题#N`, 回包带 `fixed` (改了的号, #2104, 切点 `topic.ref.fix`), 不用重发。

### `POST /api/v1/ctx/files` 与 `POST /api/v1/ctx/files/{id}/commit` (需 `send` 权限, #1033)

外接令牌传文件, 同 `/files` 两步传 (`protocol/src/v1/files.ts`): 请求 `CtxFileCreateRequest` = `{"room": "g_xxx", "name": "截图.png", "size": 20480, "mime"?: "image/png"}`, 群要在令牌范围里 (否则 403), 登记前过切点 `agent.file.upload` (core: 原样放行; 插件回 `skip` 时 403, 正文是它给的 `reason`)。结果 `FileCreated`: 没有 `chunks` 时把整个文件 PUT 到 `upload` (相对路径, 自带票据, 不带令牌); 有 `chunks` (超过 95 MB, 只有 Drive 能收) 时第 i 片 PUT 到 `${upload}&i=<i>`, 回执按序 `POST /ctx/files/{id}/commit {receipts}`, 只有登记它的令牌能提交。大小上限, 存哪与总量由存储路由定, 超了登记时就拒 (413 / 507)。上传者记为 `ctx:<id>`。CLI: `hxaioa ctx send <群> [文字] --file <路径> [--file ...]` (群密钥同 `hxaioa send --file`), 每个文件一条消息, 正文跟第一个文件, 其余正文 `[文件] 名字`; mime 按扩展名, 认不出看文件头; 某个文件失败只报它 (stderr, 退出码 1), 其余照发, 文件全失败时正文单独发出。

### `POST /api/v1/ctx/working` (需 `read` 权限, #321)

"处理中" 反馈: 触发包送达监听者 (长轮询返回或 WS 推出) 时, 服务端就在该群把机器人标成处理中, 走在线状态的 "输入中" (`presence` 帧的 `typing`, `id` 为 `ctx:<id>`, 名字同回帖显示名), 群成员都看得到, 群设置 `hideTyping` 时不显示; 只在内存, 不落库。两端状态行与右栏都写 "工作中" (协议 `CTX_WORK_LABEL`, `agentWorkParts`)。

桥接 Agent (#681) 不调本接口, 服务端按 `ctx_bridge` 替它算 (切点 `agent.mention.work`, core 协议 `ctxBridgeWork`), 条目同样进 `typing` 且多带 `work: { state, reason?, due? }`: 转发成功是 `working` (`due` = 最新一次转发 + 31 分钟 `CTX_BRIDGE_TIMEOUT_MS`, 回合中它先回的话网关不回调, 不会提前结束); 网关回调 (`message.completed`) 只说明第一条回复写完 (#681 方案 A): done 时发回首段, 条目仍是 `working` (没有 `due`), 服务端接着盯网关会话 (`cloud-agent/bridge-watch.ts`, 插件闹钟按 15 / 30 / 60 / 120 秒退避, 有新回复回到第一档), 后续写完的回复以普通消息 (同读写模式 Agent 发群消息, 不引用) 陆续发回, 游标记在 DO SQLite, 重启续盯不重复; 碰到下一条用户消息或 30 分钟 (`CTX_BRIDGE_QUIET_MS`) 没新回复就停, 条目消失; 回合是否还在进行只由协议 `ctxBridgeTurnOpen` 判; error / interrupted 或转发时网关发不出去是 `failed` 带网关给的原因; 到 `due` 还没回调客户端自己翻成 `timeout` (`ctxWorkOf`), 投递状态同时现算为失败; 截止前 30 秒服务端问一次网关会话 (p9), 还有在生成的消息就记进转发记录的 `done` (`ctxBridgeTurnOpen` 从它再算 31 分钟, 最多到转发后 6 小时), 条目仍是 `working` 带它在做什么, 投递状态写 "它还在跑"; 网关回 `interrupted` / `error` 时会话还在跑同样不判出错; 判了出错或超时后同一 `replyTo` 再回调成功, 回合重开, 回复接上原回合卡 (出错的卡回到进行中) 并照常推送。出错与超时留 2 分钟 (`CTX_WORK_SHOW_MS`)。网关没有回合进行中的回调, 所以不显示中途进度。条目只在内存, 转发与回调时重算并推一帧, DO 重启后第一次推帧时按表重建。 盯梢见网关仍在跑 (#2403) 时心跳也进 `work` 的判定 (切点入参 `facts`, 久没新回复的长任务不在最后回复 31 分钟后消失), 隔 10 分钟以上 (`BEAT_PUSH_MS`) 才推一帧续上; 问网关忙闲问不清退避重查期间带 `work.unsure: true` (两端写 "确认中", 仍是工作中一类), 进出问不清各推一帧。

请求 `CtxWorkingRequest` = `{"room": "g_xxx", "on"?: true}`, 返回 `CtxWorkingResult` = `{"ok": true, "ttl": 120}`。

- `on` 省略或 `true`: 续期, 从现在起 120 秒 (`CTX_WORKING_TTL_S`) 后自动消失; 干活超过 2 分钟时定期调用。
- `on: false`: 立刻清除, 返回 `ttl: 0`。
- 机器人在该群回帖 (`send`) 也会清除。
- 群不可见 403, 没有 `read` 权限 403。

### 调度网关 Agent (需 `dispatch` 权限, #861)

外接令牌勾了 `dispatch` (颁发时选, 默认不给, 协议 `CTX_PERMS_OPT_IN`) 就能看见并调度颁发人自己云 Agent 网关里的 Agent, 相当于给颁发人加一个队友; 只碰颁发人的网关, 颁发人没开云 Agent 插件或网关不是他的 403, 没有 `dispatch` 403。四个接口各过一个切点 (`ctx.dispatch.agents` / `ctx.dispatch.send` / `ctx.dispatch.reply` / `ctx.dispatch.patch`, core 在 `server/src/ctx/dispatch.ts`), 插件可收紧, 换说法或接到自己的通道。不自动派活 (谁闲派给谁), 调度由调用方显式发起。

- `GET /api/v1/ctx/agents[?quota=1][&pick=1][&group=<分组 id, 名或路径>][&platform=<平台>][&full=1]` → `CtxAgents` = `{ agents: [{gateway, gatewayName, agentId, name, accountId?, platform?, groupId?, group?, busy, busySource?, activity?, quotaLeft?, quotaFull?, quotaMeters?, quotaError?, attached?, quotaOut?, quotaResetAt?}], pick?, stats?, groups?, errors?, quotaFill? }`: 颁发人每条网关的 Agent, `group` 是网关侧栏的分组名 (#877); `quotaFill` (#1808 三刀, 带额度时) 每网关一项 `{gateway, known, failing, softFailing, tried, oldestMin?, total, last?}`, 是额度读数簿与顺带补读的概况 (类型见协议 `agent-pick.ts` 的 `CtxQuotaFill`); `busy` 为真有两种来源 (`busySource`): `gateway` 是网关工作区快照报忙 (`activityBusy` / `activityText`, 只在网关桌面界面开着时有, 无头 VPS 网关一直为空, 所以 #877 前全是空闲), `run` 是经本服务派给它的活还在跑 (发送记录 `running` 没超时); 网关报忙时带 `activityAt` (快照里它最近一次活动的时刻, 毫秒, #2254), 看快照陈不陈; `quota=1` 时每个网关只打一次 `GET /quota` (网关侧一次取全部账号, 超时 60 秒), 网关不给整份且账号不超过 20 个才逐个查, 同时最多 4 个在飞 (#877 前每个账号一次子请求, 619 个 Agent 时超出 Worker 子请求上限, 额度全空); 额度按网关缓存 30 秒, 同一网关同时只有一个 `/quota` 在飞, 并发与重试共用它; 列表最多等额度 8 秒, 没回先给上一份 (没有就不带), 这些行 `quotaError` 是 "额度还在取 (网关 /quota 慢), 稍后再查" 且 `errors` 有一条, 请求在后台跑完进缓存, 下次直接用 (#1033 片5, 之前整表跟着网关等满 60 秒, CLI 15 秒超时重试 5 次叠成约 2 分钟); `quotaLeft` 是最紧一项剩余 %, `quotaFull` 是每项都没用, `quotaMeters` 是各项 `{label, used, limit, unit}`; `group` 只列这一组连子孙 (#906: 收 id, 名, 或 `一级/二级` 路径, 也可只写末几级; 不分大小写), `full=1` 只列额度满的 (隐含 `quota=1`); `groups` 是各网关的分组 (带 `parentId`, 树见 #906) 与直属人数; 取不到工作区或额度的网关进 `errors` (`{gateway, error}`), 其余照常列出。`attached` (#1158) 为真是它在 `AIOA使用中` 下 (已接入)。`pick=1` (#1158, 隐含 `quota=1`, 不多打请求) 时经切点 `ctx.dispatch.pick` 另给 `pick` 与 `stats`: `core:` 是协议 `agent-pick.ts` 的 `dispatchPickCore`, 可派的分两档 (已接入有额度, 未使用有额度), 判据是协议 `pickBlock` (#1929): 忙, 仅本地使用, 拒接过, 桥接在跑或卡住, 额度用完, 最紧一项已用超过 85% (`PICK_USED_MAX`), 额度读不出, 按量剩余不到 1M (`PICK_ROOM_MIN`, 总量太小或只有百分比读数) 的都不进 (#1495: 稍大的任务干不完, 未知不当有额度), 同档剩得多的在前, 名字与职位不参与; CLI 的 `failover` / `swap` 自动换人用同一下限; `stats` = `{total, attached, idle, idleWithQuota, quotaOut, quotaLow, quotaUnknown, quotaSmall, busy, working, pending, reusable, busySettled, busyElsewhere}` (`busySettled` 忙但桥接回合已落定, 多为网关快照报忙, `busyElsewhere` 忙但没有本服务的桥接, `busy = working + pending + busySettled + busyElsewhere`, 回合在跑但工作区不通的另计, #2254; `idleWithQuota` 空闲且额度上可派 (同 `quotaBlock`), `quotaLow` 没用完但已用超过 85%, `quotaUnknown` 读不出, `quotaSmall` 总量太小或未知; `working` 只数桥接回合真在跑的, `pending` 数待报到的: 接入说明送到了还没报到, 仍算忙不派, 但没开工不算在干活, #1795)。`quotaOut` (#1158 P3) 为真是额度用完: 这次读数剩 0, 或派活 (`dispatch` / `dispatch-bridge`) 收到过上游 402; `quotaResetAt` 是恢复时刻 (毫秒), 取用完那几项里最晚的 `resetAt`, 没给时按 1 小时算 (`CTX_QUOTA_OUT_HOLD_MS`), 到点再看读数。402 记号只在服务端内存里 (`server/src/ctx/quota-out.ts`, 换实例丢, 下次读数补上), 不落库。标了的经切点 `ctx.dispatch.recycle` 把不忙, 没有有效桥接令牌指着的移到 `未使用/<平台>/额度用完` (名字不动), 移出待命池; 正在干活的只标不移。 额度读数簿 (#1783, #1808, `server/src/cloud-agent/quota-known.ts`): 任何一次读到的账号读数 (整份, 单账号, 网页批量, 网页整份报告, 派前预检, pick 单查, 顺带补读) 都记进去, 行的额度取这次整份读数, 否则读数簿里 6 小时内的; 读数簿按 (颁发人, 网关) 一本落 Hub SQLite 表 `ctx_quota_book` 一行, 有新读数时最多 10 分钟写一次, Hub 回收后读回。整份 `/quota` 失败或超时一次就熔断 30 分钟 (网关级 `errors` 写 "整份 /quota 太慢已暂停 30 分钟, 额度改逐个补读"; Worker 代取清单也不带它), 过点探一次, 成功即恢复。带额度的调用顺带逐个补读: 从空闲候选里挑没读数或读数超过 3 小时的 (已接入在前), 前 24 个排进下一次 Worker 代取清单 (单账号 `GET /accounts/:id/quota`), 下一次交回时 Hub 重放读进读数簿, Hub 不为它等网关 (#1569); Worker 只等 8 秒, 没回的在它后台按 30 秒取完, 这一批一次送回 Hub 读进读数簿 (不等下一次调用); 排过的 10 分钟内不再排 (超时与连不上也一样), 补读按队轮转, 不会每次都排同一批 (#1808 二刀); 没经 Worker 的调用在 Hub 后台补一批 (同时 4 个, 一个网关一批); 网关回错的账号 2 小时内不再补, 行的 `quotaError` 写原因, 还没读到的写 "额度还没读到 (逐个补读中), 稍后再查"。`pick=1` 回填后仍无人可派, 再单查前 3 个额度未知的空闲候选 (已接入在前, 再按上次排的从早到晚), 共等 6 秒, 见 `docs/features/idle-watch.md`。
- `GET /api/v1/ctx/agents/stale` → `{stale: [{id, name, agentId, gateway, room, topic?, why, revoked?}]}`; `POST` 同路径标需重接, 带 `{"revoke": true}` 一并收回 (#2107, 要 `dispatch`; GET 只列不写): 存量污染接入体检, 服务端逐把判颁发人没过期的群范围桥接 (直送过接入说明的), 标过需重接, 接入说明的对话丢了 (老接入换过议题清了对话), 现在的对话不是接入说明的那个, 或这个 Agent 在这把接入直送之后拒接过, 就列出 (POST 时记 `stale`); `revoke` 时收回 (回合真在跑的不动)。不用调度方记名单: 被标的令牌送活一律 409, 调度时自动收回重接。
- `GET /api/v1/ctx/agents/renewed[?gid=&limit=]` → `CtxRenewList` = `{renewed: [CtxRenewAudit]}` (#2142, 要 `dispatch`, 只读颁发人自己的, 新的在前, `limit` 默认 50 最多 200): 自动重接审计。调度 (`dispatch-bridge`) 复用旧接入时换议题或需重接 (见上一条与 #2107), 服务端收回旧令牌并新接 (结果带 `renewed`), 每次落一行 Hub 库 `ctx_renew`: `CtxRenewAudit` = `{at, uid, oldGid, newGid, gateway, agentId, accountId, name, room, topic?, fromTopic?, why, ok, error?}`, `oldGid` 收回的旧令牌, `newGid` 新颁的令牌 (新接没成时为空, `ok: false`, `error` 是原因), `topic` 新议题, `fromTopic` 旧接入所在议题, `why` 触发原因 (换议题, 接入说明的对话丢了, 拒接过, 标过)。`gid` 按旧或新令牌 id 过滤, 核对某把令牌的来龙去脉。只在真的重接时写一行 (同议题原样复用不写), 每次写顺手删 90 天前的。
- `PATCH /api/v1/ctx/agents/{gateway}/{agentId}` `CtxAgentPatchReq` = `{name?, group?, create?}` → `CtxGatewayAgent` (#877, 切点 `ctx.dispatch.patch`): 改名与移组, 经网关自己的工作区元数据接口 (`POST /workspace/metadata`, 与云 Agent 页改分组同一条路) 改, 网关侧栏同步; `group` 收分组名或 id, 没有这个分组 404 (列出现有分组), `create: true` 时新建; 名字与分组名最多 64 字; Agent 没有可匹配的账号 409。
- `POST /api/v1/ctx/dispatch` `CtxDispatchReq` = `{gateway, agentId, text, projectId?, fresh?, title?, cid?}` → `CtxDispatched` = `{messageId, gateway, agentId, accountId?, projectId?}`: 默认发到 Agent 当前对话; `projectId` 发到它账号下的那个对话; `fresh: true` 在它账号下新开对话 (标题 `title`, 默认令牌名)。 收活的 Agent 要有正规接入 (#2061): 颁发人名下没有接这个网关 Agent 的有效令牌 (`target` 同网关同 Agent) 回 409 `ERR_NOT_CONNECTED`, 一条不发, 调度方改走 `dispatch-bridge`; 接了的, 发到的对话没收过初始化说明 (新开的, 或令牌 `inits` 里没有的) 先带提示词 `agent-init` 原文再给活, 并把这个对话记进 `inits`。桥接转发 (群里 @) 同一判据。 桥接转发按对话只交代一次 (#2350): 令牌 `told` 按上游对话 (键同 `inits`) 记上次告知的议题, 规章版本 (含各层版本) 与作用域文件指纹 (规章以外), 只在网关发成功后写, 没变不写; 同一对话的下一条只带变了的事实行: 换议题带 `(这句话在议题 #N「标题」里)`, 回到群流带 `(这句话在群里, 不在议题里)`, 规章变了带 `(本群 id <群> 的规章 vA → vB: 改了「节」, shared=v<rev>.<sha>)` (算不出改了哪节只写版本), 文件变了带新旧 `files=` 指纹; 转发里不带命令, 怎么装载写在 `agent-init` 第 9 版。收过旧版初始化的对话 (`told` 没记版本的按第 8 版, 不随当前版本变) 下一条先补一次 `agent-init-delta`, 只带它没收过的那几条 (#2403, 第 9 版的对话只补第 10 版改写的 Hark 指南)。代发接入说明, 重置, 无损替换切换与撤回都不带旧 `told`, 新对话从全量起; 新开对话 (`fresh`) 不记。 接入说明只进一个对话 (#2107): 直送过接入说明 (`delivered`) 的群范围桥接, 令牌记 `anchor` = 接入说明送到的上游对话 (之前的令牌按 `inits` 第一项, 再按 `target.projectId` 推); 不带 `projectId` / `fresh` 时发到 `anchor`, 要新开 (`fresh`) 或进别的对话回 409 `这把接入不能用: <原因>...这次没有发出去, 已标成需重接`, 一个字不发, 令牌记 `stale` = `{at, why}`。群里 @ 的桥接转发同一硬拦 (回合记失败, 原因同上): 新开的对话只收得到 `agent-init` + 转述, Hark 类 Agent 当外部派单拒接。复制提示词接入 (没直送过) 与范围令牌 (每群一个对话 #723) 不在内, 照上面补 `agent-init`。经切点 `agent.session.send` 发 (与桥接 @ 同一条路), 被上游 403 时自动换 IP 重试 (`cloud-agent.forbidden.retry`, 见 [cloud-agent.md](cloud-agent.md)); `text` 1 到 8000 字。`cid` 是去重键 (#880, 1 到 128 字): 同一令牌同一 cid 10 分钟内只真发一次, 还在发时重试等同一次的结果, 发成了回原结果; 上游 4xx 可用同一 cid 再发, 结果不明 (超时, 连不上, 上游 5xx) 原样回那次的错误, 不再重发。命中同 cid 回的结果带 `dup: true` (#998)。桥接派活 `POST /api/v1/ctx/dispatch-bridge` 也收 `cid?` (#998), 同一令牌同一 cid 10 分钟内只接一次 (不再颁令牌, 不再送接入说明), 重复回原结果带 `dup: true`; `hxaioa ctx dispatch --cid` 显式指定, 不给每次自动生成。
- `GET /api/v1/ctx/dispatch/{messageId}[?wait=秒]` → `CtxDispatchReply` = `{messageId, pending, text?, status?, error?, waited?}`: 在颁发人的网关发送记录里找这条, 再取那个会话里这一回合的全部回复 (`text` 是回合内各条回复按时间拼起来; messageId 认来源前缀 `hark_<id>`; 同一条被重发几次时跳过紧跟着的同文用户消息, #880); `pending` 为真是还在生成或还没回, `status` 是网关回调记下的完成情况 (`running` / `done` / `error` / `interrupted`), 出错或中断时 `pending` 为假并带 `error`; 找不到 404。`wait` (#1169, 0 到 55 秒, 同 `/ctx/stream` 的 `CTX_STREAM_MAX_WAIT_S`) 是 WS 不通时的长轮询回退: 还没回复就挂起, 这条有回复或落定 (与下面 `ctx_ask` 同一事件) 才醒来再取一次, 挂起期间不打网关; 到点回 `pending`。带了 `wait` 的回应有 `waited: true`, 旧服务端没有, 客户端据此决定还要不要自己退避。
- 回复到推送 (#1169): 直连 ask (`POST /ctx/dispatch`) 的网关回调 (或没回调时跟进落定) 到达时, 服务端往全局流 `/api/v1/ctx/stream` 的 WS 推一帧 `ctx_ask {event: CtxAskReply}` (协议 `ctx-stream.ts`), `CtxAskReply` = `{kind: "ask_reply", messageId, gateway, status, ts}`: `messageId` 是发活时回给调用方的那个 (带来源前缀的照原样), `status` 是 `done` / `error` / `interrupted` (`done` 只说明有回复写完, 回合结束没有以取回的 `pending` 为准)。只给切点 `ctx.stream.ask` 放行的连接 (core: 同一颁发人, 有 `dispatch`, 是发起这次 ask 的令牌; 发起者只记在内存 (最近 500 条), DO 换实例后记不得时同一颁发人有 `dispatch` 的令牌都给; 订阅条件按协议 `ctxAskMatches`: `kind` 指定了要含 `ask_reply`, 没指定 `kind` 时带了 `room` / `topic` / `from` / `mention` / `agent` 的订阅不收); 桥接转发 (群里 @, 有 `ctx_op`) 不推。不落库, 没有游标, 断线期间的不补: 订阅方每次连上 (`ctx_stream_hello` 带 `ask: true` 表示服务端会推, 旧服务端没有) 先取一次对账, 之后收到这条的帧再取一次。CLI `ask` / `reply --wait` 与 MCP `gateway_ask` 用它 (`/ctx/stream?kind=ask_reply`, 只收这种帧, 服务端不为它判群消息)。成本: 每次回调对每个在线流连接一次切点判定 (订阅 60 秒缓存), 1 帧 WS 发送; 不新增行写与请求, 取代 CLI 原先每条 ask 3 秒起翻倍 (封顶 30 秒) 的 GET 轮询。
- 回合段推送 (#2350): 桥接云 Agent 的回合卡中间版只在内存 (不写库, #1350), 以前外接流读不到中间段。现在回合卡每接上一段上游回复, 服务端往全局流 WS 推一帧 `ctx_turn {event: CtxTurnSeg}` (协议 `ctx-stream.ts`), `CtxTurnSeg` 是回合卡那条流事件的头部 (群, 议题, 发送者, `seq`, `kind: "card"`) 加 `{turn, n, src, tid, text}`: `turn` 是回合卡的消息 id, `n` 是段号 (1 起, 按卡上 `srcs` 定, 同一条上游消息永远同号), `src` 是上游消息 id, `text` 是这一段的正文。谁收得到同回合卡那条流事件 (同一套读防护与切点 `ctx.stream.match`) 就收这一段; 读副本连接不推。长轮询带 `turn=<上一批的 turnAt>` (第一次 0) 时回应多 `turns` 与 `turnAt`, 有段也马上回; 段在内存环里留 15 分钟 (最多 300 段)。同一段可能重推 (断线重连, DO 回收后按网关会话重建会把本回合各段再推一遍), 下游按 `(turn, n)` 去重。盯梢接上卡才推游标 (接不上退避重接, 卡按上游消息 id 去重不重复), 连续 5 次取不到网关会话卡上动态写 "疑似掉线" 并按 5 分钟兜底再取, 从第一次取不到起过了 31 分钟才把回合写出错, 不再静默停。成本: 每段对每个在线流连接一次读防护判定与 1 帧发送, 不新增行写与请求。

### 自助接入与交接包 (#877)

- `POST /api/v1/ctx/register` `CtxRegisterReq` = `{name, purpose?, project?, account?, product?, room?}` → `CtxRegistered` = `{grant, token, group}`: 令牌要有 `register` 权限 (颁发时勾 "可自助接入群", 默认不给; 令牌页权限行同名, 切点 `ui.ctx.grant.perms`); 经切点 `agent.register.allow` 判 (core: 父令牌有 `register`; `room` 要在父令牌范围内, 父令牌是单群时只能是同一个群且范围原样沿用; 子令牌权限 = 父令牌去掉 `register` `dispatch`, 谁能 @ 沿用) 与 `agent.register.group` 定分组 (core: 自报字段去空白截 32 字, 没报项目用父令牌范围的中文名, 没报用途用产品名, 没报账号 `未注明`); 子令牌是用户触发的云 Agent, 颁发人同父令牌, 有效期不超过父令牌, `group` 与 `parent` 记在令牌上; 不给权限 403, 出范围 403, 本群重名 409。 接进单个群 (父令牌是单群, 或给了 `room`) 成功后, 服务端经切点 `agent.register.notice` 在该群以子 Agent 的身份发一条消息 (core: "<名字> 经 <父令牌名> 自助接入了本群, 归入 <项目 · 用途 · 账号>", 不响铃, 群成员都看得到, 议题范围的发在议题里), 这条就是 "人在群里确认一次" 的可见凭证 (按父令牌的 `register` 权限自动通过); 颁发人在右栏或群资料里这个 Agent 行的菜单里 移出群; 插件可改文案或静默, 切面出错不挡接入; 接进多群的范围令牌不发。群里在读名单 (`GET /chats/{channel}/ctx`) 的每项带 `group`, 两端按它折叠 (切点 `ui.chat.agents.group`)。
- 管子接入 (#1241, 要 `register`): `GET /api/v1/ctx/grants` → `CtxChildren {grants}`, 自己接进来 (`parent` 是自己) 且没过期的子接入; `PATCH /api/v1/ctx/grants/{id}` 只收 `{name?, scope?, perms?}` (别的键 400), 只能改自己接进来的 (否则 404), 过切点 `agent.grant.delegate` (core: 调用方有 `register`, 不能改自己, 新权限是它的子集, 新范围在它范围内, 否则 403), 再走账号会话 `PATCH /api/v1/ctx-grants/{id}` 同一套改法, 回 `{grant}` (`server/src/ctx/children.ts`)。
- `GET /api/v1/ctx/handoff` → `CtxHandoff` = `{progress, conclusions, todos, memory, updated}`; `PUT` 同路径收其中若干段 (`CtxHandoffPatch`, 只改给了的, 空字符串清掉那段), 经切点 `agent.handoff.save` 存 (core: 按令牌 id 存进 Agent 记忆表, 键 `handoff:<令牌 id>`, 四段合计上限 4000 字, 超了 400)。代发接入说明与桥接重置 (#811, 令牌换新但 id 不变) 时经切点 `agent.handoff.inject` 渲染提示词 `agent-handoff` 拼进接入语末尾; 桥接转发不带 (根 AGENTS.md 第 4 节第 9 条)。
- 额度预警与同组切换 (#894, 没有新接口): 服务端每次取到网关账号额度 (右栏 / 成员页的账号额度, 网关整份额度, `GET /ctx/agents?quota=1`) 就判接在这些账号上的单群外接令牌; 用掉的最高一项到 90% (剩 ≤10%, 协议 `QUOTA_LOW_PERCENT`) 时经切点 `agent.quota.low` 在群里发一行系统提示 (core: "<名字> 的<项>已用 N%, 快用完了"), 同一次越线只说一次, 回到线下清掉; 到 100%, 或桥接回合失败且上游原话像额度用完 (协议 `quotaErrorLike`), 经切点 `agent.quota.switch` 定接手的 (core: 同颁发人, 分组 `CtxAgentGroup` 一致, 看得到这个群, 剩得最多且 >0 的那个) 与那一行 (core: "<A> 额度用完, 已切给 <B>, 交接包已带上" / "<A> 额度用完, 同组没有备用, 卡在: <卡点>; 交接包已保存"); 交接包存服务端 (没写进度时记下卡点), 有接手的就把 A 的交接包填进 B 空着的段, 卡住的那条 @ 经 `agent.mention.forward` 原样转给 B, 只加一句事实标注。系统提示行是 `data.systemLine` 为真的事件 (只由服务端填写), 两端画成居中灰字一行 (同 "撤回了一条消息"); 来源 `system:quota`, 响不响铃照常走规则引擎与推送切点。

调用入口: CLI `hxaioa ctx agents [--quota] [--group 分组] [--full] | agent rename|move | ask | reply` 与 `hxaioa ctx mcp` (stdio MCP, 工具 `gateway_agents` (group / full / quota) / `gateway_agent_rename` / `gateway_agent_move` / `gateway_ask` / `gateway_reply`), 见 [docs/client/cli.md](../client/cli.md)。

- `POST /api/v1/ctx/dispatch-bridge` `CtxDispatchBridgeReq` = `{gateway, agentId, room, topic?, name, workspace?, auto?}` → `CtxDispatchBridged` = `{grant, delivered: true, nudged?, placed?}` (#893, 切点 `ctx.dispatch.bridge`): 点名与自动 (#1929): 不带 `auto` 是点名, 只认这一个人 (不让给议题里已有的别人, 忙 / 叫不醒 / 拒接 409, 用完 402 原样报); `auto: true` 是系统自己挑的人 (`hxaioa ctx dispatch auto`, 服务端自动换人), 接前单查这个账号的额度按协议 `quotaBlock` 核, 读不出, 已用超过 85%, 按量剩余不到 1M 的 409 `不可自动派: <原因>`, 议题里已有的人 (#1853) 也要过同一判据才转给它。调度必须走桥接, 不用 `dispatch` 直连派活。`name` 必填, 格式 `业务职位-小名` (`CTX_AGENT_NAME_RE`, 不对 400); 颁令牌前先过切点 `ctx.dispatch.place` (#906, `core:` 把它移到 `AIOA使用中/<平台>/调度中`, 平台取账号的 `platform` 首字母大写, 没有用 `其他平台`, 缺的分组现建, 同时改名, 一次写网关元数据), `placed` = `{groupId, path, name}`; 移组失败 (如路径上的组不是叶子) 按原状态码报 "移组改名失败, 没有桥接" 且不颁令牌, 颁令牌或直送失败时把组和名改回原样。以颁发人名义给该网关 Agent 颁一把桥接令牌 (用户触发的云 Agent, `read` + `send`, 收 @, `target` = 它的网关账号, 范围是 `room` 或 `{room, topic}`), 接入说明 (含它自己的 ctx 令牌, 要 `workspace` 时含工作区登录) 由服务端直送到它账号的新对话, 调度方拿不到令牌明文; 之后在群 / 议题里 @ 它派活。 释放回未使用 (#906, 切点 `ctx.dispatch.unplace`, `core:` unplaceCore): 桥接令牌被吊销 (结议题选删除, 手动吊销, 过期清理, 它自己结束; 颁发失败收回不算) 后, 这个 Agent 还在 `AIOA使用中` 下且没有别的有效桥接令牌指着它, 就移回 `未使用/<平台>/空闲` (`CTX_RELEASE_LEAF`, 缺的分组现建, 名字不动); 已被人手移出 `AIOA使用中` 的不碰; 尽力而为, 失败不挡吊销。结议题选回群待命的仍留 `AIOA使用中`。复用与重接 (#1251, #2107): 同一颁发人在同一群已报到空闲的同一 Agent, 同议题且接入说明的对话还在 (见 `dispatch` 的 `anchor`) 就原样复用, 回 `reused`; 要进别的议题, 或这把接入需重接 (接入说明的对话丢了, 拒接过, 标过 `stale`) 就先收回它, 照新接的走 (新开会话直送接入说明), 结果带 `renewed` = `{from: 旧令牌 id, why}`, 不再改范围复用旧对话。结议题回群 (#881) 与议题内 @ 跟回 (#2087) 改范围时, 直送过接入说明的留在那个对话。 调度令牌读不到该群 403, 网关不是颁发人的 403, 送不到 502 并收回刚颁的令牌; 网关回 402 (额度用完) / 429 (限流) 时原样带回这个状态码与上游原话 (#1158, 协议 `QUOTA_STATUSES`), 调度方据此认成无额度直接换人。 接入劝导 (#893): 同一颁发人之前调度到同一群 / 议题的那把已送达但还没报到时, 再调度不铸新令牌, 回同一把并在原接入对话追发只读劝导 (提示词 `agent-connect-nudge`, 只是读群, 凭证已接好, 登录一次读群并确认; 不进群消息与桥接转发), `nudged` 是已劝次数; 两次至少隔 `CTX_NUDGE_GAP_MS` (2 分钟, 间隔内重复调度不再发), 最多 `CTX_NUDGE_MAX` (3) 次, 用尽 409 让调度方换账号。
- `GET /api/v1/ctx/dispatch/stats` → `RoomDispatchStats` (#1159 按群调度统计, 要 `read`): 只含令牌读得到的群, 近 3 天每群 `{room, name, sent, done, failed, timeout, running, queued}`, 口径见 `docs/features/dispatch-stats.md`; 与会话接口 `GET /api/v1/dispatch/stats` 同一切点 `dispatch.stats.read`, 一次 1 个 Worker 请求 + 1 个 DO 请求, 读行 ≈ 近 3 天落定数 + 此刻开着数。
- `GET /api/v1/ctx/dispatch/handoff-quant?days=14` → `HandoffQuant` (#2420 交接量化, 要 `read`): 只含令牌读得到的群, 近 `days` 天 (1 到 30) 转手, 深度, 乒乓, 假完成, 空转各量的 P50 / P90 / P95 / 最大值与样本数, 加影子检测器按各分位拦会拦多少, 缺的天 `missing` 与原因 `why` (`before` 起记前 / `none` 这天没有交接 / `unread` VPS 取不到, #2608); 与会话接口 `GET /api/v1/dispatch/handoff-quant` (只给主人) 同一切点 `handoff.quant.read`, 口径见 `docs/features/handoff-quant.md`; 归档了的天取 VPS 或 `quant_day`, 还没归档的从观测行现算 (VPS 在时列 VPS, 0 行 CF 读; 退化时读 `handoff_obs` 近 3 天的行)。
- `GET /api/v1/ctx/receipts/stats` → `ReceiptStats` (#1209 回执监听, 要 `read`): 只含令牌读得到的群, 近 3 天 (起点不早于回执上线时刻 `RECEIPT_SINCE`) 每个桥接 Agent `{agent, name, room, roomName, turns, receipts, missed, savedMs, live, listeners}`, `turns` 是应回执回合 (#1228), 该不该回执按回合落定时记下的判定 (#1736 二期, 不看此刻的订阅), `totals.unjudged?` 是落定早于判定记录, 不计入的回合数, 口径见 `docs/features/turn-receipt.md` 与 `docs/features/quant-compare.md`; 与会话接口 `GET /api/v1/receipts/stats` 同。桥接回合落定时服务端以桥接 Agent 身份发一条 @ 给起回合的人 (切点 `agent.turn.receipt`), 读写 Agent 的 `ctx listen` 照普通 @ 收到
- `GET /api/v1/ctx/idle` → `{rounds: CtxIdleRound[]}` (#1918 无人干活对账送达簿, 要 `dispatch`, 只认主人颁发的令牌): 最近 `IDLE_LOG_MAX` (48) 轮, 新的在前; 每轮 `{at, by, force, items, sent: [{room, seq, to, keys}], skipped: [{key, room, topic?, why}]}`, `by` 是 `cron` 或手动触发的令牌名, `to` 是 @ 的调度方名字, `why` 为 `dedupe` (3 小时内提醒过) 或 `no_dispatcher` (没有调度方可 @); 可选 `stale: [{from, to?, why}]` (#28936) 是这一轮因失效没 @ 的调度方名字, `why` 为 `gone` / `superseded` (改 @ `to`) / `deaf` / `dormant`。 可选 `shadow: [{key, kind, room, topic?, thread?, level, evidence, measure?}]` (#2421) 是这一轮 Hub 检测的影子命中 (乒乓 / 等待环 / 超轮 / 超 reply_by / 租约过期, 本该升到第 `level` 级), 阈值报告出来前只记不送; 可选 `advance: {mode, advanced: [{id, title, room, topic?, to?, local?, outcome, err?}], stall?: [{who, same, stalled}]}` (#2424) 是这一轮推进器 (`outcome` 为 `would` 影子本来会派 / `sent` / `no_agent` / `paused` / `failed`; `local` (#2492) 是可派的本地 Agent 里本来会派给谁, 不论开关都只记不派) 与停滞候选; 可选 `localSwap: LocalSwapShadow[]` 与 `localFails: {<失败类>: 次数}` (#2492) 是这一轮本地 Agent 的影子换人记录 (离线又有没回执的指令归 `timeout` 失联; 配了 `ctx.local.lost.after` 且心跳超时的记 `why: "lost"` 归 `timeout`) 与按派活没接成分类的计数, 只记, 不进 `fails`; 可选 `localBeats: [{gid, name, online, silent, lost?}]` 是各本地令牌离最近心跳多久 (毫秒, 影子, 给 L0 定失联阈值)。`POST /api/v1/ctx/idle` `{force?: boolean}` → `{round: CtxIdleRound}`: 当场跑一轮 (先自动换人, 再经切点 `ctx.idle.scan` 判, `ctx.idle.alert` 送), `force` 跳过去重但照样记进去重; 每把令牌每分钟最多 2 次。CLI `hxaioa ctx idle [--run [--force]] [--json]`。
- `POST /api/v1/ctx/pause` `{paused: boolean}` → `{paused}` (#2424 全局急停, 要 `dispatch`, 只认主人颁发的令牌): 同主人设置 `dispatch.paused`, 推 `settings` 帧; 暂停时 `POST /ctx/dispatch` 与 `POST /ctx/dispatch-bridge` 回 409 `已暂停, 未投递`, 群里 @ 转发, 对账换人, 推进器都不投递。CLI `hxaioa ctx pause` / `hxaioa ctx resume`。
- `GET /api/v1/ctx/bridges` → `CtxBridges` = `{bridges: CtxBridgeInfo[], now}` (#998 片5 桥接 Agent 监控, 要 `dispatch`): 列颁发人调度出去且没过期的桥接令牌, 按最后活动倒序; 每个 `{id, name, gateway, agentId, room, topic?, state, reason?, task?: {seq, at}, lastActive, expires, turn?}`, `turn` 是最近一回合的回合状态 (#2350, 同 `CtxMsg.turn`, CLI 在状态后画同一个标签)。`task` 是最近一回合触发那条 @ 的 seq 与转发时间; `lastActive` 取令牌最近使用, 报到, 送达, 转发, 落定里最晚的。`state` 由协议 `ctxBridgeState` 判: `pending` 待确认 (还没报到, 送达后 `CTX_BRIDGE_JOIN_MS` 15 分钟内; 算忙), `working` 进行中 (回合在进行或排队, `reason` 带上游动态), `idle` 空闲, `timeout` 超时未回复 (等回调过 `CTX_BRIDGE_TIMEOUT_MS`, 或送达后过了报到时限还没报到: `reason` 写 `接入说明送达 N 分钟没报到`, 不算忙, #1853), `error` 异常 (投递或回复失败, `reason` 带原因)。只读, 不碰网关。CLI `hxaioa ctx bridges [--json]` 同时并发取 `ctx agents --quota` 的网关忙闲与额度 (只发一次不重试, 最多等 20 秒, `HXAIOA_AGENTS_TIMEOUT_MS` 可改; 取不到照样列, 那几行写 `网关 <id> 忙闲额度未知`, 服务端说额度还在取的写 `额度未知`, 原因进 stderr, `--json` 多 `agentErrors`; #1033 片5), 额度用完 (`quotaLeft` 为 0) 记 `error` (原因 "额度用完", 原来不是空闲的带上原状态); `quotaFull` 是每项都没用 (满额未用), 不改状态; `--json` 每项多 `label`, `busy?`, `quotaLeft?`, `quotaFull?`。
- 换人 (#998): `hxaioa ctx swap [--apply] [--json]` 用上面 `ctx bridges` 的状态找该换的桥接 Agent: 超时未回复记 "未确认", 异常里额度用完 (`quotaLeft` 为 0) 或原因像额度的记 "无额度", 其余投递 / 回复失败记 "502"; 进行中 / 待确认 / 空闲不换。每个经切点 `agent.dispatch.fail` (同 `ctx dispatch` 失败换人) 选接手人, 候选是不是它, 不在别的桥接里, 不忙, 额度读得出且没用完 (`quotaLeft > 0`, 满额未用的也算) 的, 同平台优先, 同一轮不重复给同一人; 给出收回原令牌 (`ctx release <id> revoke`, 按 #906 移回未使用) 与改派命令 (`ctx dispatch <网关/agentId> --room --topic --name`, 报到后 @ 它并引用原派活 seq), 切点放弃或没候选只收回。默认只列不动, `--apply` 收回原令牌, 改派由调度方确认后跑; `--json` = `{swaps: [{id, name, room, topic?, cause, causeText, reason?, task?, release, to?, command?}], applied}`。判定与候选是协议 `agent-swap.ts` (`swapCause` / `swapCandidates`), 打进 `cli/src/agents-compose.gen.mjs`, 与服务端自动换人同一份。
- 自动换人 (#1853): 服务端在盯梢把回合落定为没开工 / 开工后没动静 (`BRIDGE_REASON`) 时马上换, 半小时对账 (`idle-run.ts`) 时再补换送达后过了报到时限没报到的与漏换的 (失败或送达 12 小时内, 没换成的 3 小时后再试); 候选同上, 经切点 `agent.dispatch.fail` (core 协议 `dispatchFailCore`, 插件可改人或放弃), 给接手的在同一群 / 议题开桥接 (切点 `ctx.dispatch.bridge`, 名字用接手人自己的), 收回原令牌, 接手的第一次报到时把原派活那条原样转给它 (只加一句事实标注); 同一件活最多自动换 `AUTO_SWAP_MAX` 2 次。结果写进原转发记录的原因 (`…; 已自动换给 X` / `…; 没有自动换人: 原因`, 没换成的记在令牌上, `ctx bridges` 的原因带上) 并在群 / 议题里发一行系统提示 (结果没变不重发)。
- `POST /api/v1/ctx/grants/{id}/reconnect` (#1821, 需 `dispatch`) → `CtxGrantReconnected` `{ old, grant, workspace, workspaceReport? }` (`protocol/src/v1/ctx-reconnect.ts`): 取消重开颁发人自己接入的桥接 Agent: 吊销旧令牌, 用同一网关, Agent, 群 (或议题) 与名字带工作区重新派一次 (经切点 `ctx.dispatch.bridge`), 议题里留一句 "取消接入并重新接入"。不是颁发人的或已不在 404, 不是桥接或不在群 / 议题里 409, 重新接入失败回原错误并带 "旧接入已取消, 重新接入没成"。CLI `hxaioa ctx reconnect`。网页与安卓群资料里接入人自己点的是 `POST /api/v1/ctx-grants/{id}/reconnect` (登录态, 只有接入人本人, 别人 403), 两扇门共用 `server/src/ctx/reconnect.ts` 的同一份实现。
- `POST /api/v1/ctx/grants/{id}/release` `{"action": "room" | "revoke"}` (#893): 有 `dispatch` 的令牌以颁发人身份处理颁发人自己接入的议题 Agent, 规则同账号接口 `POST /api/v1/ctx-grants/{id}/release` (议题要已结, 过切点 `agent.topic.release`); 不是颁发人接入的 404。开议题与结议题走 [topics.md](topics.md) 的 `POST /api/v1/ctx/topics` 与 `.../close`。

### 协作线程 `/api/v1/ctx/topics/{id}/threads` 与 `/api/v1/ctx/threads` (#2425)

Agent 之间的交接 (委派 delegate / 移交 transfer / 会诊 consult / 评审 review) 是挂在议题下的一条线程, 每步是一条类型化消息 (`protocol/src/v1/thread.ts`): `request` (带交接包 `HandoffPacket`: 目标, 验收, 已做, 已定, 待答, 产物, 约束, 授权, 预算, 时限), `ack` (接收方用自己的话复述), `question` / `answer`, `progress`, `result` (带证据: pr / commit / deploy / test), `accept` / `reject`, `escalate`。谁在什么状态能发什么由状态转移表 `threadStep` (`thread-flow.ts`) 定, 不合规 409。

- `POST /ctx/topics/{id}/threads` (`send`) `{to, mode, packet, parent?, cid?}`: 开线程发 `request`; `to` 写本议题里能被 @ 的 Agent 名字或令牌 id, 先过切点 `thread.open.allow` (core: 接收方看得到议题, 收 @, 允许发起方的颁发人 @ 它, 移交要发起方是议题负责人)。同一发起方同一 `cid` 回原来那条 (`dup`)。
- `POST /ctx/threads/{id}/msgs` (`send`) `{kind, ..., cid?}`: 发 ack / question / answer / progress / result / accept / reject; 每线程 `seq` 单调, 同一发送方同一 `cid` 重发回同一个 `seq`。`ack` 过切点 `thread.ack.check` (影子, 只记不拦); 移交线程的 `ack` 再过切点 `thread.transfer.owner` (#2501, core 协议 `threadTransferOwner`): 议题负责人 `owner` 换成接收方, `owner.parent` 记发起方, 租约按原时长从此刻顺延, 负责人当时已不是发起方就不改。`accept` 经切点 `thread.result.writeback` 写回议题卡 (#2501, core 协议 `threadWriteback`): 委派 / 移交 / 会诊 `accept` 一条 `result` 时, 证据并进 `delivery` (按 kind+ref 去重, 已有的不动; state: 实测按退出码 `passed` / `failed`, 其余 `accepted`), 交接包 `acceptance` 每条落到议题卡 `acceptance` (同文的补 evidence, 没有的新增 `unknown`, 不改 passes), 来龙去脉追加一行结论, 以发起方 (writer `agent`) 写; 评审的 `accept` 把交接包列的验收 (没列就是议题卡上全部未通过的) 写 `passes: yes`, 记谁 (`by`, 显示名进 `via.name`), 何时 (`at`) 与来自哪个线程结论 (`via: {thread, seq}`, #2548), 以评审方走验收路径 (writer `review`, 过 `topic.acceptance.judge`; `via` 与 passes 一样只有验收路径能改, 回读再写不带 `via` 时保留原来源)。写卡失败不影响这条 accept 本身。
- `POST /ctx/threads/{id}/escalate` (`send`) `{why, text}`: 手动升级, 目标经切点 `thread.escalate.route` (core: 父线程的发起方, 再议题负责人的上级, 到顶是颁发人; 切面给 `rcpts` 就发给全部)。
- 多收件人升级 (#2545): `escalate` 消息的 `to` 是第一个收件人, 多于一个时 `rcpts` 写全部 (旧数据只有 `to`, 协议 `escalateRcpts` 取全部); 每个收件人各进信箱 (第一个记在消息行, 其余记 `ctx_thread_cc`), 议题里那条 @ 全部 (切点 `thread.deliver` 入参 `mentions`)。Hub 检测第一级 (L5) 发给这个群的全部总调度。
- `POST /ctx/threads/{id}/claim` (`send`) → `{escalation, dup?}`: 升级收件人之一接手这条线程最近一次发给它的升级, 经切点 `thread.escalate.claim` (core: 没人接手放行, 先到先得; 议题里留一条静音提示 "<名字> 接手了升级 (<原因>, 线程 <id>)" @ 其余收件人); 别人已接手 409, 没有发给它的升级 404, 自己接过回 `dup`。接手不改线程双方。
- `GET /ctx/topics/{id}/threads` → `{threads, escalations}` (有线程 seq `tseq` 的升级带 `reads: [{id, name, read}]` 与 `claim?: {by, name, at}`; 已读 = 该收件人的送达游标过了那条: 取过信箱, 读过线程或接手过); `GET /ctx/threads/{id}?after=seq` → `{thread, entries}` (给线程的一方, 以及这条线程升级的收件人; 收件人读过记已读)。人在议题页读: `GET /chats/{群}/topics/{id}/threads`, `GET /chats/{群}/threads/{id}` (同一处理函数)。
- 人点 "升级给我" (#2567): `POST /chats/{群}/threads/{id}/escalate` `{text?}` → `{thread, entry, dup?}`, 主人与子号能用 (接入 key 403); 原因记 `manual`, 收件人是点的人自己, 与总调度第一级 (#2516) 同一段: 以系统身份在议题里落一条 @ 他的升级, 线程转 `escalated`, 升级账本记一条; 线程已结束 409, 同一人在他升级过的线程上再点回原来那条 (`dup`)。
- 投递 (切点 `thread.deliver`, core): 每条消息落成议题里一条 @ 对方的群消息 (`data.thread = {id, seq, kind}`, 正文是 `renderThreadEntry` 的纯文字, 只陈述内容), 之后走现成送达: 本地 Agent 经 `ctx listen` 触发包, 接了网关的云 Agent 经桥接转进它的对话; `hop` 取线程的委托深度 (顶层 1, 子线程 +1), 不随轮数长。
- 持久信箱 `POST /ctx/threads/inbox` → `{entries, more}`: 发给我且过了送达游标的, 按线程与 `seq`; 离线期间的上线后按 `seq` 补到; `request` 在接收方回 `ack` 前一直在, 别的取过一次算送达。CLI `hxaioa ctx thread inbox --wait 秒` 空时挂一条全局流等 @ 我的推送再取。
- 存储在 Hub 的库 (`ctx_thread` 线程, `ctx_thread_msg` 消息, `ctx_thread_seen` 送达游标, `ctx_thread_cc` 多收件人升级的其余收件人, `ctx_thread_esc` 升级账本); 每条消息 1 行插入 (加索引) 与线程 1 行改写, 另有那条群消息本身。
- 与交接包 `/ctx/handoff` 的区别: `/ctx/handoff` 是 Agent 写给下一个自己的备忘 (换对话或重置时拼进接入语), 没有对方, 不当同伴契约; 同伴之间只用线程的 `HandoffPacket`, 两者字段不互相复用。
- `ctx ask` / `ctx reply` 是会诊的别名 (下一版删): 只问颁发人网关里的云 Agent, 不挂议题, 发出时记成线程 `ask:<messageId>` (topic 0), 回复到时记成它的 `answer`。

### 插件动作 `/api/v1/ctx/plugin-actions` (需 `read` 权限, #1170)

`GET /api/v1/ctx/plugin-actions` → `PluginActionList {actions}`: 颁发人账号启用的插件里的只读动作, 加这把令牌 `actions` 里放行的写动作; `POST /api/v1/ctx/plugin-actions/{插件}/{动作}` 执行一条, 令牌没放行的写动作 403。`CtxGrant.actions` (#2273) 只有服务端插件颁令牌时能填 (`server/src/ctx/grant-actions.ts` 的 `pluginGrantActions` 核对每条都是发起插件自己清单里标了 `write` 的动作), 颁发接口的请求体里填了也不进令牌; 用户手动接入的令牌没有它, 写动作照旧 403 (代码评审每轮颁的令牌只放行 `hengxin666.codereview.submit`)。令牌当成颁发人账号下一把只读的群 key (`events:read`, 群范围令牌只碰那个群, 每分钟 60 次), 执行仍走 `runAction` 与切点 `plugin.action.run` (`server/src/ctx/plugin-actions.ts`), 会话接口见 [plugins.md](plugins.md)。

### `GET /api/v1/ctx/workspaces?prompt=` (需 `read` 权限, #749)

这把令牌能用的工作区, 结果 `AgentWsList {workspaces, order, granted}` (`protocol/src/v1/plugin-hxoa-pick.ts`), 由切点 `agent.workspaces` 给 (core 空, hxoa 插件填, 见 `docs/api/hxoa.md`): 范围按 群 > 域 > 项目 解析到的映射绑定, 同一 git 远端的工作区跨机器合成一项 (`key` 是归一后的远端, 没有远端时 `local:<接入>/<工作区>`), `pick` 是按全局机器顺序在线的第一台 (都离线给第一台, `online: false`), `candidates` 是全部机器; `granted` 为真 (接入时开了工作区, 看授权上的 `workspace` 标记) 且这一项是主人直授给这把令牌的 (群资料工作区浮窗勾选或 `POST /ctx/workspaces` 开通, 表 `hxoa_grant_ws`; #1316) 才有 `login`, 只经映射解析到的项只列名称, 机器与在线状态, `note` 说明没直授 (`HXOA_PROFILE=<profile> hxoa --base .. --login ..`, 挑中机器上没有它的连接令牌就当场建一把); `prompt=<profile>` 只给那一项带上那台 hxoad 生成的连接提示词。主人撤掉绑定后再查就没有, 那几把连接令牌同时收回。网页指引 `/agent-setup/<令牌>`, 代发的接入说明与派活初始化 (切点 `workspace.context`, `agent.grant.login`) 照同一条规则, 没直授的只列名称不带登录 (#1327)。命令行 `hxaioa workspaces`。


内部路径 `POST /api/v1/ctx/workspaces/fill` (#1590, #1673, 不给调用方用): Worker 收到 `GET /ctx/workspaces` 先带 `X-Aioa-Gw-Plan` 问 Hub 要出网清单, 并行取完后带 `X-Aioa-Gw-Fill` POST 到这里, Hub 在这些结果的作用域里照原路列工作区, 收回 / 补标记成代做清单经回包头 `X-Aioa-Gw-Side` 交 Worker; Worker 做完带 `X-Aioa-Gw-Later` 再 POST 回来只记账 (回 204)。两个头都不带 404。细节见 [workspace-mapping.md](../design/workspace-mapping.md)。
### `GET /api/v1/ctx/kb?q=&source=&limit=` (工作区知识库, #953)

`q` 必填 (最多 200 字, 按空白切词, 每个词都要出现, 不分大小写); `source` 逗号分隔, 不给是全部可用来源, 给了没有的 400; `limit` 默认 8 最多 20。结果 `CtxKbResult {q, hits, sources}` (`protocol/src/v1/kb.ts`), 每条 `KbHit {source, ref, title, snippet, at, score, room?}`, 引用写法 `[kb:<source>:<ref>]` (`kbCite`)。先过切点 `ws.knowledge.sources` (core: 内置 `topic` 议题, `handoff` 交接包) 再过 `ws.knowledge.search` (入参带 `rooms` = 过了 `agent.read.guard` 后能读的群; core: 这些群里的议题 (含已结) 匹配标题, 目标, 现状, 经过, 结论, 议题范围令牌 (#844) 只看它的议题; 自己的交接包匹配 关键结论 与 长期记忆 两段; 分数高与新的在前)。不建表, 每次 0 行写; 摘录最多 300 字, 全文用原通道读 (`ctx topic`, `ctx handoff`)。命令行 `hxaioa ctx kb "<问句>" [--source ..] [--limit n]`。群里的引用 (第二切片): `POST /ctx/send` 与桥接回合卡发进群的正文里有 `[kb:来源:引用]` 时, 服务端经切点 `ws.knowledge.cite` 按发消息的令牌核对, 结果挂进 `data.kb` (`KbRef[] {source, ref, ok, title?, room?, topic?}`, 去重最多 8 个, 只由服务端填写, 正文不改); core: 议题要这把令牌读得到且就在发到的这个群才 `ok` 并带标题与议题 id, 别的群的议题, 交接包, 认不出的来源都只给 `ok: false` 不带内容。设计与后续片 (机器侧 `repo` / `pr`, 群精选, 两端画引用) 见 [docs/design/workspace-knowledge.md](../design/workspace-knowledge.md)。

### 表情反应 `/api/v1/ctx/events/seq/{seq}/reactions` (#999 片3)

同 `PUT/DELETE/GET /api/v1/events/seq/{seq}/reactions` (请求, 回包 `{seq, reactions}`, 幂等与 400 校验见 #999 接口约定), 给外接令牌用: `PUT` body `{emoji}` 贴, `DELETE ?emoji=` (或 body) 取消, 都要 `send` 权限且消息所在群在令牌范围里, 贴的人是它的机器人身份 `ctx:<令牌 id>`, 过切点 `message.reaction.set`; `GET` 同读接口 (过 `agent.read.guard`)。读不到这条 404。CLI `hxaioa ctx react` / `ctx reactions`

### 投票 `/api/v1/ctx/polls` 与 `/api/v1/ctx/events/seq/{seq}/poll` (#1033 片8)

最小可用投票, 契约在 `protocol/src/v1/poll.ts`, 服务端 `server/src/polls.ts`:

- `POST /ctx/polls` body `{room, question, options, multi?, topic?, reply?}` 发起: 问题 1 到 200 字, 选项 2 到 10 个 (每个 1 到 80 字, 不重复), `multi` 默认单选。发进群的是一条普通消息 (正文 `📊 投票: 问题` 加编号选项, 不认投票的端也看得懂), `data.poll` 带投票本身 (只由服务端填写); 判权与议题规则同 `POST /ctx/send` (要 `send` 权限, 群在令牌范围里, 议题范围令牌只能发进它的议题)。先过切点 `message.poll.create` (入参群, 发起人, 问题, 选项, 多选; 可改或 `skip` 拦下, 拦下回 403; 改过的再按同样规则校验)。回 `{seq, poll}`
- `PUT /ctx/events/seq/{seq}/poll` body `{choices: [选项下标, 从 0 起]}` 投票: 把自己这票整个换成 `choices`, 空列表即撤回, 和原来一样不写库 (幂等); 单选投多个, 越界, 不是投票的消息都 400。要 `send` 权限且群在令牌范围里 (范围外 403, 读不到 404), 投票人是机器人身份 `ctx:<令牌 id>`, 过切点 `message.poll.cast` (可改 `choices` 或 `skip`)。原地改这条不换 seq, 推 `{t: "poll", channel, seq, poll}` 给收这条消息的连接。回 `{seq, poll}`
- `GET /ctx/events/seq/{seq}/poll` 看结果: 同读接口 (过 `agent.read.guard`), 只读令牌也能看; 回 `{seq, poll}`, `poll = {question, multi, by, options: [{text, users: [{id, name}]}]}`

CLI `hxaioa ctx vote create|cast|show`。还没做: 账号 (Web / 安卓) 侧的投票接口与投票卡渲染, 结束投票与匿名投票。

### 消息编辑 `PUT /api/v1/ctx/events/seq/{seq}/edit` (#1033 片6)

同 `PUT /api/v1/events/seq/{seq}/edit` (body `{text}`, 回改好的整条消息, 带 `edited {at, count, history}`, 校验见 [chat.md 消息编辑](chat.md)), 给外接令牌用: 要 `send` 权限且消息所在群在令牌范围里, 只能改它自己 (`ctx:<令牌 id>`) 发的, 别人的 403, 读不到 404; 过切点 `message.edit`。原地改不换 seq, 不重新 @ 不响铃。CLI `hxaioa ctx edit <seq> <文字|->`, 群密钥同等能力 `hxaioa edit <seq> <文字|->`

### 群内消息置顶 `/api/v1/ctx/msg-pins` (#1033)

同 `/api/v1/chats/{channel}/msg-pins` (回包, 幂等, 400 / 404 见 chat.md "群内消息置顶"), 给外接令牌用: `GET ?room=<群>` 列表 (同读接口, 过 `agent.read.guard`, 群不在范围里 403); `PUT /api/v1/ctx/msg-pins/{seq}` 置顶, `DELETE` 同路径取消, 群由消息定。判权过切点 `msg.pin.allow`: 令牌的群角色按颁发人 (主人是群主, 子号看成员表), `via: "ctx"`, `perms` 是令牌权限; `core:` 要 `send` 且颁发人是群主或管理员, 否则 403 带原因。置顶人记成机器人身份 `ctx:<令牌 id>`。CLI `hxaioa ctx pin` / `ctx unpin` / `ctx pins`

### `GET /api/v1/ctx/file/{id}[?seq=消息]` (需 `read` 权限, #1047)

外接令牌取群里的图片与文件。`id` 是消息附件 `file:<id>` 里的文件 id, 或消息 seq (纯数字, 取那条消息的文件, 一次请求); 有 seq (路径或 `?seq=`) 时那条消息要读得到 (同 `ctx thread`, 过 `agent.read.guard`, 过滤器 drop / mask 掉的当没有) 且附件就是这个文件, 群按消息算 (转发进来的也行); 不带 `seq` 时文件所在的群要读得到, 只读议题的令牌必须带 `seq`。之后过切点 `agent.file.read` (core: 原样放行; 插件回 `skip` 时 403 带 `reason`)。回 `CtxFileLink` = `{"url", "expires", "name", "mime", "size"}`: `url` 是短时地址 (R2 是带票据的相对路径 `/api/v1/files/{id}/data?...`, 不带令牌; Drive 是它给的签名地址), 字节不经本接口转。群读不到 403, 文件不存在, 没传完, 消息读不到或不带文件 (不带这个文件) 404, 没绑存储 503。CLI `hxaioa ctx file <seq|文件 id> [-o 路径|目录] [--force] [--json]`。

### `GET /api/v1/ctx/turn/{seq}` (需 `read` 权限, #1117)

派活回合的结果: `seq` 是起回合那条 @。回 `CtxTurnResult {seq, room, agents: [{id, name}], replies}` (`protocol/src/v1/ctx.ts`), `replies` 只含被派活 Agent 在那条 @ 下的回复, 字段同 `ctx thread` 的消息。群要可读 (读防护), 每个被派活 Agent 的 done 帧要过切点 `ctx.stream.op` (core: 协议 `ctxOpMatches`, 订阅条件按 `kind=op_state`); 不受议题范围限制, 收得到状态就读得到结果。不是派活回合或没有放行的 Agent 回 404。CLI `hxaioa ctx sub` 落定后读它。

### 自助线上测试群 `/api/v1/ctx/e2e-rooms` (需 `send` 权限, #1195)

验群密钥链路 (watch / next 走 `/ctx/stream`, 删 key 断开) 不用主账号凭证: 外接令牌自己建一次性测试群, 在里面颁限时群密钥, 验完删群。实测脚本 `tools/e2e-key-stream.mjs` (`AIOA_SERVER` + `AIOA_CTX_TOKEN`)。

- `POST /ctx/e2e-rooms` `{ttl?}`: 建群, id 前缀 `e2e-ctx-`, `ttl` 30 到 1800 秒 (默认 600); 每把令牌同时 1 个 (多了 409), 全站同时 3 个 (多了 429)。回 `{channel, title, expires}`。
- `POST /ctx/e2e-rooms/{群}/keys` `{name?}`: 颁群密钥, 读写白名单只有这个测试群, 与群同时过期; 每群最多 2 把 (多了 429)。回 `{key, keyId, name, expires}`, 密钥只这一次给出。
- `POST /ctx/e2e-rooms/{群}/messages` `{text}`: 以颁发人身份在测试群说一句 (watch / next 默认只被人叫醒; 正文里 `@密钥名` 记进 mentions), 静默路由不推送。
- `GET /ctx/e2e-rooms/{群}`: `{keys: [{keyId, name, expires, ws, next}], listening, messages}`; `ws` 是这把 key 连 role=chat 的次数, `next` 是调 `/chat-agent/next` 的次数。
- `DELETE /ctx/e2e-rooms/{群}/keys/{keyId}`: 删 key, 正在用它订流的连接收 4401。
- `POST /ctx/e2e-rooms/{群}/members` `{count, names?}` (#1295): 造一次性测试成员进群, 进群时间按 names 顺序, 不够的写 "测试成员 NN"; 每群测试账号最多 80 个 (多了 429)。回 `{members: [{id, name, display}], total}`, 推 `chat_sync` 带 `roster` 增量。
- `POST /ctx/e2e-rooms/{群}/session` (#1295): 测试员 (本群管理员, 一次性账号) 的一对令牌 `{user, access, refresh}`; 把 refresh 写进浏览器 localStorage `aioa.refresh` 即以测试员登录已部署 Web 看这个测试群 (验 @ 名单, 成员列表这类要登录的界面)。造数脚本 `tools/e2e-at-roster.mjs`。
- `DELETE /ctx/e2e-rooms/{群}`: 删群 (同删除群: key 作废, 消息清掉, 群资料只留墓碑), 测试群 (前缀 `e2e-ctx-`) 里 key 的旧入口计量行一起删, 不留进主人的下线证据; 回 `{deleted, keysLeft, agentsLeft, messagesLeft, usersLeft}`, 测试账号一起删, 后四项应为 0。

只认测试口建的, 而且是本令牌建的群: 真实群, 别的令牌的测试群, 已过期的一律 404。到期由 DO 闹钟删群 (不加轮询), 建新群前也顺手删掉已过期的。

### `GET /api/v1/ctx/cf[?prev=1]` (需 `read` 权限, #1106)

调度方自己拿 CF 计量, 不用主人登录。回 `CtxCfReport {prev, usage?, usageError?, sql?, cover?, full?, fullError?}` (`protocol/src/v1/cf-usage.ts`): `usage` 与 `GET /api/v1/cf/usage` 同形 (全账号 Worker 请求, DO 请求, DO 时长, DO 与 D1 行读写对照每日免费额度, 当天带按 worker 拆分), 服务端缓存 10 分钟; `sql` 与 `GET /api/v1/cf/sql` 同形 (Hub 按 "入口 + 语句" 的行读写, 唤醒次数, 每个入口次数)。`prev=1` 两份都换成前一天 (UTC 日), 前一天的用量不按 worker 拆。CF 查不到时只给 `usageError`, 不影响 `sql`。`full` (#1511, `CfFullLoad`): 满载推算, 读已有的全账号按小时时段序列 (与 CF 额度页共用, 缓存 5 分钟; `prev=1` 取那天整天), 五项 (行写, 行读, DO 请求, DO 时长, Worker 请求) 各取已结算小时 (取数时刻减 20 分钟往前的整点, 前一天到日末) 里的峰值 `peak` × 24 = `full`, 红线 `red` = 免费额度 × 10%, `gap` = `full − red` (正数是超); 行读写两项带峰值小时的回收丢段 `lost` (#1663 起封顶到该小时残差, `cover.lostIn` 是同桶里已进入口、不算丢段的那份), 末尾带当天 `lost` / `outside` (已在账单里, 不进任何入口); 查不到只给 `fullError`。`sql` 里 #1496 前的老格式 `其他 | 其他` 行读出时入口名是 `#1496 前遗留` (存的不动), rest 的 `其他` 只剩满 24 个入口时被淘汰的轻入口。过切点 `agent.cf.read` (core: 颁发人账号还在就现取, 与他登录读 `/cf/sql` 同一份; 插件回 `deny` 时 403)。只给数字与语句模板, 不带 CF 令牌, 不带参数值; 每次 1 个 Worker 请求 + 1 个 DO 请求, 不建表, 最多读 1 行 (计量存档)。网络等待不在主 Hub 里 (#23111): 带令牌且配了 CF 令牌时, Worker (`cfViaWorker`, `server/src/ctx/cf.ts`) 先并行取用量, 满载曲线, 账单对象与 HxoaWatcher 计量 (与主 Hub 自己取同源同缓存), 再带内部头 `X-Aioa-Cf-Fill: 1` 一拍 POST 到主 Hub 的 `/ctx/cf/fill`; 主 Hub 照旧鉴权, 取本地计量, 对账 (子号 Hub 计量与流水补回仍在主 Hub), 出整份报表, 2 MB 级的报表不在 Worker 里解析 (免费计划 Worker CPU 10 ms)。有切面时代取的不用, 照原路现取; 外部直接打 `/ctx/cf/fill` 回 404, 内部头外部带来的在入口剥掉。命令行 `hxaioa ctx cf [--prev] [--top n] [--entry 关键词] [--json]`, 只在要用时跑, 不要定时跑。

### 任务看板 `/api/v1/ctx/board` (#1062)

- `GET /api/v1/ctx/board[?mine=1][&all=1]` (需 `read` 权限): 读颁发人看板上各派活方的活, `mine=1` 只看自己那组。默认只列顶层: 父项也在列表里的子项不列; `all=1` 全列, 每条带 `parent` 与 `after` (都写成活 id, 与写入时一样)。
- `POST /api/v1/ctx/board {items}` (需 `send` 权限): 一次 1 到 20 条, 只写自己那组, 按 id 新建或更新, 没给的字段不动, 没有删除。字段: `id` `title` `state` `note` `repo` `issue` `who` `link` `after` `parent` `topic`。 落定不等于完成 (#2310 #2422): 外接令牌把一条改成 `done` 一律回 403 `完成要由验收路径写, 请写 needs_verify 并附 PR 链接` (负责人与派活方都一样); 做完写 `state: "needs_verify"` 并在 `link` 附 PR。`done` 只有验收路径能写: 评审节点通过且该 PR 的 CI 全绿时服务端自动改 (行说明带 `repo#pr@sha`), 或主人在 App 里手动勾。群里 Agent 经通用 pdata (`hxaioa todo done`), 插件动作与旧待办接口写看板分组的行同样拦 (生活待办只拦负责人勾自己的活); 判据先过同步切点 `task.done.guard` (core:verify-only) 再过 `todo.done.check`。 写到的行挂了议题 (`topic` 或标题 `议题#N`) 时同步转写成该议题的子项 `children` (#2495, 切点 `topic.child.write`, 见 [topics.md](topics.md)), 看板接口不变。
- `parent`: 父项的活 id, 只能挂到自己那组已有的活 (或同一批写的活) 上, `null` 挂回顶层; 只给 `{id, parent}` 不动标题, 状态, 前置与说明。拒绝 (400): `父项 <id> 不在你这组的看板上` (不存在或属于别组), `不能挂到自己下面`, `父项成环: a -> b -> a`。
- 存储: `parent` 与 `after` 落库为全行 id (`b.<令牌 id>.<活 id>`, 并进别条的用那条的行 id), 点子待办的树形与关系图按它连线; 旧数据里存成活 id 的 `after` 在这一条下次写入时顺手换成全行 id, 同一行一起写。每条仍只写 1 行, 不另扫整组。
- `topic` (#2149): 关联的议题 id, `null` 清掉。议题结单 (done) 时关联的未完成活自动改已完成, 放弃 (dropped) 时改放弃; 主人点头同议题的评审件时, 待进行与挂起的改进行中; 说明前面加一行原因 (切点 `todo.topic.follow`, 由内核切点 `topic.settled` 与评审件点头触发)。没写 `topic` 的存量活认标题里的 `议题#N`。

### 本群待办 `/api/v1/ctx/todos` (#2149)

- `GET /api/v1/ctx/todos?room=<群>[&topic=<议题 id>]` (需 `read` 权限, 令牌范围要看得到该群, 同读议题的闸; 议题范围的令牌只能按它的议题读): 回 `{ room, topic?, todos }`, `todos` 是颁发人账号里这个群的待办, 加看板上关联到本群议题的活 (看板行 id 是 `b.<令牌 id>.<活 id>`, 带 `lead`)。给了 `topic` 时群可省 (按议题定群), 只回关联这个议题的 (`topic` 字段等于它, 或没写 `topic` 而标题写着 `议题#N`)。颁发人没启用点子待办 404, 看不到的群 403, 议题不存在或看不到 404。op `read.todos` (切点 `op.read.todos.run`), CLI `hxaioa ctx todos <群> [--topic id]`。
- `GET /api/v1/ctx/ledger[?room=<群>][&topic=<议题 id>][&stage=<阶段|fake|waiting|rejected>][&before=<游标>][&limit=N]` (需 `read` 权限, #2259): 外接令牌读全局盘面 (原落实总账), 形状同 `GET /api/v1/bindings` (`{ rows, summary, known, next? }`), 只含令牌范围看得到的群, 另加令牌主人手工登记的行 (`ledger:<uid>`, #2622, 执行者据此读到主人打回的 `review.note`), 议题范围的令牌只给它议题下的原话; 每行多 `notices`: 这句原话已发的落实提醒 `{ step, id, ts }` (`step` 是 `merged` / `deployed` / `verified` 或 `fake-open-pr` / `fake-no-deploy`, 去重键 `群:seq:步`, 同一步只会有一条, 用来核重放不重发)。看不到的群 403, 议题不存在或不在范围 404。op `read.ledger` (切点 `op.read.ledger.run`)。
- 原话即待办 (#2259): 颁发人是主人时, `todos` 还带本群主人原话绑定读时生成的待办 (id `ledger-<原话 seq>`, 标题是原话, `lead` 是 议题 / issue / PR / 阶段, 到实测或原话没写实测时到部署算完成, 议题结单 / 放弃跟着完成 / 放弃; 同群已有手动待办的 `src` 或 `topic` 指着它时不重复出), 不落库, 写这类 id 一律 400 (切点 `todo.ledger.rows`)。

## 5. 触发规则

1. 消息落库后判断: `mentions` 含 `ctx:<id>` (结构化 @, 不靠正文匹配, 一条消息对一个机器人最多触发一次), 发送者不是这个令牌自己 (只排除自己; 同一颁发账号的机器人之间可以显式 @ 交接, 用户 2026-12-05, #321)。
2. 发送者要在令牌的 `mention` 允许范围内 (`CtxMention`, 颁发时设, 可改), 不在的 @ 静默不触发:
   - `{"mode": "self"}` (默认, 老令牌没有该字段也按它): 只有颁发账号本人。
   - `{"mode": "all"}`: 看得到本群的所有人, 也包括别人的 Agent 与其它外接机器人。
   - `{"mode": "list", "users": ["u_xxx"]}`: 名单里的账号 (1 到 100 个, 必须存在) 加颁发账号本人。
   - 发送者按消息的 `by` (账号 id) 认; 外接机器人发的按它的颁发账号认 (所以默认 `self` 的机器人能被同一颁发者的其它机器人 @); 其余没有 `by` 的 (Agent, 插件) 只有 `all` 放行。
3. 人引用机器人的消息由客户端补上 `ctx:<id>`, 算触发; 机器人引用回帖只补被引用人的 @, 不补机器人 (见 send), 机器人之间只靠显式 `mentions` 交接 (参考 multica)。`@全体` 和 @ 颁发账号本人不算。
4. 断链: 机器人 (外接机器人与 Agent, `isBotSource`) 发的消息 `hop` 超过 4 (`CTX_HOP_MAX`) 不再触发任何机器人, A 与 B 来回互 @ 最多接力 4 次 (同一颁发者的两个机器人也一样)。断链不再静默 (#2425, 切点 `ctx.hop.overflow`): 影子期断链照旧, 但这条消息记一条升级 `escalate{why:"hop", shadow:true}` 进线程升级账本 (`ctx_thread_esc`, 同一条只记一次), 在议题里留系统行 "接力超过 4 层已停, 请改用协作线程"; 阈值与是否保留 4 层等 #2420 的分布。Agent 之间多轮交接改用协作线程 (第 4 节 "协作线程")。定时巡群的云 Agent 只处理人发的消息 (`isHuman`), 也不能在消息里写 @, 所以现在不会被机器人触发, 也触发不了机器人; 它经 `POST /api/v1/messages` 发的消息同样带 `hop` (引用与 `covers` 里最深的 + 1, 都是人发的则为 1, #330), 以后给它 @ 的能力也不会绕过断链。
5. 消息所在群必须对令牌可见 (同第 2 节), 且过滤器没有 `drop` 它。
6. 只有命中的监听连接被唤醒, 其余消息不唤醒任何外接连接。

## 6. 令牌管理 (设置页, 账号登录)

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/ctx-grants` | `CtxGrants` = `{"grants": CtxGrant[]}`, 只列自己颁发的 (含已过期, 带 `expires`) |
| `POST /api/v1/ctx-grants` | `CtxGrantCreate` = `{kind?, name, scope, perms, triggers?, filter?, ttlDays?, mention?, product?, workspace?, target?, task?}` → `CtxGrantIssued` = `{grant, token: "hxc_...", prompt, workspace?}`; `kind` 是 `local` / `cloud-user`; 没给时按 `product` 推导 (只在一张清单里的产品, 协议 `tokenKindOf`), 认不出或别的值 400, 不兜底成本地 (#586); `name` 去首尾空白后 1 到 `AGENT_NAME_MAX` (32) 字, 空白或超长 400; 范围是群时只与这个群里的 Agent (在读的令牌, 含别人的与覆盖本群的项目 / 工作区 / 域令牌, 与本群定时巡群) 判重名, 409 `AGENT_NAME_TAKEN`; 其它范围与范围内它读得到的每个群里的 Agent 判重名, 同样 409 `AGENT_NAME_TAKEN` (#593), 与我在同一范围没过期的令牌重名也 409; 我在范围外的群用过的名字不算; 判重名与落库之间没有 await, 同名请求并发时只成一个 (#592); 重名按协议 `agentNameKey` (去首尾空白, 不分大小写) 判; 不给时用产品名 (点 其他 用种类名) 并避开这些名字 (加序号); `perms` 超出种类上限 (`permsAllowed`) 400; `ttlDays` 默认取设置键 `ctxTtlDays` (默认 90, 上限 365, 见下); `product` 是主人在接入窗口里点的产品 (#413 #571): 本地 Agent 取 `CTX_PRODUCTS`, 决定网页指引用哪条提示词 (`CTX_PRODUCT_PROMPT`), 不传按 `other` (`ctx-grant`); 用户触发的云 Agent 取 `CLOUD_PRODUCTS`, 指引都用 `cloud-user`; 两种都在指引开头与网页标题写产品名 (`other` 不写), 不在该种类清单里的值 400; `workspace: true` (#612) 同时经范围的工作区映射 (群 > 域 > 项目) 颁发 hxoa 连接令牌: 只收用户触发的云 Agent (否则 400), 工作区层或没有映射 409, hxoad 建令牌失败照它的错误回 (连不上 502) 且外接令牌收回; 成功时两把都不过期 (`expires` = `MAPPING_TOKEN_EXPIRES`), 回应多 `workspace: {tok}` (连接令牌 id), 连接令牌密钥不在任何回应里, 只出现在 `prompt` 指向的网页指引 (提示词 `agent-setup-hxoa`); 只在自己对话里派活的产品 (产品适配器 `manual` 为真, 即 Hark; 协议 `agent-adapter-hark.ts`, 安卓 `proto/AgentKinds.kt` 的 AgentAdapter) 经映射接入时 `perms` 只留 `read`, 一项不剩 400; 不是布尔 400 |
| `PATCH /api/v1/ctx-grants/{id}` | `CtxGrantPatch` = `{mention?, archive?, target?, avatar?}` 改谁能 @, 回复归档, 接的账号, 头像 (#711: `avatar` 是先 `PUT /avatars` 拿到的 id, 没上传 400, `null` 去掉回到产品品牌; 改了给看得到它的群推 `chat_sync`), 立刻生效 → `{"grant"}`; 不是自己的令牌 404 |
| `POST /api/v1/ctx-grants/{id}/reset` | 桥接 Agent 重置 (#811, 切点 `agent.bridge.reset`): 同一网关账号新开对话, 现铸新令牌重发接入语, 送到才换令牌与 `target.projectId` 并清每群对话 → `{"grant"}`; 旧对话保留, 旧令牌作废; 不是接入人 403, 不是桥接或没记网关账号 409, 网关送不到 502 (上游 402 / 429 原样带回, #1158) 且什么都不改 |
| `POST /api/v1/ctx-grants/{id}/relink` | @ 时自动重接的重试 (#2415, 切点 `agent.bridge.reset`, `server/src/ctx/relink.ts`): 体 `CtxGrantRelinkReq` = `{channel, seq}`, 只有发这条 @ 的人或接入人 (否则 403); 这条 @ 重走转发切点, 转发前群范围桥接进的不是接入说明的对话 (丢了, 换过, 标过需重接) 就照重置的路重接 (同一令牌换新令牌, 同一网关账号新开对话直送接入说明) 再送进新对话 → `CtxGrantRelinked` = `{ok, reason?}`。平时人 @ 时服务端就自动重接, 只有重接没成时投递状态带 `retry: "relink"`, 两端给 "重接" 按钮调这里; 群里在读 `CtxChatBot.relink` 给原因, 两端右栏按 `ctxOnlineOf` 画 需重接 |
| `POST /api/v1/ctx-grants/{id}/resend` | 急停拦下的 @ 重发 (#2605, `server/src/ctx/relink.ts`): 体 `CtxGrantRelinkReq` = `{channel, seq}`, 主人, 发这条 @ 的人或接入人 (否则 403); 暂停所有派活还开着 409, 这条没被拦下 409; 否则重走转发切点 (再过 `ctx.dispatch.gate`) → `CtxGrantRelinked` = `{ok, reason?}`。拦下记录落在转发行 `ctx_bridge.hold` (paused / budget), 投递状态带 `retry: "resend"`, 两端给 "重发" 按钮 (急停开着时禁用); 恢复派活不自动补发 |
| `POST /api/v1/ctx-grants/{id}/replace` | 无损替换 (#2153, 切点 `agent.replace.apply`): 体 `{action: start \| tick \| undo \| finish, target?, product?, wait?: turn \| now}` → `{"replace", "grant"?}` (`CtxReplace`: 阶段, 第几步, 宽限截止); 七步 预检, 影子颁发, 送达接入语与续接摘要 (最近 5 回合), 等报到 3 分钟, 切换, 宽限 10 分钟 (可 `undo`), 收尾吊销旧令牌; 授权 id 不变, 名字, @ 句柄, 范围, 议题成员, 待办与工作区授权都不动; 不是接入人 403, 跨种类 400, 同一个账号 409, 网关送不到 502 且旧的照常 |
| `POST /api/v1/ctx-grants/{id}/release` | 结议题时议题里的 Agent (#881, 切点 `agent.topic.release`): `{"action": "room"}` 回到群里 (同一令牌范围放宽到群, 清旧上游对话, 下一次群里 @ 时新开对话带群场景), `{"action": "revoke"}` 一起删除 → `{"action", "revoked"?}`; 只有接入人与群主, 见 [topics.md](topics.md) |
| `DELETE /api/v1/ctx-grants/{id}` | 吊销, 立刻断开它的监听连接 → `{"ok": true, pending?}`; 经映射接入的连接令牌一起删 (切点 `agent.grant.revoke`, `hxaioa ctx done` 与每天清理同一条路), hxoad 离线时 `pending: true`, 连接令牌等它在线补删 |
| `GET /api/v1/ctx-filters` | `CtxFilters` = `{"filters": CtxFilter[]}` 自己的过滤器 |
| `PUT /api/v1/ctx-filters/{id}` | 整体写入一个过滤器 (`CtxFilter`, `id` 与路径一致) → `{"filter"}` |
| `DELETE /api/v1/ctx-filters/{id}` | 删除; 还被令牌引用时 409 |

- `name` 1 到 32 字, 重名规则见上表 `POST /api/v1/ctx-grants` (重名 409)。
- `scope` 必须是颁发账号看得到的工作区 / 项目 / 域 / 群, 否则 403。
- 颁发 `send` 时接入弹层要提示: 发到公开项目的群会让颁发账号自动加入该项目。
- `prompt` 是一句话接入 `帮我按照 <服务地址>/agent-setup/<hxc_令牌> 严格操作` (`agentSetupLine`)。网页指引每次打开现算, 是 Markdown (`text/markdown; charset=utf-8`; Accept 带 `text/html` 时同一份正文用 `text/plain`, #657), 让 Agent 安装 `hxaioa`, 设好服务端地址与令牌; 本地 Agent 再后台循环 `hxaioa ctx listen`。令牌吊销或过期后指引 404。
- `mention` 不给时是 `{"mode": "self"}`; 格式不对或名单里有不存在的账号 400。我 → 外接令牌 的列表里改 "谁能 @": 仅自己 / 所有人 / 指定成员。
- 实例设置键 `connectFeatured` (`SETTING_CONNECT_FEATURED`, #589): 接入弹窗单独展示的产品 `{ local: CtxProduct[], cloud: CloudProduct[] }`, 两边只收该边清单里的 id (不含 `other`, 协议 `parseFeatured`, 重复去掉), 否则 400, `null` 删除恢复协议默认 `FEATURED_PRODUCTS`。走 `PATCH /api/v1/settings` (主人); 成员读不了设置, 由 `GET /chats/{channel}/ctx` 的 `featured` 下发, 两端照它画 tag 与在读头像, 其余产品归 其他。
- 实例设置键 `connectTemplates` (`SETTING_CONNECT_TEMPLATES`, #705): 接入弹窗的任务模板, 整份覆盖仓库自带的 `protocol/src/v1/agent-templates.json` (数组顺序即显示顺序, 常用的在前)。每项 `{ id, name, line, routes, cadence?, task?, once?, tag?, sample }`: `id` 小写字母开头; `name` 不超过 8 字; `line` 两种接法共用, 不写节奏; `routes` 是 `local` / `cloud-user` / `cloud-poll` / `cloud-push` 里的一个或几个, 第一个定时巡群接法是选中后切到的干活方式 (`cloud-push` 为仅推送); 有定时巡群接法的必填 `cadence` (节奏) 与 `task` (每轮做什么, 不写节奏), 两端拼成 `节奏: <cadence>。<task>` 填进任务框交给 Agent; 有 `local` / `cloud-user` 的必填 `once` (被 @ 时干一次的原话, 不写节奏); `task` 与 `once` 只认占位 `{群名}`; `tag` 是示例条目用的信息流标签 (默认四类以外时给, 过 `parseFeedTag`); `sample` 是示例产物, 过 `parseFeed`, 条目的 `kind` 要在默认标签与 `tag` 里。1 到 12 个 (`AGENT_TEMPLATES_MAX`), id 不重复 (协议 `parseTemplates`), 否则 400, `null` 删除恢复仓库自带。走 `PATCH /api/v1/settings` (主人); 由 `GET /chats/{channel}/ctx` 的 `templates` 下发, 中间过切点 `agent.connect.templates` (插件可按群或按人增删改), 两端只照它画, 不写模板文本。
- 实例设置键 `ctxTtlDays` (`CTX_SETTING_TTL`): 颁发不带 `ttlDays` 时的有效期天数, 不设是 90 (`CTX_TTL_DEFAULT_DAYS`)。走 `PATCH /api/v1/settings`, 只有系统管理员 (主人) 能改, 必须是 1 到 365 的整数 (协议 `ctxTtlValid`), 否则 400, `null` 删除恢复默认; 只影响之后颁发的令牌。Web 在 我 → 外接令牌 的 "实例设置" 区块改。

## 7. 群里的外接机器人 (在读提示与 @ 选择器)

### `GET /api/v1/chats/{channel}/ctx`

账号登录态, 看得到这个群的人都能调 (主人按主人可见规则, 子号是成员或按 #259 看得到群所在项目); 读不到的群与只有接入 key 的调用 403。

头像 (#711): 每个 `CtxChatBot` 与 `CtxPollAgent` 带 `face` = `AgentFace` `{avatar?, product?}`, 服务端经切点 `agent.face` (core 协议 `agentFace`: 接入人设的图 > 单独展示的产品 > 空) 算好; 两端 @ 候选, @ 胶囊, 消息, 回合卡头, 成员与 Agent 列表只画它, 空时画同一个兜底人形 (`FACE_GLYPH`)。外接令牌的图存在 `CtxGrant.avatar` (接入人在群资料 Agent 管理里换), 定时巡群的图是发送者头像 (群主在 Agent 设置里换)。

`CtxChatBots` = `{"bots": CtxChatBot[], "polls": CtxPollAgent[], "featured": AgentFeatured, "templates": AgentTemplate[], "templatesError"?: string}` (`featured` 是生效的单独展示清单, 见上面 `connectFeatured`; `templates` 是生效的任务模板, 见上面 `connectTemplates`, 旧服务端没有这个字段时两端不画模板; 切点 `agent.connect.templates` 出错时 `templates` 为空并带 `templatesError` (原因), 其余字段照常, 两端只让模板区报错), `bots` 列出范围覆盖本群, 没过期, 颁发账号仍看得到本群, 且群没关外接 (`ctx: false`) 的令牌:

```json
{ "bots": [{ "id": "ctx:ctx_ab12", "name": "小明的助手", "face": { "avatar": "9f2c...", "product": "hark" }, "issuer": { "id": "u_abc", "name": "小明" }, "canMention": true }] }
```

网关目标 (#2373, 议题#34845): 接了网关账号的桥接 Agent 带 `bridged: true` 给所有看得到它的人; `target` (`{gateway, agentId, accountId?, projectId?}`) 只给能管它的人, 判据同 `canEdit` (切点 `agent.grant.profile`, core 只有颁发人), 别的成员与系统管理员都拿不到。推送帧 `ctx_bots` 同一份。两端判 "是不是桥接" 认 `target || bridged`; 看真对话, 右键替换, 管理改目标, 额度只给接入人, 照旧读 `target`。

- `id` 是 @ 目标, 写进消息的 `mentions`。
- `canMention`: 调用者 @ 它会不会触发 (令牌有 `listen` 权限且调用者在 `mention` 允许内)。@ 选择器可以只列 `canMention` 的, 在读提示列全部。
- 不返回令牌前缀, 范围, 过滤器, `mention` 名单等颁发者私有设置。
- `reach` (#861): 接了网关账号 (`target`) 且已接入的桥接 Agent 带网关连通 `CtxReach` = `{"ok", "at", "reason"?}`, 经切点 `agent.gateway.online` 取 (core 给空; 云 Agent 插件按最近一次对该网关的请求有没有拿到回应, 结论过了一半新鲜期 `CTX_REACH_FRESH_MS` 就探一次 `/health`, 同一网关同时只探一次; 账号路径上的 403 只记在该账号上, 写 "出口被上游拦了"); 只在内存, 不落库。两端右栏 / 成员页按协议 `ctxOnlineOf` 判: 在干活是 工作中, 长连在听或连通在新鲜期内是 在线 · 待命, 连不上离线并在次行写原因; 有桥接 Agent 时右栏开着每 `CTX_REACH_POLL_MS` (1 分钟) 重读本接口。
- `polls` (#601): 本群定时巡群的云 Agent 只读名单 `CtxPollAgent` = `{"name", "sourceId", "product"?, "plugin"?}` (协议 `pollAgentView`), 成员拿不到群资料的 `agents`, 两端群资料 "群里的 Agent" 照它列成员视角的定时巡群, 在不在听另看 presence。不给 `keyId`, 可读群 `reads`, 任务 `task`, 触发器与活跃时间; 群关外接或关了 "显示云 Agent 正在监听" 也照给。名单里的字段变了 (加, 删, 改名, 换产品) 服务端给群成员推 `chat_sync` 让两端重拉, 只是报到或活跃时间变了不推给成员。
- `polls` (#601): 本群定时巡群的云 Agent 只读名单 `CtxPollAgent` = `{"name", "sourceId", "product"?, "plugin"?, "taskTitle"?}` (协议 `pollAgentView`; `taskTitle` 只在接了网关账号, 群里 @ 它会马上转进任务对话时给, 值同提示词 `agent-patrol-mention` 的 `title`, 两端右栏标 `即时收 @` 与临时窗口说明 "已转进它的「关于<taskTitle>的任务」对话" 按它写, #754), 成员拿不到群资料的 `agents`, 两端群资料 "群里的 Agent" 照它列成员视角的定时巡群, 在不在听另看 presence。不给 `keyId`, 可读群 `reads`, 任务 `task`, 触发器与活跃时间; 群关外接或关了 "显示云 Agent 正在监听" 也照给。名单里的字段变了 (加, 删, 改名, 换产品) 服务端给群成员推 `chat_sync` 让两端重拉, 只是报到或活跃时间变了不推给成员。

### 显示名

- 机器人在群里的显示名就是主人起的令牌名 (#661), 颁发者由两端另起一行写 ("小明 接入"); 由服务端给出: 回帖消息的来源名, 本接口的 `name`, 两端直接展示, 不自己拼。
- 实例设置键 `ctxIssuerPrefix` (`CTX_SETTING_ISSUER_PREFIX`, 布尔, 默认关, 协议 `ctxPrefixOn`): 显式设成 `true` 后显示 `{颁发者显示名}的{令牌名}` (连接字 `CTX_NAME_JOIN`), 如 "小明的助手"。设置走 `PATCH /api/v1/settings`, 只有系统管理员 (主人) 能改。已发出的消息保留发出时的名字。
- 只有接入成功 (令牌第一次被用上, `joined`) 的才占名 (#661): 判重名, 默认名避让与显示名序号都只看已接入的; 本接口只给颁发人列他没接入的令牌 (`joined: false`, `canMention: false`), 别人看不到。
- @ 投递状态 (#661, 切点 `agent.mention.status`): `GET /api/v1/chats/{channel}/mentions/{seq}` 只给发这条消息的人, 回 `{ items: [{ id, name, state, reason? }] }`; 定时巡群 (`agent:<keyId>`, #752) 按处理游标算: 记为已处理是 `delivered`, 否则 `waiting`, 原因写正在转进它的定时任务对话 (接了网关账号, 刚发 1 分钟内) 或下一轮巡群时处理; `state` 是 `delivered` (送达记录已到这条), `waiting` (它没在听), `failed` (`reason` 见协议 `MENTION_REASON`: 已结束, 没接入, 只读, 只接主人对话, 不收你的 @, 没触发); "做 #N" 走派活, 这里不给, 进度看进度卡。 令牌已结束时 (#671) `name` 取它在本群留下的发言 (报到, 回帖) 的来源名, 取不到给空; 两端按协议 `mentionName` 把空名与令牌 id 显示成 "已结束的 Agent"。
- 桥接 (#672, 切点 `agent.mention.forward` / `agent.mention.reply`): Agent 分三种模式 (协议 `ctxAgentMode`, 按接入方式推断, 不落库): 只读 (不收 @), 桥接 (接了网关账号 `target`), 读写 (有 `listen`)。群里 @ 桥接的 Agent, 群里照常一条给全员, 服务端同时以接入人的身份经 `agent.session.send` 发到 `target` 的对话 (提示词 `agent-mention-forward`, 一行 "小明 在群「X」说: <正文>", 正文去掉 @ 它自己, 别人的 @ 留着, 不加别的话, #674; 触发在议题里时每次都接一段议题卡与更新命令, 见 [topics.md](topics.md) 第 4 节, #862; 工作区一段与范围 Agent 的范围一段只在初始化时附在后面, 即这次转发新开上游对话 (有账号没对话 id: 范围令牌在一个群第一次, 改了目标或重置后第一次), 不铸绑定, 不带登录; 进已有对话或 Agent 当前对话 (只给了 Agent, 接入时已初始化) 的只有那一行, 主人加撤权限, 机器上下线也不追加, Agent 随时 `hxaioa workspaces` 查最新列表与登录, #854; 新开的对话记下 (范围令牌 `ctx_session`, 其余记进 `target.projectId`), 之后进它), 网关消息 id 记进 `ctx_bridge`; 网关回调 `replyTo` 对上时以它的身份发回原群并引用那条 @, 不再走归档。首段在网关回调时发回 (不另设聚合窗口): 从同一令牌最早还没回的那次转发 (插话并成一回合) 起, 到这次回调那条为止, 已写完的回复 (`render.ts` `turnReplies`) 按网关顺序装进一张回合卡 (#687, `turnParts`, 卡与改法见 `docs/features/cloud-agent-webhook.md` 第 12 节); 网关在第一条回复写完就回调, 所以之后由盯梢 (#681, `repliesAfter`) 把后续回复接在同一张卡后面原地更新, 到下一条用户消息或 30 分钟没新回复为止定稿; 同一回合再来的回调不重复发。投递状态多 `forwarded` (已转发) 与 `replied` (已回复, 首段发回即是), 网关发不出去或回复出错是 `failed`。桥接上线前颁发的网关 Hark (当时固定 "只有我能 @") 启动时改成群里所有人, 每把只改一次。
- 同群不重名 (#599): 范围令牌颁发后群被移进项目或域, 颁发人多看到一些群, 或群重新开放外接, 都可能让同群两把令牌显示名一样 (前缀关掉时两个颁发人的同名令牌, 或同一颁发人两把同名范围令牌)。服务端按群消歧: 本群已接入的令牌按接入先后 (`joined`, 同时按 `created` 与 id) 排, 与本群定时巡群 Agent 或更早的令牌撞名 (`agentNameKey`) 时加序号 ("Hark 2"), 先颁发的保留原名; 本接口的 `name`, 回帖来源名与 "处理中" 名字都按它, 令牌本身的名字 (`label`) 与定时巡群 Agent 不改。@ 按 `id` 送达, 不看名字。


## 共享上下文 (#2127)

同 `/api/v1/chats/{channel}/context` (见 chat.md "共享上下文"), 给外接令牌用, 群不在范围里 403: `GET /api/v1/ctx/context?room=<群>&have=<上次的 sha>` have 等于当前指纹时只回 `{ same: true }` 不带正文 (0 字节, 不读存储), 否则回全文与每节出处; `POST /api/v1/ctx/context/ack { room, rev, sha, mode }` 装载回执, 回执人记成 `ctx:<令牌 id>`; `PUT /api/v1/ctx/context { room, level, text, reason }` 改一层, 要 `send`, 角色按颁发人, 过切点 `context.write.allow`。CLI `hxaioa ctx context` (本地缓存上一版做差)。`GET /api/v1/ctx/context/skill?room=<群>` (#2191) 导出成标准 skill 包 `ContextSkillBundle` = `{ name, room, rev, sha, files: [{ path: "SKILL.md", text }, { path: "manifest.json", text }] }`: SKILL.md 是 frontmatter (name `aioa-ctx-<群号或指纹>`, description, version, metadata.room / sha / reload) 加生效版正文, manifest 列每节出处层与版本; 包里不带导出时间, 同一版逐字节相同; 只读不回执。CLI `hxaioa ctx context <群> --export <目录>`。
