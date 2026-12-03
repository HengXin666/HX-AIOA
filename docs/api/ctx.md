# 外接令牌接口 (ctx, #266)

以账号为颗粒度把聊天记录暴露给外部编程 Agent (Codex, Claude Code 等)。外部 Agent 用 CLI `hxaioa ctx ...` 拿临时令牌查上下文, 阻塞监听, 被 @ 时开工, 回帖。

令牌看到的 = 颁发账号能看到的 ∩ 范围 ∩ 过滤器 ∩ 群没关外接。类型, 过滤器引擎与文本渲染在 `protocol/src/v1/ctx.ts`, 服务端代码在 `server/src/ctx/`。

## 1. 鉴权

| 接口组 | 凭证 |
| --- | --- |
| `/api/v1/ctx/*` (给外部 Agent) | `Authorization: Bearer hxc_...` (外接令牌); WS 也可用 `?token=hxc_...` |
| `/api/v1/ctx-tokens`, `/api/v1/ctx-filters` (设置页) | 账号登录的访问令牌 `hxa_...` (主人或子号, 各管各的); 外接令牌与接入 key 一律 403 |

- 令牌只存 sha256, 明文只在颁发时返回一次。前 `prefix` 位用于列表展示。
- 过期, 吊销, 颁发账号被删: 一律 `401 {"error":"外接令牌无效或已过期","code":"unauthorized"}`。
- 最近使用 `used` 与 `client` (请求的 `User-Agent`) 最多 10 分钟写一次库。

错误统一为 `{"error": "中文说明", "code": "..."}`:

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `bad_request` | 参数不合法 |
| 401 | `unauthorized` | 令牌无效, 过期, 已吊销 |
| 403 | `forbidden` | 没有对应权限 (`listen` / `send`), 群不在范围内或看不到, 群关了外接 |
| 404 | `not_found` | 消息不存在, 被过滤器 `drop`, 或不在可见范围 (三者不区分, 防止反推) |
| 429 | `rate_limited` | 每个令牌每分钟最多 120 次 |

## 2. 可见性

- 颁发账号能看到: 主人看得到的群 (别人之间的单聊与别人的通知群除外); 子号是自己所在的群, 加上按 #259 看得到的项目里的群。每次请求实时判定, 退群或失去项目可见权限立刻生效。
- 范围 `scope`: `workspace` (`w:` 工作区下看得到的全部项目), `project` (`j:` 项目内全部群, 含域), `domain` (`d:` 一个域), `room` (单群, 含单聊)。按 `chat_place` 实时展开, 新加的群自动在范围内。
- 群主在群资料设 `ctx: false` 后, 该群对所有令牌不可见, 不可发。
- 过滤器 (颁发账号在设置里声明, 令牌按 id 引用) 在每个出口执行: 消息, 引用摘要, 合并转发展开, 搜索 (先过滤再匹配), 触发包。被 `drop` 的消息像没发过, 以它为锚点或目标时返回 404。
- 撤回 / 删除的消息不出现。

## 3. 通用参数

| 参数 | 说明 |
| --- | --- |
| `format` | `text` (默认): 响应带渲染好的 `text` 字段; `json`: 结构化 `messages` |
| `max_chars` | 单条正文截断, 默认 2000, 上限 8000 |

每个响应的渲染文本总长上限 24000 字; 超了从最早的消息开始省略, 返回 `more.before` (再往前读的 seq 游标)。

`format=json` 时每条消息 (`CtxMsg`, 已过滤, 用显示名):

```json
{ "seq": 4512, "ts": 1764781320000, "room": "g_xxx", "from": "恒心", "bot": false,
  "kind": "text", "text": "@Codex 你来看看",
  "reply": { "seq": 4510, "from": "小明", "text": "帮我看下 #230…" },
  "attach": "[图片 ci.png 120KB file:f_ab12]" }
```

`kind`: `text` | `file` | `card` | `bundle`。`masked: true` 表示正文已被 `mask`。同名发送人加后缀 (`小明#2`), 一次响应内稳定。

