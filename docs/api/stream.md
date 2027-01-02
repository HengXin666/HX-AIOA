# HX-AIOA API v1: WebSocket 流

HTTP 接口与数据类型见 [接口总览](v1.md)。本文是 `/api/v1/stream` 的帧契约。

## 1. 连接

```
wss://<域名>/api/v1/stream?token=<凭证>&role=<client|agent|probe|chat>&device=<设备 id>&since=<已收到的最大 seq>
```

| 参数 | 说明 |
| --- | --- |
| `token` | `client` 用访问令牌 `hxa_` (或旧 `AUTH_TOKEN`); `agent` 用带 `agent` scope 的 `hxk_`; `probe` 用带 `probe` scope 的 `hxk_`; `chat` 用定时巡群的云 Agent 带 `events:read` 的 `hxk_` |
| `role` | 默认 `client` |
| `device` | 设备 id。以 `android` 开头的视为手机, 参与 ack 与兜底推送判断; 探针必须是 `probe-<subject>` |
| `since` | 可选, `client` 与 `chat`。服务端先补发 `seq > since` 的事件 (最多 500 条, 更多请用 `GET /api/v1/events` 分页) |

- 访问令牌过期不会断开已建立的连接; 被踢下线或改密码时服务端用关闭码 `4001` 关闭, 客户端应回到登录页而不是重连。凭证无效时握手返回 HTTP 401。
- 心跳: 客户端发纯文本 `ping`, 服务端自动回 `pong` (不唤醒服务端, 不计费)。建议 25-30 秒一次。
- 所有业务帧都是 JSON 文本, 用 `t` 区分类型。未知 `t` 应忽略 (向前兼容)。
- 旧的 `/ws` 端点仍可用, 只收到旧 `msg` 帧, 见 `protocol/README.md`。

## 2. 客户端 (role=client)

### 2.1 服务端 → 客户端

**welcome** 连接成功后第一帧; 账号登录的连接带 `user` 与 `session` (旧 `AUTH_TOKEN` 与接入 key 不带), `role=client` 另带 `uid`; 墓碑已清理时带 `resync` 与 `floor`, 客户端版本需要兼容提示时带 `compat`:

```json
{ "t": "welcome", "v": 2, "head": 42, "now": 1763712000000, "role": "client", "session": "s_9f2k1m0c7x",
  "user": { "id": "u_k3j9x2m1qa", "name": "hengxin", "display": "HengXin", "role": "owner", "status": "active", "created": 1763712000000 } }
```

