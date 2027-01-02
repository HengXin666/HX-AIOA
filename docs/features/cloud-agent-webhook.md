# 云 Agent 服务接口需求: 回复完成回调 (Webhook), 直连事件流与附件下载

<!-- arch-patrol: upstream --> (本文的 `/api/v1/...` 是上游网关的接口, 不是 Hub 路由; 巡检尺子的文档对照跳过本篇)

提给云 Agent 服务的需求 (#187)。AIOA 的客户端在页面开着时直接连服务的事件流, 页面关着 (手机锁屏, App 被杀) 时希望由服务在 Agent 回复完成后主动回调 AIOA 服务端, 再由 AIOA 推送到手机。AIOA 不再定时去问 "回完没有"。

本页的 "云 Agent" 指插件 `hengxin666.cloud-agent` 接的云端服务, 在插件里用访问令牌接入, 不经群成员的 +。把云端个人助理接进群当成员 (云 Agent · 用户触发, 云 Agent · 定时巡群) 是另一回事, 见 [agent-kinds.md](../design/agent-kinds.md)。

## 1. 回调的注册与管理

鉴权与现有接口相同: `Authorization: Bearer <访问令牌>`, 回调只属于这个令牌。

| 方法 路径 | 请求 | 返回 |
| --- | --- | --- |
| `POST /api/v1/webhooks` | `{url, events: ["message.completed", "run.started", "run.failed"], secret?}` (运行事件见第 16 节; 不认识的事件回 400 `invalid_events`) | `{id, url, events, secret, createdAt}`; 没给 `secret` 时由服务生成, 只在创建时返回一次 |
| `GET /api/v1/webhooks` | - | `{webhooks: [{id, url, events, createdAt, lastDeliveryAt?, lastStatus?}]}` (不含 secret) |
| `PATCH /api/v1/webhooks/{id}` | `{url?, events?, rotateSecret?: true}` | 同创建; 轮换时返回新 secret |
| `DELETE /api/v1/webhooks/{id}` | - | `{ok: true}` |
| `POST /api/v1/webhooks/{id}/ping` | - | 立刻投递一条 `webhook.ping`, 返回这次投递的状态码与耗时 |

- `url` 只收 https。每个令牌最多 10 条。
- 可选: 发消息时按条决定要不要回调: `POST /api/v1/bots/{botId}/messages` 与按会话发送的接口都接受 `notify: false`, 默认 true (令牌下有回调时)。

## 2. 投递

`POST <url>`, 请求头:

| 头 | 说明 |
| --- | --- |
| `Content-Type` | `application/json` |
| `X-Webhook-Id` | 回调 id |
| `X-Webhook-Event` | 事件名, 如 `message.completed` |
| `X-Webhook-Delivery` | 本次事件 id (重试时不变, 接收方按它去重) |
| `X-Webhook-Timestamp` | 秒级 Unix 时间 |
| `X-Webhook-Signature` | `sha256=<hex>`, 即 `HMAC-SHA256(secret, timestamp + "." + 原始请求体)` |

`message.completed` 的请求体:

```json
{
  "id": "evt_01H...",
  "type": "message.completed",
  "createdAt": 1764000000000,
  "botId": "bot1",
  "accountId": "a1",
  "projectId": "p1",
  "messageId": "m-reply",
  "replyTo": "m-sent",
  "status": "done",
  "error": null,
  "preview": "回复正文前 200 字",
  "toolCalls": 3,
  "final": false
}
```

- 触发时机: Agent 的这条回复已经落定 (没有进行中的工具调用或状态块), 每条回复只触发一次, 一回合有几条就投几次 (`replyTo` 都是同一条, #756); 失败或被中断也触发, `status` 为 `error` / `interrupted` 并带 `error`。
- `final` (#756): `false` 是一条回复写完; 回合结束 (下一条用户消息, Hark 不再跑这个会话, 30 分钟没新回复或盯满 2 小时) 时网关再投一次 `final: true` 的结束标记, `messageId` 是最后一条回复, `preview` 为空。不带 `final` 的是只投首条的旧网关。
- `replyTo` 是触发这次回复的用户消息 id, 即发送接口返回的 `messageId`, AIOA 用它对上自己发出的那条。
- 不要带完整消息与工具输出, AIOA 收到后会用现有的消息接口取。

## 3. 可靠性

- 接收方 10 秒内回 2xx 算成功; 其余 (含超时) 按 1 分钟, 5 分钟, 30 分钟, 2 小时, 6 小时退避重试, 24 小时后放弃。
- 至少一次投递, 同一事件的 `X-Webhook-Delivery` 不变; 不要求顺序。
- 连续失败 3 天的回调自动停用, `GET /api/v1/webhooks` 里能看到 `lastStatus`。

## 4. 安全

- 只投递到 https; 不跟随重定向。
- 接收方校验签名, 并拒绝与当前时间相差超过 5 分钟的 `X-Webhook-Timestamp` (防重放)。
- secret 可轮换: 轮换后 24 小时内新旧两个都签 (`X-Webhook-Signature` 带两个值, 逗号分隔)。

## 5. 直连事件流 (现有 `GET /api/v1/events`) 的补充

AIOA 客户端会直接连这个 SSE。为了浏览器能连, 也为了断线不丢:

- 跨域: 允许配置放行的来源 (至少放行 AIOA 的域名), 预检返回 `Access-Control-Allow-Origin`, `Access-Control-Allow-Headers: Authorization, Last-Event-ID`; 浏览器的 `EventSource` 不能带请求头, 所以也请支持 `?access_token=` 或一次性的短期票据 (`POST /api/v1/events/ticket` 返回 60 秒内有效的 `ticket`, 连接用 `?ticket=`)。
- 每条事件带 `id:`, 支持 `Last-Event-ID` 续传最近 5 分钟的事件。
- 每 20 秒发一行注释 (`: ping`) 心跳, 防止中间代理断开。
- `message_delta` 写明 `text` 是增量还是到目前为止的全文 (建议增量, 并带 `seq`)。

## 6. AIOA 这边

- 接收地址: `POST https://<AIOA 服务地址>/api/v1/cloud-agent/hook/{接入 id}`, 插件 `hengxin666.cloud-agent` 的 "后台提醒" 开关打开时由 AIOA 自动注册与注销。
- 收到 `message.completed` 后往插件群发一条带推送的消息 (App 关着也能收到), 不再由服务端闹钟轮询。

## 7. AIOA 实现说明 (服务端)

- 代码: 开关与注册在 `server/src/cloud-agent/service.ts`, 回调在 `server/src/cloud-agent/webhook.ts`, 群推送在 `server/src/cloud-agent/notify.ts`; 公开路径由 `server/src/api.ts` 转发, 协议常量与类型在 `protocol/src/v1/plugin-cloud-agent.ts`。
- 开关: `POST /api/v1/cloud-agent/gateways/{id}/notify` 带 `{enabled: boolean}`。打开时先 `GET /api/v1/webhooks` 找同 url 的回调, 有就复用 (本地没有 secret 时 `PATCH {rotateSecret: true}`), 没有就 `POST` 注册; 注册与复用都订 `["message.completed", "run.started", "run.failed"]` (#1055, `server/src/cloud-agent/hook-events.ts`): 新建时网关回 400 `invalid_events` 就退回只订 `message.completed`, 复用的回调没订运行事件就 `PATCH {events}` 补订 (被 `invalid_events` 拒是旧网关), 结果记在 `cloud_agent_gateway.hook_run` (1 订上, 0 网关不支持, NULL 没问过), `notify.runEvents` 给出; #1055 前注册的在下一次自动检查 (`ensureNotify`, 列接入时) 补订一次, 再存一次开关也会再问 (网关可能升级了), 补订连不上记 `hook_at` 10 分钟后再问; secret 用 `seal/unseal` 加密进 `cloud_agent_gateway` 的 `hook_secret` / `hook_secret_prev`, 轮换前的旧 secret 保留 24 小时。关闭时 `DELETE /api/v1/webhooks/{id}` 并清空本地回调字段。
- 回调: `POST /api/v1/cloud-agent/hook/{id}` 不要求 bearer。按 `X-Webhook-Id` 对保存的 webhook id, `X-Webhook-Timestamp` 与当前时间差不超过 300 秒, `X-Webhook-Signature` 按 `sha256=<hex>` 校验 `HMAC-SHA256(secret, timestamp + "." + 原始请求体)`, 支持逗号分隔的多个值。`X-Webhook-Delivery` 在内存去重 (#1360), 处理成功记 done, 失败删掉等云端重试; DO 回收后的重投靠处理幂等。最近一次回调不再写接入表, 列表带探测时读网关 `GET /webhooks` 的 `lastDeliveryAt / lastStatus`。
- 推送: 发送接口在 notify 打开时把 `messageId` 写 `cloud_agent_sent`; 回调按 `replyTo` 找到这条, 用 `messages(id, botId, {accountId, projectId})` 取归一化消息, 取不到用 `preview`。`done` / `error` / `interrupted` 都往 `plugin-hengxin666.cloud-agent` 发一条带推送的消息, 群不存在时 `patchChat` 建群。消息带跳转目标 `data.open = {to: "plugin", plugin: "hengxin666.cloud-agent", path: [接入, accountId, projectId]}` 与 `data.url = /#/plugins/hengxin666.cloud-agent/...`, 点推送或气泡上的 "打开" 直达那个会话 (见 [api/cloud-agent.md](../api/cloud-agent.md) "提醒直达")。同一会话更早还在跑的发送 (运行中插话) 随这条一起落定。
- 兼容: `?watch=1` 只作为旧客户端兼容, 未开提醒时先自动打开并登记, 不再排 `ctx.timers`; 旧 watcher 路由返回空数组。`CloudAgentGateway.notify` 返回 `{enabled, id?, lastDeliveryAt?, lastStatus?}`, 不返回 secret。

## 8. 附件下载接口 (BotArk 已实现)

消息里的附件 (`media` / `artifacts`) 多是 Hark 的内部引用 (`harkatt://<s3 key>`, `harkfile://...`) 或相对路径, 客户端拿不到文件。请新增:

- `GET /api/v1/accounts/{accountId}/artifacts?ref=<引用>`, `Authorization: Bearer <令牌>` (与其它接口同一令牌)。`ref` 是消息附件里原样给的引用: `harkatt://` / `harkfile://`, 相对路径, 或本服务自己的地址; 只认这个账号能看到的附件, 不去取任意外部地址 (防 SSRF)。
- 成功: `200`, 流式返回文件字节, 带真实的 `Content-Type` (如 `image/png`), 能给就给 `Content-Length`; 内部可用 `downloadHarkArtifact` (Hark `/files/download` 预签名) 取。也可以 `302` 跳到 https 的预签名地址 (AIOA 跟随时不再带令牌)。
- 找不到, 已过期或这个账号没有: `404`。AIOA 收到 404 时客户端照旧显示 "云端暂未提供下载", 所以没上这个接口的老版本也兼容。
- 消息接口 (`GET /accounts/{id}/projects/{项目}/messages` 与 SSE `message`) 每条带 `media: [{kind, path, name, mimeType}]`, `path` 多为 Hark 的相对地址 `/api/files/<会话>/artifact?key=...`, 原样作 `ref`; BotArk e99ec2b 之前项目消息把 `media` 丢了, 客户端因此一直看不到图。
- 消息里已经有绝对 https 签名地址 (`signedUrl` / `url` / `download_url` 指向对象存储) 时 AIOA 直接用, 不经这个接口。

AIOA 侧: Hub 代理 `GET /api/v1/cloud-agent/gateways/{接入}/media?accountId=&ref=` (只给接入所属账号本人) 带令牌转到上面的接口, 只回传图片 / 音视频 / pdf / 纯文本 / 压缩包 / Office 类型 (不回传 html / svg / xml), 单个不超过 20 MB, 60 秒超时; 代码在 `server/src/cloud-agent/media.ts`, 引用规则在 `protocol/src/v1/plugin-cloud-agent-media.ts`。

## 9. 整轮回复聚合成卡片 (#685) 与对上游 (BotArk) 的要求

一次发送的回复常常是 "先回几条, 做些操作, 再回正文和图片", 回调只说明其中一条写完。AIOA 因此按 "一轮" 收, 不按单条:

- 一轮 = 发出的那条用户消息之后, 下一条用户消息之前的全部 `assistant` 消息 (按 `createdAt`); 发出那条不在这页时用回调的 `messageId` 定位。切点 `hengxin666.cloud-agent.run.collect`, 默认实现 `collectRun` (`server/src/cloud-agent/render.ts`)。
- 用到的消息字段: `text` 与 `blocks` 里的正文 (`markdown`), 工具调用 (`tool`: `name` / `status` / `summary`, 相邻的并成一组 "N 步操作"), 出错 (`error`); `media` / `artifacts` (图片与文件, 地址经第 8 节的 Hub 代理); 进行中的工具或状态 (`jobStatus` / `status` 块) 判断这一轮回完没有 (`runSettled`)。
- 画成协议 `MsgCard` (`protocol/src/v1/chat-ext.ts`, 切点 `hengxin666.cloud-agent.run.render`), 同一轮用同一个去重键原地更新那条群消息 (切点 `run.push`), 只在第一次落定时响铃, 之后补来的内容静默更新; 回调漏了或提前到, 由定时跟进 (`run.follow`) 再取。两端画法: Web `client/web/src/ui/chat/MsgCard.tsx`, 安卓 `ui/chat/MsgCardView.kt`, 切点 `ui.message.card`。
- 分段 (#861): 卡片另带 `segs` (`MsgCardSeg`: `id`, `role` user / assistant, `who.name`, `at`, `parts`), 第一段是发出的那条 (我), 之后 Agent 每条回复一段, 不再并成一段; 两端画成一段对话, 默认只露最新一段 (切点 `ui.message.card.fold`); 平铺的 `parts` 照旧给旧客户端, 段与平铺合起来超过 64KB 时只留段。
- 桥接回群 (#672 #681 #687): 一回合是一张回合卡 (第 12 节), 首段在回调时开张, 盯梢取回的后续回复按网关顺序接在后面, 附件先占位, 存成群文件后原地换上。回调里只取正文与附件清单不取附件字节 (网关回调 10 秒超时), 首段的附件交给盯梢 1 秒后存; 附件暂时取不到 (#713) (上游还在生成时附件接口回 404, 连不上, 超时, 5xx) 时占位留着 "正在取", 按 5, 10, 20, 30, 60 秒退避再取 (待取清单记在盯梢表里, 重启照样续), 从第一次取算起 10 分钟还取不到才写没取到; 类型不允许或超限立即写没取到; 回复已盯完 (下一条用户消息, 30 分钟没新回复) 也等附件都有结果再定稿; 同一投递还在处理时重投回 409, 处理中超过 50 秒 (上次处理被掐断) 的重投接过来重做。
- 我那条收进回合卡 (#861): 群里我 @ 桥接 Agent 的那条与引用链落进这一回合并 @ 它的补充, 回合卡开张后不再在群消息流单独显示 (卡顶已有引用, 补充插在卡的时间线上), 切点 `ui.chat.message.fold-into-card`; 回合卡与没有 `face` 的分段卡片都可整体收起。

已知的上游问题与 AIOA 的兜底:

| 现象 | 原因 | AIOA 兜底 | 请上游做 |
| --- | --- | --- | --- |
| 回调里的消息找不到, 推送退回 `preview`, 图片丢失; 桥接盯梢第一轮就 "对不上" 停掉, 后面的回复没回到群里 | 回调的 `messageId` / `replyTo` 是 `hark_<id>`, 消息接口里是 `<id>` | 先按原样找, 找不到去掉来源前缀再找 (`listId` / `bareId`); 盯梢游标对不上时从发出的那条续 | 回调, 发送接口与消息接口用同一套 id |
| 先回几条, 做完操作再回的正文和图片迟迟不到群里 | 每次发送只在第一条回复落定时回调一次 (`scheduleReplyPoll`) | 旧网关: 定时跟进与盯梢接住后面的消息 (固定 60 秒; 有几个回合在盯时对齐到同一个 60 秒刻度, 一次唤醒取完, 最多晚 60 秒, DO 时长) | 已做 (BotArk 1.8.6, #756): 每条回复落定都回调, 回合结束再投 `final: true` |
| 偶尔把上一轮的回复当成这一轮的回调 | 回复监听没带发送前已有的消息 id | 按 `replyTo` 的位置切一轮, 不信回调里的单条 | 监听时带上发送前已有的消息 id, 只认之后新出现的 |

## 10. @ 转发带图 (#691) 与对上游的要求

群里 @ 桥接的云 Agent (#672) 时, 这条消息自带的附件与它直接引用的同群那条的附件一起交给切点 `agent.mention.forward` (入参 `files`); core (`CtxService.forward`, `mediaOf`) 只转其中的图片: 从 AIOA 存储 (R2 或 Drive) 读出字节, 编成 base64 放进切点 `agent.session.send` 的入参 `media: [{name, mimeType, data}]`, 云 Agent 插件 (`server/src/cloud-agent/session-send.ts`) 原样放进上游发消息请求体的 `media` 字段, 带图时超时放宽到 60 秒。限额与上游一致 (协议 `CLOUD_AGENT_SEND_MEDIA_MAX_BYTES` / `CLOUD_AGENT_SEND_MEDIA_MAX_COUNT`): 只收 `image/*`, 单张 ≤10 MB, 每条 ≤9 张。超限, 读不到的图片在正文末尾留一行 `[图片] 名字`, 非图片附件留 `[文件] 名字` (正文里已有同一行就不重复), 都不进 `media`。

对上游的要求:

- `POST /api/v1/bots/{botId}/messages` 与 `POST /api/v1/accounts/{accountId}/projects/{projectId}/messages` 接受可选 `media: [{name, mimeType, data}]` (`data` 是 base64), 只收 `image/*`, 单张解码后 ≤10 MB, ≤9 张, 超限返回 400; 有 `media` 时 `text` 可以为空, 两者都空返回 400; 请求体上限要装得下 9 张图。
- 图片要上传进这次发送的会话, 作为附件随这条用户消息发出; 没有指定会话时先确定会话 (取主会话或新开), 再上传。
- 不认识 `media` 的旧版本会忽略它: Agent 只收到正文, 看不到图, AIOA 不另外报错。BotArk 的实现见 HengXin666/botark#33。

## 11. 回复里的图片与文件进群 (#696)

桥接回发 (回调首段 `webhook.ts` 用 `turnParts` 取正文与附件清单, 附件由盯梢 `bridge-watch.ts` 经 `keepTurnMedia` 存, 再用 `fillMedia` 填回; `turnParts` `normalizeMessage` 在 `server/src/cloud-agent/render.ts`, `keepTurnMedia` `fillMedia` 在 `server/src/cloud-agent/media.ts`): 回复正文按顺序并成一条 (正文里的 Markdown 图片 `![名字](http(s) 或 scheme:// 地址)` 由 `normalizeMessage` 抽成附件并从正文删掉) (只有附件的消息不再贡献 `[图片] 名字` 占位); 每个附件 (`normalizeMessage` 解析出的 `media`) 经这条接入的附件代理 (`proxyMedia`, 上游 `GET <base>/api/v1/accounts/{accountId}/artifacts?ref=`) 取字节, 别处的 https 签名直链直接取; 限类型 (`cloudMediaTypeOk`) 与大小 (图片 ≤10 MB `CLOUD_AGENT_REPLY_IMAGE_MAX_BYTES`, 其它 ≤20 MB `CLOUD_AGENT_MEDIA_MAX_BYTES`), 用 `FileStore.save` 存进本群 (上传者记 `ctx:<令牌 id>`)。存好的文件按附件 id 换进回合卡 (第 12 节) 的占位, 两端照群图片画 (可预览, 进群相册) 或可下载的文件卡片。同一回合同一地址只存一次, 同一群同一地址存过且文件还在就复用。取不到, 超限, 类型不允许或没有存储后端的, 卡上那一格写 "没取到"。


## 12. 桥接回合卡 (#687)

群里 @ 桥接的云 Agent 后, 这一回合转回群的内容是一条带 `data.card.face` 的消息 (回合卡), 进行中原地长, 落定后定稿; 两端只画字段 (切点 `ui.message.card`: Web `client/web/src/ui/chat/MsgCard.tsx` 的 `TurnCardView`, 安卓 `ui/chat/MsgCardView.kt` 的 `TurnCard`, 都是 `KitAgentCard`, 不套气泡; 卡上方是 Agent 的头像, 名字与身份标 (回合卡自成一张, 前后都重新起头), 引用块在卡里顶部, 只写 "回复 发起人" (卡头已写回的那句); 连着的图画 `KitAlbum` 宫格, 点开左右翻)。

- 数据形状 (`protocol/src/v1/chat-ext.ts`): `MsgCard { state, parts, face? }`; 部件同 #685 (正文 / 操作 / 附件 / 提示), 回合卡多出: 正文 `fold` (超过 `TURN_FOLD_CHARS` 默认收起), 附件 `id` (来源里的键, `render.mediaKey`), `file` (存进本群的文件), `wait` (还在取), `caption` (同一条回复里紧挨在图前, 不超过 `TURN_CAPTION_CHARS` 字的一行正文, 收成图的说明, 摘要里仍在图前); `face` 是服务端每次改卡时按 `turnFace` 算好的显示模型: 标题 (回的是哪句), 状态词与语气 (工作中 / 已完成 / 出错), 色条 `series` (按 Agent 来源), 开始与定稿时间, 进行中一行 `live`, 小事实 (几段文字, 几张图, 几个文件, 几步操作, 用时)。没有 `face` 的旧卡照 #685 画。
- 改卡只经协议纯函数 `turnApply(prev, step, head, now)` (`TurnStep`: `append` 按网关原始顺序接部件, 附件按 id 去重, 图前的一行说明收进图, 连着的附件并成一个部件 (两端把其中连着两张以上的图画成宫格); `media` 把占位按 id 原地换成文件, 位置不动; `settle` 落定, 去掉转圈, 出错加一行提示, 状态不回退, 迟到的 append 照接)。顺序只由网关决定: 首段在回调时以 `append` 开张, 之后的回复与附件都接在后面, 不按 "首段原地更新" 重排, 图片不会跑到首段前面。
- 服务端 (`server/src/ctx/send.ts` `postTurn`, 切点 `agent.mention.reply` 的 core, 入参 `step: TurnStep`): 同一回合用去重键 `bridge:<seq>` 原地更新并保留对那条 @ 的引用, 一张装不下 (`turnFits`: 40 段或 64 KB) 另起 `bridge:<seq>#2`, 最多 20 张; 正文 `text` 是 `turnText` 摘要 (通知, 会话列表, 复制, 搜索用)。部件来自 `render.ts` `turnParts` (每条网关消息: 正文, 相邻工具调用并成一组, 出错一行, 它的附件占位); 盯梢 (`bridge-watch.ts`) 经 `keepTurnMedia` 把附件存成本群文件 (进群相册) 后发 `media` 步, 后续回复先 `fillMedia` 填好再 `append`; 盯梢停 (下一条用户消息, 30 分钟静默, 对不上, 取不到) 时 `ctx.bridgeEnd` 发 `settle`。
- 样例 `protocol/fixtures/msg-card/turns.json` (工作中, 已完成, 出错) 由服务端单测 `server/test/turn-card.test.ts` 用 `turnApply` 生成并核对 (`UPDATE_FIXTURES=1` 重写); Web 自测 `client/web/src/ui/chat/msg-card.check.tsx`, 截图 `/?chatmock&turn`; 安卓 `MsgCardTest` 与截图 `MsgCardShotTest` (`roborazzi/chat/11-turn-*`) 读同一份。

## 13. 实时动态, 每段时间与执行记录 (#712)

主人 2026-12-16: 群里看不到云 Agent 的完整执行记录; 群里时要主动抓上游 "思考" "正在执行" 推进群; Web 左下只写 "XX 工作中"; 每段输出要有出现 / 更新时间, 不然分不清新旧。

**上游动态从哪来** (#729 起): 只从取回复时游标之后还在生成的消息推: 进行中的工具写 "正在执行 X", 进行中的 `jobStatus` 写它的中文说明, 只是正文在写写 "正在写回复" (`render.ts` 的 `liveOf`)。不再单独 GET 网关工作区快照 (`/workspace` 的 `activityText`): 那是每 5 秒一次的纯轮询, 网关没有对应的推送事件 (见第 14 节)。转发时仍 `POST /accounts/{id}/watch` 请网关盯这个对话 (一次)。

**节奏**: 转发发出后登记 pre 行, 回调前不取任何东西, 只在等回调的时限 (31 分钟) 过后醒一次, 还没回调就把回合卡写出错; 回调到了由 `watchBridge` 升成盯梢; 逐条回调的网关 (回调带 `final`, #756) 之后每条回调经 `nudgeBridge` 把闹钟拨到现在立即取会话接上卡, `final: true` 取完就停; final 丢了或迟迟不到时, 取会话见上游已不在跑 (没有进行中的块) 且最后一条回复后安静 2 分钟 (`CTX_BRIDGE_IDLE_MS`) 就落定回合 (登记后与每条回复后 2 分钟看一次), 上游还在跑定时只每 5 分钟 (`BRIDGE_PUSH_POLL_MS`) 兜底, 最长 6 小时; final 之后取会话失败按 1 分钟重取, 连续 5 次取不到就落定; 旧网关固定每 60 秒 (`BRIDGE_POLL_MS`) 取一次会话接后续回复; 取的同时顺带推动态; 不是桥接的发送到点就丢掉。

**写到哪**: `ctx.bridgeDoing` 记进转发记录 (`ctx_bridge.live`), 经切点 `agent.mention.reply` 以 `{ op: "live", text }` 一步改回合卡 (`face.live` + `face.liveAt`; 还没卡时开张, 所以回调前群里就看得到它在做什么; 落定后不写), 再经 `agent.mention.work` 重算在线状态 (`CtxWork.live`)。两端: 回合卡底部一行流光写它 (右侧它变的时间); 输入框上方的工作轨 (安卓 `ChatWorkRail`) 写 "名字: 动态", 头像套转动光环 (安卓 `OrbitAvatar`), 没有动态写 "名字 工作中"; Web (#773) 改成输入框左上角一个胶囊 (`ChatAgentRail`), 每个工作中的头像都转 (`KitOrbit`), 点开逐个列出动态, 点一行开它的窗口, 侧栏左下角另有跨群的 Agent 状态 (#1490, `AgentBoardItem`, 协议 `agentBoard` 按 presence 与我接入的令牌分 工作中 / 异常 / 待命 / 空闲, 带群, 议题与最后活动; 任务看板整页顶上同一份 "群里的 Agent"); 回合卡里每段画成子消息 (细线, 圆点, 第几条与时间); 状态行只留出错, 超时与人。

**每段时间**: 协议 `turnApply` 给每个部件, 步骤, 附件盖 `at` (第一次出现在卡上) 与 `upd` (原地改动: 占位换成文件, 同一组接了新项), `face.upd` 是卡上内容最近一次变的时间 (动态变了不算)。写法协议 `turnAgo`: 1 分钟内 "刚刚", 1 小时内 "N 分钟前", 更久两端按本地时区写 HH:mm, 跨天 月/日 HH:mm (同消息时间); 两端每 30 秒重算。卡头右上 "更新于 X", 每段左上一行淡色时间, 改过且写法不同再加 " · 更新 X"。

**执行记录** (#1835 起两端已删卡上的键与抽屉, 主人 2026-12-26 "执行记录毫无用处", 下面的接口与切点 `agent.turn.record` 暂留, 删除另开): 卡上 `face.src` 是发起这回合的那条 @ 的 seq; "执行记录" 键调 `GET /api/v1/chats/{channel}/turns/{seq}/record` → `TurnRecord { agent, owner, items[], note? }`, 条目是网关这个对话最近 100 条 (用户消息, 回复, 操作, 还在跑的动态), 这一回合的标 `mine`。

权限 (切点 `agent.turn.record`, 入参 `{ grant, channel, seq, by, mid, allowed, limit }`, 结果 `{ items?, note?, denied? }`):
- 先要能读这个群 (同 `GET /chats/{channel}/ctx`)。
- core 算 `allowed` = 接入人本人, 或按令牌的 "谁能 @ 它" (`ctxMentionAllows`) 能 @ 它的人。理由: 能 @ 它的人发的话本来就进这个对话, 它的回复也回到群里; 不能 @ 的人不该看到接入人私下跟它说的。core 不许看给 `denied` (403 "只有接入它的人与能 @ 它的群成员能看执行记录"), 许看但没有管会话的插件接时给 `note` (没有记录)。
- 云 Agent 插件的切面: 网关是本插件登记且是颁发人接入的, 取 `messages` 给 `items`。插件可改 `allowed` 收紧 (比如只给接入人) 或放宽, 也可整个换成自己的记录; 接入人单独的开关另开 issue。

## 14. 推送为主, 轮询只兜底 (#729)

主人 2026-12-16: 上游通信要推送式 (网关处理完 POST 给我们, 我们经长连推给用户), 不要我们轮询; 省 Cloudflare 请求, CPU 与 DO 用量。

**网关现在推什么**: BotArk (`src/main/web/webhookStore.ts`) 有 `message.completed`, 以及 #1055 起的 `run.started` / `run.failed` (第 16 节)。1.8.6 起 (#756) 首条之后继续盯同一会话 (`followReplies`, 在 VPS 上跑, 不占 Cloudflare), 每条回复落定都投, 回合结束再投 `final: true`; 1.8.5 及以前只投首条。还没有: Agent 动态 (思考 / 正在执行), 附件可下载。原路径与现在路径的对比 (耗时与 Cloudflare 用量): [bridge-push.svg](../design/mockups/bridge-push/bridge-push.svg)。 <!-- check-docs: ignore -->

**AIOA 还剩的取**:

| 谁 | 以前 | 现在 | 为什么还要 |
| --- | --- | --- | --- |
| 桥接回调前 (pre) | 每 5 秒 GET 一次动态 | 不取, 31 分钟时限醒一次 | 回调是推来的 |
| 桥接回调后 | 每 5 秒 GET 动态 + 15/30/60 秒取会话, 盯 30 分钟 | 逐条回调的网关: 每条回调到立即取一次, `final` 就停, 上游不在跑安静 2 分钟也停, 在跑时 5 分钟兜底; 旧网关: 每 60 秒取会话, 30 分钟没新回复停 (动态都从会话推) | 兜底投递丢失; 旧网关不推后续回复 |
| 完成推送跟进 run.follow (`followNext`) | 发出起 10/20/30/60 秒取会话 30 分钟, 落定后再 10 分钟 | 回调前每 5 分钟兜底一次 (投递丢了时接住), 落定后每 60 秒取 10 分钟; 回调带 `final` 的逐条回调网关落定后不再取 (#1676, 只记内存, DO 回收后照旧取) | 网关不推后续回复 |
| 附件重取 | 5/10/20/30/60 秒, 10 分钟放弃 | 不变, 只在有附件取不到时 | 网关不推 "附件可下载" |

**估算** (一回合: 首条回复 2 分钟后回调, 之后 30 分钟静默才停; 每次醒 = 1 次 DO 闹钟 + 盯梢表 1 行写): 以前桥接约 24 (回调前动态) + 360 (回调后动态) + 32 (取会话) ≈ 416 次上游请求与约 390 次闹钟; run.follow 再约 50 次。现在桥接约 30 次, run.follow 回调前 0 到 1 次加落定后 10 次, 合计约 40 次, 降约 90%。回调后不取的话后续回复进不了群, 所以还剩这 30 次, 要靠上游补事件去掉。

逐条回调后 (#756, 例: 3 条回复 6 分钟内回完): 后续每条进群从平均约 30 秒 (最坏约 61 秒) 降到约 2 到 3 秒; 桥接盯梢约 36 次唤醒与取会话降到约 5 次, 回调多 3 次; 只回一条的回合从约 30 次降到约 1 次。

**请上游 (BotArk) 补的事件** (补上后 AIOA 删掉对应的取):

1. 已做 (BotArk 1.8.6, #756): `message.completed` 每条 assistant 回复落定都投一次 (现在每次发送只投首条), 带 `replyTo` 不变; 整轮结束再投一次 `run.completed` (或 `message.completed` 带 `final: true`)。有了它回调后的 60 秒取会话与 run.follow 都删掉。
2. `agent.activity`: 账号 / 对话的动态变了就投 (`accountId`, `projectId`, `busy`, `text`, 节流到每 5 秒最多一次), 回合卡的 "正在执行" 由它推。
3. 附件要等生成时 (`/artifacts?ref=` 先回 404), 生成好投 `artifact.ready` (`accountId`, `ref`), 附件重取删掉。
4. 网关已修但 VPS 没部署: 附件缓存键丢查询串 (BotArk #41, f185dc2, v1.8.4), 1.8.3 下同一账号所有 `/api/files/<会话>/artifact?key=...` 回同一张图。

**附件**: 回调后 1 秒取字节存进本群存储 (R2 或 Drive, `FileStore.save`), 卡上只引用本群文件, 之后不再依赖上游地址。上游 media 里的网页链接 (GitHub PR / 提交: http(s), 文件类, 没有类型, 不是签名直链, 末段无扩展名, `render.ts` 的 `isPageLink`) 归一时变成正文链接, 不当附件去取。

## 15. 派活状态推给派活方, 换 IP 等新出口稳定 (#1053)

主人 2026-12-22: "我投递过去了, 但那边 IP 出错没连上上游, 我以为还在等待, 实际上已经失败了。" "在还没完全切换成功时, 你就去下定决策了, 这只会导致死循环永远不会成功啊。"

**op_state**: 桥接转发每次状态迁移, 服务端往全局流 (`/api/v1/ctx/stream` 的 WS) 推一帧 `ctx_op { event: CtxOpState }` (协议 `ctx-stream.ts`): `forwarded` (网关收下), `switching` (换完 IP 等新出口, `retryAt` 后重发, `rotations` 第几次), `delivered` (送达: 订了运行事件的网关以 `run.started` 为准, `via: "run"`, 之后首条回复不再推; 旧网关以首条回复回调为准, `via: "reply"`), `unacked` (#1055, 订了运行事件的网关收下 90 秒还没 `run.started` / `run.failed` / 回复, 非终态, 见第 16 节), `done` (回合落定), `failed` (`reason`: `ip` 换满 IP 仍被拦, `no_quota` 409 / 429 或像额度的报错, `network` 5xx / 连不上 / 超时, `send_fail`, `auth` 401, `gone` 令牌结束或 404, `timeout` 31 分钟没等到回调; 分类在协议 `ctxOpReasonOf`)。帧里有那条 @ 的 `seq`, `room`, 被派活 Agent 的令牌 id 与名字, 父令牌 `issuer` (自助接入的才有), `text` 是服务端写好的一行 (`[派活] 名字 #seq 失败: IP 被拦 (已换 3 次)`)。只推给此刻连着, 读得到那个群, 且订阅条件放行的 WS (切点 `ctx.stream.op`, core 协议 `ctxOpMatches`: `kind` 指定了要含 `op_state`; 没指定 `kind` 时 `from` / `mention` 订阅不收; `room` 照样限群; `topic` 只收窄消息); 不落库, 没有游标, 断线期间的不补, 长轮询收不到, 落定状态仍以 `ctx_bridge` 与回合卡为准。CLI: `ctx watch` 默认与 `--kind op_state` 都收, stdout 一行 NDJSON, stderr 打 `text`; `ctx dispatch --confirm` 等报到时收到它的 `failed` 立即按服务端原因换人, `switching` 把报到窗口顺延到 `retryAt` 后再给满。

**在跑回合快照 (#1117)**: 订阅条件收 `op_state` 的 WS 每次连上 (含重连), 服务端在补发消息前先推一帧 `ctx_op_snap { ops: CtxOpState[], ts }`: 此刻所有开着的回合 (`ctx_bridge` 部分索引 `ctx_bridge_open` 一次查询; `queued` 排队, `forwarded` 等回调且没过时限, `delivered` (`via: "reply"`) 盯梢中, 有动态时写进 `detail`), 令牌结束的不给, 逐条过读防护与切点 `ctx.stream.op`, 没有也推空数组。订阅方据此知道目标是不是正在跑, 重连后对账: 等的回合不在新快照里就是断线期间落定的, 不用轮询补帧。订阅条件新增 `agent` (查询参数 `agent=名字或令牌 id,...`, 可带 `ctx:` 前缀): 只收窄操作状态与快照, 不挡消息。CLI `hxaioa ctx sub` 用它订阅 Agent 跑完。

**回合结果 (#1117)**: `GET /api/v1/ctx/turn/{seq}` (要 read) 给起回合那条 @ 下被派活 Agent 的回复, 回 `CtxTurnResult {seq, room, agents, replies}`。放行口径和操作状态帧一样: 群可读 (过读防护) 且对这一回合的 done 帧过切点 `ctx.stream.op` 放行; 不受议题范围 (`agent.topic.reach`) 限制, 所以只读自己议题的令牌也能拿到别的议题里它订阅的回合结果, 但只给那几条回复, 议题里别的消息照旧读不到; 令牌的过滤器照样作用。不是派活回合的 seq, 或一个 Agent 都没放行, 回 404。成本: 一次 Worker + 一次 DO 请求, 读 `ctx_bridge` (群, seq) 索引几行加那条 @ 之后最多 `CTX_REPLY_SCAN` 条消息, 与 `ctx thread` 同量级。成本: 每次连上多 1 次索引查询, 不新增请求, 不新增定时器。

**换 IP 的节奏** (`server/src/cloud-agent/rotate.ts` `withRotate`, 常量在协议 `plugin-cloud-agent-account.ts`): 403 才换 (切点 `cloud-agent.forbidden.retry`, core 最多 `CLOUD_AGENT_ROTATE_MAX` 次), 换完先等结果的 `waitMs` (core 3 秒起每次翻倍封顶 30 秒, 插件可改) 再重发; 换完 30 秒 (`CLOUD_AGENT_SETTLE_GRACE_MS`) 内连不上 / 超时 / 5xx 算新 IP 没稳, 同一 IP 2 秒起翻倍 (封顶 10 秒) 重试, 不再换也不计次, 过了宽限仍不通按 IP 失败; 再来 403 才再换; 总预算 2 分钟 (`CLOUD_AGENT_ROTATE_BUDGET_MS`) 用完判失败, 带换过几次。注意: 超时的那次网关可能已经收下, 宽限内重发可能让 Agent 收到两遍。

**CF 用量**: 每次迁移 1 帧 WS 发送 (每个在线订阅一次 `ctx.stream.op` 判定, 订阅 60 秒缓存, 缓存过期时按令牌重算范围, 读令牌行 1 次); 不新增行写, 不新增请求; 换 IP 的等待在发起请求的 Worker / DO 里 `setTimeout`, 最坏一次发送多占约 2 分钟墙钟 (原先几秒)。


## 16. 运行事件: 上游真正开始才算送达 (#1055)

主人 2026-12-22: "必须等到云 Agent 网关的上游真正出现了所谓的 '思考响应', 我们这边才能算作真正的投递成功"。

**契约** (头与签名同 `message.completed`, 协议常量 `CLOUD_AGENT_RUN_STARTED` / `CLOUD_AGENT_RUN_FAILED`):

- `run.started` `{id, type, createdAt, botId, accountId, projectId, replyTo, at}`: 上游第一个思考 / 工具 / 正文片段到了, 每个 `replyTo` 只投一次 (重试可能重投)。
- `run.failed` `{..., replyTo, reason: upstream_unreachable | quota_limit | auth | other, error, quota?: {used, total, resetAt (毫秒或 null)}}`: 收下后转上游失败, 立刻投; 之后不再投这个 `replyTo` 的 `run.started`, 但一定再投一条 `status: "error"` 的 `message.completed`。BotArk 把 Hark 出口 IP 被拒 (403 `hark_forbidden`) 报成 `upstream_unreachable`; `auth` 是 401 与非 Hark 的 403。
- 发送接口当场拒的仍是同步的 HTTP 错误 (第 15 节), 没有回调。重试下事件不保证顺序, AIOA 按 `replyTo` 与转发记录的状态判, 不按到达先后。

**AIOA 怎么处理** (`server/src/cloud-agent/hook-events.ts`, 验签, 时间戳与 `X-Webhook-Delivery` 去重同 `message.completed`; `replyTo` 对发送登记同一套 `sentFor`):

- `run.started`: 转发记录还在等回调 (`forwarded`) 时推 `op_state delivered` (`via: "run"`, `[派活] 名字 #seq 已送达 (上游已开始)`), 经 `ctx.bridgeDoing` 在回合卡写一行动态 "上游已开始" (还没卡时开张; 盯梢接手后按会话的实时动态换掉), 在盯梢行记 `acked`, 首条回复回调不再推 delivered; 重投的, 首条回复之后或 `run.failed` 之后到的都忽略。不记 "最近一次回调" (省一次行写)。
- `run.failed`: 原因经切点 `cloud-agent.run.fail` (core 协议 `cloudRunFailOf`): `upstream_unreachable` → `network` (原话带 `hark_forbidden` 或 403 时 → `ip`), `quota_limit` → `no_quota`, `auth` → `auth`, `other` → `send_fail`, 回合卡那一行 "上游连不上: 原话"。还在等回调的转发: 回合卡写一行出错 (还没卡时开张) 后经 `ctx.bridged` 判失败 (推 `op_state failed` 带 `reason` 与 `quota`, 回合卡落定出错, 工作流跟着落定), 像额度的交给同组备用 (#894); 盯梢中的经 `ctx.bridgeEnd` 落定出错; 丢掉盯梢行; 插件里的这次发送 (`syncRun`) 标出错, 通知群卡片写原因, 不再取会话。随后的 `message.completed` error 见转发记录已是 `failed`, 不回退也不再推 failed。
- `unacked`: 只对 `hook_run = 1` 的网关。桥接转发发出时 pre 盯梢行的下次唤醒设在 90 秒后 (`CTX_OP_UNACKED_MS`); `run.started` 到了把它拨回原来的等回调时限 (不多醒), `run.failed` 丢掉这行; 到点仍在等回调就推一帧 `op_state unacked` (`[派活] 名字 #seq 网关收下 90 秒还没开始`, 非终态, 转发记录与回合卡不动), 再回到等回调的时限。CLI `ctx dispatch --confirm` 收到它按未确认换人 (0.9.19)。旧网关 (`hook_run` 0 或 NULL) 不推, 送达仍以首条回复为准。

**切点**: `cloud-agent.run.fail` (新, 入参 `{uid, gateway, replyTo, reason, error, quota?}`, 结果 `{reason, text}`); 送达与动态仍经 `ctx.stream.op` 与 `agent.mention.reply`。

**CF 用量** (每次桥接派活): `run.started` 一次回调 = 1 次 Worker / DO 请求, 投递去重 2 行写, 盯梢行 1 行写, 转发记录 `live` 1 行写, 回合卡提前开张 1 条消息写 (之后首条回复变成改这条), 1 帧 WS, 闹钟改设 1 次, 不多醒; 没开始的多醒 1 次闹钟加 1 行写; `run.failed` 与原来 `message.completed` 出错的落定同量, 外加投递去重 2 行写。不新增轮询与出网。

## 17. 通知并进卡尾, 一个会话一张卡, 两种版式 (#1835)

主人 2026-12-26 (群「UI/UX产研大群」议题 #24761, 图例 #1777): "两种都实现，设置里可以切换、能预览效果，默认用推荐的那版。Web 和安卓一起改，全面扫同类入口和文案一起改，别只改一处。别改我没提过的其他界面样子。" "执行记录毫无用处，通知直接挂在消息尾部别单独发。"

- 通知群: 去重键从每次发送一张 `run:<messageId>` 改成每个会话一张 `conv:<接入>|<账号>|<会话>` (`server/src/cloud-agent/conv-card.ts`), 每次发送续成新段, 已回复 / 回复出错 / 收到补充写进卡尾 `MsgCard.tail` (协议 `turn-layout.ts` 的 `MsgCardTail` / `parseCardTail` / `withTail`, 至多 8 条, 和最后一条同文只换时间); 仍是同一条原地覆盖, 写入次数不比改前多。
- 群里回合卡: 卡尾一块 (切点 `ui.chat.turn.tail`) 写 状态 · 此刻在做什么 · 时间, 下面接通知小字与小事实; 执行记录按钮与抽屉两端都删。
- 版式 (切点 `ui.chat.turn.layout`, core 协议 `turnLayout`, 样例 `protocol/fixtures/turn-layout/cases.json` 两端同一份): `latest` 顶到最新 (默认, 图例推荐) 卡有新内容整条画到最下面, 原位一行淡提示 "Hark 的消息已移到最新 ↓ (14:52 更新)"; `locate` 原位定位 卡留在这一回合开始的位置, 它之后的短回复带 "定位" 键, 输入框上方胶囊写 "Hark 工作中 · 跳到它的消息 ↓", 点了滚过去并高亮。
- 设置: 存本机外观 `turn` (Web `core/appearance-model.ts`, 安卓 `AppearancePrefs.turn`, 切点 `ui.settings.turn-layout`), 我 → 外观 (安卓 设置 → 外观) "云 Agent 消息" 两个选项各带示意预览, 默认 顶到最新。版式是每个人自己的偏好, 只在端上排, 服务端不按版式改 seq。