## 4. 接口 (外接令牌)

### `GET /api/v1/ctx/me`

```json
{ "id": "ctx_ab12", "name": "Codex", "issuer": "恒心", "scope": { "kind": "project", "id": "j:xxx" },
  "perms": ["read", "listen", "send"], "triggers": ["mention"], "expires": 1772557200000, "head": 4515 }
```

`head`: 当前全局消息 seq, 首次 `listen` 可用它当 `cursor`。

### `GET /api/v1/ctx/rooms`

`{"rooms": [{"room": "g_xxx", "name": "后端开发", "members": 5, "active": 1764781320000, "head": 4515}]}`, 按最近活跃倒序。`text` 格式另给 `text` (一行一个群)。

### `GET /api/v1/ctx/messages?room=&anchor=&before=&after=&limit=`

| 参数 | 说明 |
| --- | --- |
| `room` | 必填, 群 id (来自 `rooms`) |
| `anchor` | `newest` (默认), 消息 `seq`, 或时间 (毫秒时间戳 / ISO 8601) |
| `before` / `after` | 锚点前 / 后各取几条; `newest` 时只看 `before` |
| `limit` | 没给 `before`/`after` 时的条数, 默认 50, 上限 200 |

返回 `{"room", "head", "messages"? , "text"?, "more": {"before"?: seq, "after"?: seq}}`。`anchor` 是 seq 时锚点本身包含在结果里。

### `GET /api/v1/ctx/thread/{seq}?around=5`

引用链往上 (最多 10 层) + 本群里引用它的回复 + 前后各 `around` 条 (默认 5, 上限 30)。返回 `{"seq", "room", "chain", "replies", "context"}` (json) 或 `{"seq", "room", "text"}`。

### `GET /api/v1/ctx/bundle/{seq}`

展开合并转发卡片 (最多 100 条, 不递归; 里面的卡片再调本接口)。卡片本身要可见; 展开的每条同样过滤。返回 `{"seq", "messages"|"text"}`。

### `GET /api/v1/ctx/search?q=&room=&from=&has=&after=&before=&days=&limit=`

最近 `days` 天 (默认 30, 上限 90) 的扫描, 不建索引。条件仿 Zulip narrow, 前缀 `-` 取反:

| 参数 | 说明 |
| --- | --- |
| `q` | 空格分隔的关键词, 全部命中 (不区分大小写); `-词` 表示不能含 |
| `room` | 限定群, 可逗号分隔多个; `-g_xxx` 排除 |
| `from` | 发送人显示名 (过滤器 `alias` 之后的名字), 可逗号分隔; `-名字` 排除 |
| `has` | `file` `image` `card` `bundle` `reply`, 可逗号分隔; `-file` 排除 |
| `after` / `before` | 时间 (毫秒 / ISO 8601) |
| `limit` | 默认 50, 上限 200, 按时间倒序取最新的 |

先过滤再匹配: 被 `mask` 的正文只匹配占位文本, 被 `redact` 的部分搜不到, 被 `drop` 的消息不存在。返回 `{"messages"|"text", "scanned": n, "truncated"?: true}`; `truncated` 表示扫描到上限 (5000 条) 停了。

### `GET /api/v1/ctx/listen?cursor=&wait=25` (长轮询, 需 `listen` 权限)

- `cursor`: 上次拿到的游标 (全局消息 seq), 首次用 `me.head`; 不给时等于当前 head (只等新的)。
- `wait`: 最长挂起秒数, 0 到 25, 默认 25。
- 先补发 `cursor` 之后漏掉的触发, 有就立刻返回; 没有就挂起到有新触发或超时。
- 返回 `{"cursor": 4515, "triggers": [packet...], "gap"?: true}`; 超时时 `triggers` 为空, `cursor` 推进到当前 head。
- `cursor` 之后的消息超过 2000 条: 只补最近 2000 条里的触发, 并返回 `gap: true`。
- 游标只在客户端存, 服务端不为它写库。

触发包 (`packet`):