重连带 `?since=` 时, 服务端在 `welcome` 之后补发 `since` 之后的事件, 最多 500 条 (按 seq 升序取最早的, 子号只含自己所在的群)。超过 500 条时 `welcome` 带 `"trunc": true` (#531, 没截断时不带): 补拉不全, 客户端应把已加载的会话标为未同步并重拉 (Web 重拉会话列表与各群最新一页)。墓碑已清理时走 `resync` (见 [v1.md](v1.md) 4.3), 不带 `trunc`。旧客户端忽略该字段。

**probes** 在线探针主体 (连上时一次, 变化时再发):

```json
{ "t": "probes", "subjects": ["nas-01", "vps-1"] }
```

**hosts** 主机卡片 (在线与离线快照, `HostCard`: `subject`, `online`, `seen`, `info`, `last?`, `avail?`, `beats?`, `auto?`), 连上时一次 (含离线主机), 之后探针上下线或主机增删时只发给 `watch` 了主体的连接, 整份替换 (`server/src/metrics.ts` 的 `hostsFrame`)。

**ev** 一条进入收件箱的事件 (补拉与实时相同)。同 `id` 已存在时整体替换:

```json
{ "t": "ev", "ev": { "id": "e_3fa9c1d2b7e04a18", "seq": 43, "ts": 1763712000000, "kind": "event",
  "source": { "id": "src_x1", "name": "群晖 NAS", "icon": "server", "type": "webhook" },
  "subject": "nas-01", "channel": "nas/alerts", "priority": "need_me", "dedupeKey": "disk-sda",
  "data": { "title": "磁盘 sda 故障", "severity": "critical", "status": "firing" },
  "route": { "action": "alert", "channels": ["ws", "mipush", "wxpusher"], "rule": "builtin:need-me" } } }
```

客户端据 `ev.route.action` 决定提醒方式: `alert` 响铃 + 横幅, `push` 普通通知, `silent` / `digest` / `aggregate` 只更新界面。补拉 (`seq <= welcome.head`) 的事件不应再弹通知。安卓 `:link` 进程收到后应回 `ack`。

**agents** Agent 列表与在线状态 (连上时一次, 注册信息或上下线变化时再发, 整份替换):

```json
{ "t": "agents", "agents": [ { "id": "dsh", "name": "DSH", "icon": "bot", "online": true, "lastSeen": 1763712000000, "mode": "ws" } ] }
```

**task_log** 任务对话与执行历史的增量 (完整历史用 `GET /api/v1/tasks/{id}`):

```json
{ "t": "task_log", "taskId": "deploy-42", "entry": { "ts": 1763712030000, "role": "agent", "kind": "say", "text": "镜像已推送" } }
```

`role`: `agent` | `user` | `system`; `kind` 为任务操作 (`create`, `say`, `wait`, `done`, `fail`) 或用户动作 (`approve`, `reject`, `reply`, `cancel`, `ask`), 超时为 `timeout`。

**task** 任务快照实时更新 (进度变化也会推, 进度不一定落库):

```json
{ "t": "task", "task": { "id": "deploy-42", "agent": "dsh", "title": "部署到生产", "state": "running", "progress": 0.4, "step": "构建镜像", "created": 1763712000000, "updated": 1763712030000 } }
```

**act_ok** 用户动作回执:

```json
{ "t": "act_ok", "aid": "a_8x1", "state": "delivered" }
```

`state`: `delivered` (Agent 在线已推送) / `queued` (Agent 离线, 排队) / `duplicate` (该 aid 已处理过)。

**presence** 群里谁在监听 / 输入, 只在名单变化 (或快到期需要续期) 时推, 不落库。`until` 为到期时间, 客户端到点自己隐藏; 没有 `until` 的是长连着的 Agent。群资料 `hideListening` / `hideTyping` 为 true 时对应名单恒为空。`typing` 里的 Agent 条目可带 `work` (#681, 桥接 Agent 的工作状态: 工作中 / 出错 / 超时与原因, 见 [ctx.md](ctx.md) `POST /api/v1/ctx/working` 一节)。连上时有人的群各补一帧:

```json
{ "t": "presence", "channel": "plugin-todo", "listening": [ { "id": "k_x1", "name": "点子整理" } ], "typing": [ { "id": "user:u_k3j9", "name": "HengXin", "until": 1763712006000 } ] }
```

**turn** / **turn_gone** 进行中的回合卡 (#22166, 协议 `live-turn.ts`): 只在回合存储的插件实现 (云 Agent 插件存主人 VPS) 生效时发, 不落库, 不按游标补拉; 纯 CF 部署不发 (进行中的卡就是 `ev`)。`turn` 带这些卡此刻的消息 (`ev.seq` 在首段插进 `ev` 之前为 0, 之后是那一行的 seq), 同 `key` (`<来源 id>|<dedupeKey>`, 与 ev 去重列同形) 整张替换; `full` 为真时是这个群此刻进行中的全部卡 (连上时紧跟在线状态补, 客户端先清掉本群旧的临时卡, 收到 `welcome` 时全部清掉)。`turn_gone` 是这些卡不再进行中 (落定或退回 ev, 那条的 `ev` 帧先到)。客户端合并 (协议 `liveTurnsMerge`): 已加载的消息里有同 key 或同 id 的那条 (首段插进 `ev` 的), 临时卡原地盖在它上面 (位置不变), 那条已落定 (带 `rev` 或卡不在进行中) 或撤回时以消息为准; 还没有那条的 (首段之前) 画在群流 (或议题) 最后; 刷新时 `GET /api/v1/chats/{channel}/turns` 取 `{ turns }`:

```json
{ "t": "turn", "channel": "1001", "turns": [ { "key": "ctx:g_hark|bridge:41", "ev": { "id": "e_9a1", "seq": 0, "ts": 1763712000000, "kind": "event", "source": { "id": "ctx:g_hark", "name": "Hark", "type": "ctx" }, "channel": "1001", "dedupeKey": "bridge:41", "data": { "title": "第一段", "severity": "normal", "card": { "state": "going", "parts": [] } } } } ] }
{ "t": "turn_gone", "channel": "1001", "keys": ["ctx:g_hark|bridge:41"] }
```

**chat_sync / chat_read / agent_active** 群资料相关 (#129, 详见 [chat.md](chat.md)): `chat_sync` (topic `chats`) 带收帧人视图下的 `chat`, 只发给群成员与主人; `chat_read` 只发给本人的设备; `agent_active` 只发给主人, 都不落库也不要求重拉:

```json
{ "t": "chat_read", "channel": "家里", "read": 1024 }
{ "t": "agent_active", "channel": "plugin-todo", "keyId": "k_x1", "active": 1763712006000 }
```

**metric** 实时指标, 只发给 `watch` 了该主体的连接, 不落库:

```json
{ "t": "metric", "subject": "nas-01", "points": [ { "ts": 1763712000000, "values": { "cpu": 37.5, "mem": 61.2 } } ] }
```

探针首次被看时会先发一帧 `"history": true` 的本地历史。通过 HTTP 写入的 `metric` 事件也会转成这个帧发给在看的连接。

**space_update** 工作台布局变化:

```json
{ "t": "space_update", "id": "servers", "space": { "id": "servers", "title": "服务器", "origin": "key:k_p1x", "updated": 1763712000000, "panels": [] } }
{ "t": "space_update", "id": "servers", "deleted": true }
```

**plugin_update** 插件放行, 撤销, 启用, 停用, 更新 (见 `docs/api/plugins.md`), 安卓后台连接 (`android-link-*`) 不收:

```json
{ "t": "plugin_update", "id": "hengxin666.notes", "change": "updated", "version": "1.2.0" }
```

**pdata_sync** 本账号某插件集合有变, 带最新 `rev`, 客户端用 `GET /api/v1/pdata/{plugin}/{coll}?since=` 增量拉:

```json
{ "t": "pdata_sync", "plugin": "hengxin666.notes", "coll": "items", "rev": 42 }
```

**settings** 其它设备改了设置 (整份):

```json
{ "t": "settings", "settings": { "appearance": { "theme": "dark" }, "tz": "Asia/Shanghai" } }
```

**prompts** 主账号改了某条提示词或恢复默认 (只发给主账号, 见 [prompts.md](prompts.md)):

```json
{ "t": "prompts", "item": { "def": { "id": "ctx-grant", "title": "其他 Agent 接入语", "group": "外接令牌机器人", "reader": "...", "vars": [] }, "default": "...", "effective": "...", "preview": "..." } }
```

**overview** 回应 `overview` 请求, 内容同 `GET /api/v1/overview`:

```json
{ "t": "overview", "overview": { "layers": { "need_me": [], "happening": [], "worth_reading": [] }, "tasks": [], "generatedAt": 1763712000000 } }
```

**sent** / **err**:

```json
{ "t": "sent", "cid": "c_1", "seq": 44, "ts": 1763712000000 }
{ "t": "err", "code": "need_confirm", "text": "危险动作需要二次确认", "aid": "a_8x1" }
```

`err.code` 与 HTTP 错误码一致 (`bad_request`, `forbidden`, `need_confirm`, `expired`, `not_found`), 与动作相关时带 `aid`。

**mention_status** 自己发的 @ 投递状态变了 (#1169, 只推给发这条 @ 的人, `item` 与 `GET /api/v1/chats/{channel}/mentions/{seq}` 同形, 经切点 `agent.mention.status`):

```json
{ "t": "mention_status", "channel": "c_x", "seq": 42, "item": { "...": "MentionDelivery" } }
```

**ctx_grant** 外接令牌的接入链接第一次被读取 (#1169, 推给颁发人): `{ "t": "ctx_grant", "id": "ctx_..." }`

**workspace_update** 某个 hxoad 连接的工作区心跳内容变了或重新上线 (#1169, 帧里只有不透明的连接 id, 客户端按本群映射判断要不要重取): `{ "t": "workspace_update", "conn": "..." }`

**ca_reply** 云 Agent 网关回调到达 (#1169, 推给该接入的主人, 收到后按 messageId 取一次回复): `{ "t": "ca_reply", "gateway": "...", "messageId": "...", "status": "..." }`

### 2.2 客户端 → 服务端

| 帧 | 例子 | 说明 |
| --- | --- | --- |
| `ack` | `{ "t": "ack", "seq": 43 }` | 已展示到 seq, 仅 `android*` 设备参与兜底推送判断 |
| `reg` | `{ "t": "reg", "pushToken": "MiPush regId" }` | 上报厂商推送 token |
| `watch` | `{ "t": "watch", "subjects": ["nas-01"] }` | 在看的指标主体, 整体替换, `[]` 表示不看 |
| `send` | `{ "t": "send", "cid": "c_1", "body": { "kind": "text", "text": "你好" } }` | 发一条文字到自己的收件箱 (备忘 / 测试), 回 `sent`, 该事件 `route.action` 为 `silent`, 不触发兜底推送 |
| `act` | `{ "t": "act", "aid": "a_8x1", "taskId": "deploy-42", "kind": "approve", "option": "go", "confirm": true }` | 用户动作, 语义同 `POST /api/v1/tasks/{id}/actions` |
| `overview` | `{ "t": "overview" }` | 请求总览, 回 `overview` |
| `typing` | `{ "t": "typing", "channel": "plugin-todo" }` | 正在这个群输入; 输入期间最多每 4 秒一次, 约 6 秒后自动消失, 发出消息立即消失 |

## 3. Agent (role=agent)

连接后服务端发 `welcome` (`role: "agent"`, 无 `user`); Agent 发 `agent_hello` 后, 服务端把该 agent 排队中的用户动作逐条以 `act` 帧发来。

### 3.1 Agent → 服务端

```json
{ "t": "agent_hello", "agent": { "id": "dsh", "name": "DSH", "icon": "bot", "desc": "家里的运维 Agent" } }
{ "t": "task", "taskId": "deploy-42", "op": "create", "title": "部署到生产", "subject": "vps-1" }
{ "t": "task", "taskId": "deploy-42", "op": "progress", "progress": 0.4, "step": "构建镜像" }
{ "t": "task", "taskId": "deploy-42", "op": "say", "text": "镜像已推送" }
{ "t": "task", "taskId": "deploy-42", "op": "wait", "prompt": { "question": "切换生产流量?", "options": [ { "id": "go", "label": "切换", "style": "danger" }, { "id": "hold", "label": "先不" } ], "danger": true, "timeoutSec": 1800 } }
{ "t": "task", "taskId": "deploy-42", "op": "done", "result": "完成" }
{ "t": "task", "taskId": "deploy-42", "op": "fail", "error": "健康检查失败" }
{ "t": "act_ack", "aid": "a_8x1" }
```

`agent_hello` 应在连上后先发, 决定在线状态里的名字, 服务端随即补发排队中的动作; 一个 key 可以用多个连接各自声明不同的 agent id。每个 `task` 帧服务端回一帧 `task` (最新快照) 作为回执, 出错回 `err`。

### 3.2 服务端 → Agent

```json
{ "t": "act", "action": { "aid": "a_8x1", "taskId": "deploy-42", "kind": "approve", "option": "go", "confirm": true, "ts": 1763712100000, "user": "hengxin", "promptId": "p_1" } }
```

Agent 处理后回 `act_ack`; 没有 ack 的动作在下次连上时会重发 (24 小时内), 所以 Agent 要按 `aid` 去重。工作台按钮产生的动作 `taskId` 为 `button:<spaceId>:<itemId>`, `text` 为按钮的 `command`。

## 3.5 定时巡群的云 Agent 长连 (role=chat, 已废弃)

已废弃 (#1195): hxaioa 0.9.38 起 `watch` 与 `next --wait` 的等待改订全局消息流 `GET /api/v1/ctx/stream` (群密钥直接认, 范围是 key 的读群白名单, 见 [ctx.md](ctx.md) "全局消息流"), 新版命令行对这里的调用是 0。这个入口只留给还装着旧版命令行的 Agent: 握手的 `welcome` 一律带 `compat` (`level` 至少 `update`, `msg` 为协议 `LEGACY_CHAT_MSG`), 旧版命令行会在 stderr 打 "服务端提示: ..., 请更新 hxaioa"。下线条件 (同时满足才删): `hxaioa ctx legacy` (外接令牌要 read, `GET /api/v1/ctx/legacy-use`, 0.9.40) 里 `ws` 一行写 "满 14 天可下线" (`entries.ws.ready`), 主人也可读 `GET /api/v1/chat-agent/legacy-use` 逐 key 核对; 仍在调的 key 的 `ua` 里命令行版本都已不低于 0.9.38。卡在: 旧版命令行与 skill 装在各 Agent 宿主上, 服务端没法强制升级, 只能等它们 `hxaioa update`。下线时一起删: `hub.ts` 的 `role=chat` 分支 (`mayListen` `chatConnected` `chatBacklog`), `Sockets` 给 role=chat 推 `ev` 帧的那段, legacy-use 的 `ws` 计数。

旧版 `hxaioa watch` 用的是它。`welcome` 带 `me` (`keyId`, `name`, `channel`, `sourceId`, `reads`), 之后补发 `since` 之后可读群里的事件, 再实时推 `ev` (只推 key 白名单里的群)。可发 `typing` 帧, 其它帧忽略。主人改了群资料, Agent 设置, 插件或 GitHub 授权后, 这把 key 的专属指令版本若变了, 服务端立刻推 `{ "t": "guide", "channel": "...", "version": "..." }` (同时在群里发一条系统通知), 不等 Agent 下次请求。插件 Agent 的长连还会收到带 `guide` 的 `plugin_update` (管理员放行了新版并已换上), `hxaioa watch` 收到同样提示重拉专属指令, `--once` 时以退出码 3 退出。连着期间这些群的 `presence.listening` 里有它; 断开即移除。群密钥每次连上记一次调用证据 (#1195, 主人读 `GET /api/v1/chat-agent/legacy-use`, 见 [chat.md](chat.md) "群里的 Agent")。

## 4. 探针 (role=probe)

`device` 必须以 `probe` 开头; key 需要 `probe` scope, 若 key 绑定了 `subject` 则 `device` 必须是 `probe-<subject>` (旧 `AUTH_TOKEN` 不限)。`probe_config` 帧尚未实现。

| 方向 | 帧 | 说明 |
| --- | --- | --- |
| 服务端 → 探针 | `{ "t": "welcome", "v": 2, "head": 0, "now": ..., "role": "probe" }` | |
| 服务端 → 探针 | `{ "t": "probe_config", "subject": "nas-01", "config": { "idleSampleMs": 60000, "liveIntervalMs": 2000, "alerts": { "cpu": 90 } } }` | 连上时 (若有配置) 与配置变更时 |
| 探针 → 服务端 | `{ "t": "offer", "subjects": ["nas-01"] }` | 能提供的主体 |
| 服务端 → 探针 | `{ "t": "demand", "subjects": ["nas-01"], "intervalMs": 5000 }` | 有人在看, 开始推; `[]` 表示停 |
| 探针 → 服务端 | `{ "t": "metric", "subject": "nas-01", "points": [ { "ts": ..., "values": { "cpu": 12.5 } } ], "history": true }` | 指标点 |
| 探针 → 服务端 | `{ "t": "host", "subject": "nas-01", "info": HostInfo, "last"?, "avail"?, "beats"? }` | 主机信息, 拼进 `hosts` 帧的卡片 |
| 服务端 → 探针 | `{ "t": "probe_update" }` | 远程更新 (`POST /api/v1/probes/{subject}/update` 或自动更新) |
| 探针 → 服务端 | `{ "t": "probe_update_status", "subject": "nas-01", "stage": "download" \| "restart" \| "error", "done"?, "total"?, "err"? }` | 更新进度 (#206), Hub 转给在看这台主机的客户端 |

告警在探针本地判断, 通过 `POST /api/v1/events` 发送 (`dedupeKey: "alert:<subject>:<指标>"`, 恢复时 `status: "resolved"` 覆盖同一条)。