```json
{ "seq": 4512, "room": "g_xxx", "roomName": "后端开发",
  "text": "# 后端开发 · 2026-12-04\n#4510 00:59 小明: ...\n#4512 01:02 恒心 ↩#4510「帮我看下 #230…」: @Codex 你来看看" }
```

`format=json` 时不给 `text`, 改为 `trigger` (触发消息), `chain` (引用链), `context` (该群触发前 30 条, 过滤后)。

### WS `GET /api/v1/ctx/listen?cursor=` (需 `listen` 权限)

同一路径带 `Upgrade: websocket`。服务端用休眠 API, 空闲不计时长。

- 连上: `{"t":"ctx_hello","cursor":4515,"head":4515}`, 随后补发 `cursor` 之后的触发, 补太多时先发 `{"t":"ctx_gap"}`。
- 触发: `{"t":"ctx_trigger", ...packet}` (`format` 同长轮询); 客户端处理完把 `packet.seq` 记为新游标。
- 心跳: 发文本 `ping` 回 `pong`, 不唤醒服务端。
- 令牌吊销: 服务端关闭连接 (code 4401)。

### `POST /api/v1/ctx/send` (需 `send` 权限)

请求 `{"room": "g_xxx", "text": "看过了, 是缓存键写错", "reply"?: 4512}`, 正文最多 8000 字。

- 以机器人身份发: 来源 `ctx:<id>`, 来源类型 `ctx`, 显示名为令牌 `name`, 带 `[bot]`。
- `reply` 是引用的消息 seq, 必须可见; 引用会带上被引用人的 @ (`mentions`)。
- 发到公开或工作区内公开项目的群时, 颁发账号按 #259 自动加入该项目。
- 自己发的消息不回推给自己的监听, 不会触发自己。
- 返回 `{"seq": 4516, "ts": 1764781500000}`。

### `GET /api/v1/ctx/file/{id}`

预留, 未实现 (404)。

## 5. 触发规则

1. 消息落库后判断: `mentions` 含 `ctx:<id>` (结构化 @, 不靠正文匹配), 发送者不是这个令牌自己, 也不是颁发账号自己的 Agent。
2. 引用机器人的消息默认带 `ctx:<id>`, 算触发; `@全体` 和 @ 颁发账号本人不算。
3. 消息所在群必须对令牌可见 (同第 2 节), 且过滤器没有 `drop` 它。
4. 只有命中的监听连接被唤醒, 其余消息不唤醒任何外接连接。

## 6. 令牌管理 (设置页, 账号登录)

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/ctx-tokens` | `{"tokens": CtxGrant[]}`, 只列自己颁发的 (含已过期, 带 `expires`) |
| `POST /api/v1/ctx-tokens` | `{name, scope, perms?, filter?, ttlDays?}` → `{"grant": CtxGrant, "token": "hxc_...", "prompt": "..."}`; `perms` 默认 `["read","listen"]`; `ttlDays` 默认设置键 `ctxTtlDays` (默认 90, 上限 365) |
| `DELETE /api/v1/ctx-tokens/{id}` | 吊销, 立刻断开它的监听连接 → `{"ok": true}` |
| `GET /api/v1/ctx-filters` | `{"filters": CtxFilter[]}` 自己的过滤器 |
| `PUT /api/v1/ctx-filters/{id}` | 整体写入一个过滤器 (`CtxFilter`, `id` 与路径一致) → `{"filter"}` |
| `DELETE /api/v1/ctx-filters/{id}` | 删除; 还被令牌引用时 409 |

- `name` 1 到 32 字, 在同一账号的有效令牌里唯一 (重名 409)。
- `scope` 必须是颁发账号看得到的工作区 / 项目 / 域 / 群, 否则 403。
- 颁发 `send` 时设置页要提示: 发到公开项目的群会让颁发账号自动加入该项目。
- `prompt` 是一段可复制的接入语: 让外部 Agent 安装 `hxaioa`, 设好服务端地址与令牌, 后台循环 `hxaioa ctx listen`。
