# 云 Agent 网关接口

内置插件 `hengxin666.cloud-agent` (L2a, 按 #176 的 `defineServerPlugin` 接入): 代码在本仓库 `server/src/cloud-agent/` (入口 `plugin.ts`), 协议在 `protocol/src/v1/plugin-cloud-agent.ts`, 上架清单在主人的私有源, 随部署清单是它的同版本副本 `server/src/cloud-agent/manifest.json` (#1357, `plugin.ts` import 它, 单测 `server/test/shipped-manifest.test.ts` 核对清单与代码, 并证明宿主按它落成组件空间; 两份要一起改)。不放 `plugins/`: 进了公开 `index.json` 官方源会遮住私有源的同 id 条目。#200 起按账号独享: 每个账号 (主人与子号) 自己启用, 自己的接入只有自己看得到, 调用者账号没启用时整组 404 (宿主门控); 只有账号本人能调 (Agent 的 key 返回 403)。接入表带账号列 `u` (#200 前的接入归主人); 回调按接入 id 找到所属账号, 那个账号没启用时 404。

每条接入存远端云 Agent 服务的访问令牌, 在服务端用 `TOKEN_SECRET` (没有时用 `AUTH_TOKEN`) 派生的密钥 AES-GCM 加密落库 (表 `p_hengxin666_cloud_agent_gateway`, 由 `ctx.table("gateway")` 命名), 任何接口都不返回它。服务端带它转发到远端的 `<base>/api/v1/*`, 出网只走宿主给的 `ctx.fetch`; 网关地址由主人配置, 所以代码随部署声明 `net:*`。地址必须是 https, 本机调试可用 `http://localhost` / `http://127.0.0.1`; 可以带路径前缀, 不能带账号, 参数或锚点。后台提醒另有 `cloud_agent_sent` 与 `cloud_agent_delivery` 两张表 (同样由 `ctx.table` 命名)。

插件不在 Hub 里挂长连接, 也不长等: 每个接口最多打一到两次远端 (单次 20 秒超时, 探测 5 秒), 发送只等远端受理, 回复由调用方轮询; 打开后台提醒后由远端在回复落定时回调, 服务端推一条到接入所属账号的通知群 (主人是插件群; 子号是它自己的 "云 Agent" 通知群 `self:<账号>:plugin-hengxin666.cloud-agent`, 只有它是成员, 主人的群列表, 推送与兜底推送里都没有; 子号只走长连提醒, 厂商推送与 Web Push 只到主人的设备), 不再定时去问。

## 登记清单 (#1737 P1)

CF 只回答 "我有哪些网关"; 客户端缓存后 24 小时内不再问, 网关的健康由客户端直探网关自己的公开接口 `<base>/api/v1/health` (跨域不通时才退回下面的 `health` 代理)。协议在 `protocol/src/v1/plugin-cloud-agent-registry.ts`。

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/registry` | `{rev, ttl, gateways: [{id, name, base, role: "owner", notify?}]}`; 不带令牌, 不探健康, 不打网关 (只有接入还没订上回调时补注册一次, 同下面的 `ensureNotify`); 回包带 `ETag: W/"<rev>"`, 带同值 `If-None-Match` 回 304 空包。`rev` 是清单内容的摘要 (FNV-1a), 接入增删改名, 后台提醒开关一变就变, 不另记计数行; `ttl` 秒 (86400); 只给账号本人, Agent 的 key 403 |

缓存规则 (切点 `cloud-agent.registry.cache`, 入参 `{uid, cached?: {rev, at}, now}`, 结果 `hit | revalidate | fetch`, `core:` 是协议 `caRegistryDecide`): 没缓存去取; 距上次拿到或验过不到 `ttl` 命中, 零请求; 过期带 `If-None-Match` 验一次 (多半 304)。存在 Web `localStorage["ca.registry.<uid>"]`, 安卓本机偏好 `cloud-agent` 同名键。自己增删改与开关提醒先作废再取; 用户点刷新带 rev 验; CF 连不上或 5xx 时一直用旧缓存。CLI 不读它: CLI 拿的是 Agent 的 key (云 Agent 接口一律只给账号本人), `hxaioa direct` 的网关地址来自 `direct login`。

## 接入

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways` | 旧接口, 新客户端改读上面的登记清单; `{gateways: Gateway[]}`; 不带参数时不探健康, 但会给还没注册回调 (或 #1055 前注册, 没问过运行事件) 的接入补注册一次后台提醒 (`ensureNotify`, 失败的隔一段再试); `?health=1` 时每条并行探一次 `/health`, 连上的带 `health`, 连不上的带 `error` |
| `POST /api/v1/cloud-agent/gateways` | `{name, base, token}` 新接入; 先验证 `/health` 与 `/workspace` (令牌有效); 最多 20 条; 回新接入并带 `notify` (随即补注册后台提醒) |
| `PATCH /api/v1/cloud-agent/gateways/{id}` | `{name}` 改名; 顺带补注册还没订上的回调 (同 `ensureNotify`) |
| `DELETE /api/v1/cloud-agent/gateways/{id}` | 删接入 |
| `GET /api/v1/cloud-agent/gateways/{id}/health` | `{ok, version?}` |

## 工作区与分组

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/workspace` | `{groups, agents, accounts, updatedAt?}`; 已去掉远端的平台字段 |
| `PATCH /api/v1/cloud-agent/gateways/{id}/workspace` | `{groups?, agents?}` 一次替换分组 / 改 Agent, 返回改后的工作区 |
| `GET /api/v1/cloud-agent/gateways/{id}/groups` | `{groups}` |
| `POST /api/v1/cloud-agent/gateways/{id}/groups` | `{name}` 新建分组 → `{id, name}`; 重名 409 |
| `PATCH /api/v1/cloud-agent/gateways/{id}/groups/{groupId}` | `{name?, collapsed?}` 改名与 / 或折叠 (至少一项); 与别的分组重名 409; 折叠走同一次 metadata 提交, 跨设备同步; 合成的 "未分组" (`ungrouped`) 只改折叠时直接 `{ok: true}`, 不写回云端 |
| `DELETE /api/v1/cloud-agent/gateways/{id}/groups/{groupId}` | 删除空分组; 有 Agent 或只剩一个分组时 409 |
| `GET /api/v1/cloud-agent/gateways/{id}/agents` | `{agents}` |
| `GET /api/v1/cloud-agent/gateways/{id}/agents/{agentId}` | 单个 Agent, 不存在 404 |
| `PATCH /api/v1/cloud-agent/gateways/{id}/agents/{agentId}` | `{name?, groupId?, pinned?}` 改名 / 移动分组 / 置顶, 返回改后的 Agent |

## 账号

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/accounts` | `CloudAccountList {groups, accounts}`: 云端 `/accounts` 并上工作区 |
| `PATCH /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}` | `{name?, groupId?, pinned?}` 改账号名 / 分组 / 置顶, 写回云端 metadata (带基线 rev, 落后重读重放一次, #975), 返回改后的 `CloudAccount` |
| `GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/quota` | 这个账号的额度 `CloudAccountQuota`; 顺带判额度预警与同组切换 (#894) |
| `GET /api/v1/cloud-agent/gateways/{id}/account-quotas?ids=<账号 id,...>` | 一次问多个账号的额度 → `CloudAccountQuotas {quotas}` (网页上手页用), 读到的读数记进额度读数簿; Worker 带 `X-Aioa-Gw-Next` 时回包头交下一次的出网清单 (#23241) |
| `POST /api/v1/cloud-agent/gateways/{id}/account-quotas` | 内部: 只认 Worker 带 `X-Aioa-Gw-Fill` 交回的代取结果, 在这些结果的作用域里照 GET 原路答; 不带这个头 404 |
| `GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/proxy` | `{proxy: {mode, host?, port?}}` 当前出口 |
| `POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/proxy/rotate` | 随机换一个可用 IP → `{proxy, probed, removed}` |
| `POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects` | `{title?}` 新开会话 → `{id, kind, title}`; 上游 403 时同样自动换 IP 重试 |
| `DELETE /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}` | 删会话 → `{deleted: true}` |
| `POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/watch` | `{projectId?}` 转云端 `/watch` → `{watching, projectId?}` |
| `GET /api/v1/cloud-agent/gateways/{id}/runs` | `{runs}` 发出去的消息与完成情况 (由云端回调更新, 并上同窗口的桥接转发 `ctx_bridge` 行, #1360), 页面拿它显示 "进行中" |
| `POST /api/v1/cloud-agent/gateways/{id}/runs` | `{runs: [{messageId, accountId?, projectId?, agentId?, text, at?}]}` (1 到 `CLOUD_AGENT_RUNS_REGISTER_MAX` 条) 交登记还在跑的直连发送 (#1737 P3, 页面隐藏 / 应用退后台时), 已登记的跳过; 开着后台提醒的照发送时一样接进行中卡片, 回调照旧落定提醒; 回 `{ok, registered}` |

Agent 是 `{id, name, groupId, accountId, sessionId?, sessionTitle?, status?, pinned?, lastActivityAt?}`。改动先取一次工作区快照, 在本地叠上改动并校验 (分组存在, 不新造成空引用, 被改的 Agent 有可匹配的账号, 否则 404 / 409), 再整份提交给远端的 metadata 接口一次; 原有的 `collapsed` 与 `pinned` 原样带上, 不回读。`pinned` 必须是布尔值, 批量与单个改动用同一套长度上限。

## 对话

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/agents/{agentId}/messages?limit=&accountId=&projectId=` | `{messages: CloudMessage[]}`; 默认 50, 最大 200 |
| `POST /api/v1/cloud-agent/gateways/{id}/agents/{agentId}/messages` | `{text, projectId?}` 发送, 远端受理即返回 `{accepted: true, agentId, messageId?, accountId?, projectId?}` |
| `GET /api/v1/cloud-agent/gateways/{id}/agents/{agentId}/reply?messageId=&accountId=&projectId=` | `{messageId, pending, reply?}` 取这条消息的回复 |
| `GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects` | `{projects}` |
| `GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/messages?limit=` | `{messages}` |
| `POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/messages` | `{text}` 发送到指定会话 → `{accepted: true, projectId, messageId?}`; 不检查忙, 运行中也能发 (插话) |
| `POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/stop` | 停止这个会话正在跑的回复 (`PATH_CLOUD_AGENT_STOP`), 转到云端同路径; 成功 `{ok: true}` 并把这个会话还在跑的发送标成 `interrupted` ("已停止"); 云端还没有这个接口 (404) 时 `{ok: false, unsupported: true}`, 客户端只停本地等待 |

这两个发送接口只收正文。群里 @ 桥接的云 Agent 时 (#672), 服务端经切点 `agent.session.send` 另外把这条消息与它引用的那条带的图片以 `media: [{name, mimeType, data(base64)}]` 发给上游 (只收 `image/*`, 单张 ≤10 MB, ≤9 张; 超限或读不到的在正文留 `[图片] 名字`, #691), 上游要求见 [cloud-agent-webhook.md](../features/cloud-agent-webhook.md) 第 10 节。

发送与新开对话 (上面两个发送接口, 新建项目对话, 以及桥接 @, 接入送达, 插件发消息) 被上游回 403 (多半账号出口 IP 被拦) 时, 服务端经切点 `cloud-agent.forbidden.retry` 自动换这个账号的 IP 再发同一请求, 最多 `CLOUD_AGENT_ROTATE_MAX` (3) 次 (#861; 发给 Agent 时先从工作区找它的账号); 换完先等新出口稳定 (3 秒起翻倍封顶 30 秒), 换完 30 秒内连不上 / 超时 / 5xx 同一 IP 退避重试不再换, 总预算 2 分钟 (#1053, 见 [cloud-agent-webhook.md](../features/cloud-agent-webhook.md) 第 15 节); 换满或换 IP 自己失败才回 403, 原话后面带 "(已自动换 IP N 次)" 或 "(自动换 IP 失败: 原因)" (协议 `cloudAgentRotatedNote`, 判断用 `cloudAgentAutoRotated`); 换 IP 接口本身与非 403 不重试。手动 "随机换一个可用 IP" 仍保留作兜底。

`accountId` 与 `projectId` 要么一起给 (直接取那个会话), 要么都不给 (取 Agent 当前的消息); 两种都只打一次远端, 不会先拉整个工作区。

一问一答按下面两步走。

1. `POST .../messages` 发送, 记下返回的 `messageId`, `accountId`, `projectId`。
2. 每隔约 3 秒 (`CLOUD_AGENT_POLL_MS`) 调一次 `GET .../reply?messageId=...&accountId=...&projectId=...`, 直到 `pending` 为 `false`, 调用方自己定总超时。

回复按 `messageId` 精确匹配: 这个 id 本身是 Agent 的回复就用它; 是发出的消息就取按时间紧跟其后的那条 Agent 消息, 中间隔着别的用户消息就不算。所以同一个 Agent 上一条还没回完的回复不会被当成这次的结果。找不到, 或回复里还有进行中的工具调用 / 状态块时 `pending` 为 `true` (后一种会带上目前的 `reply`)。

`CloudMessage` 的样子如下。

```json
{
  "id": "m1",
  "role": "assistant",
  "text": "已完成",
  "blocks": [
    { "type": "markdown", "text": "已完成" },
    { "type": "tool", "name": "search", "status": "done", "summary": "..." },
    { "type": "status", "state": "working" },
    { "type": "error", "text": "..." }
  ],
  "createdAt": 1764000000000,
  "html": "<div ...>...</div>"
}
```

`html` 只在有工具调用, 状态或错误时出现, 是已经转义的内联样式卡片; 只有文本时客户端按 markdown 渲染 `text`。工具摘要只留前 200 字。

附件 `media?: CloudMedia[]`, `CloudMedia = {kind: "image" | "file", name?, url?, mime?, size?}` (协议 `parseCloudMedia`, 最多 20 个): 服务端从上游消息的 `media` (`{kind, path, name, mimeType}`) 或 `artifacts` (`{name, path, downloadUrl, signedUrl, mimeType, sizeBytes}`) 取, 取不到就不带。`kind` 按 `cloudMediaIsImage`: 上游 kind 为 image, 类型 `image/*`, 或名字 / 引用带图片扩展名任一成立就是图片 (BotArk 对没名字没类型的 Hark 附件给 `kind: "file", name: "artifact"`, 扩展名在 `/api/files/<会话>/artifact?key=` 的 key 里); 名字是占位 `artifact` 或没给时用引用里的文件名 (`cloudMediaName`)。类型不明的 Hub 附件点开时按响应类型决定: 图片进查看器, 其余存到本机 / 交给系统。`url` 两种 (`cloudMediaLink`): 别处的绝对 `http(s)` 地址 (含对象存储签名地址) 原样直链; Hark 内部引用 (`harkatt://` / `harkfile://`), 相对路径与这台云端 (`base` 下) 的地址改写成以 `/` 开头的 Hub 代理地址 `/api/v1/cloud-agent/gateways/{id}/media?accountId=&ref=<原引用>` (`isCloudMediaHubUrl`), 客户端要带 AIOA 自己的登录凭据去取 (Web 取成 blob, 安卓 Bearer 头)。不知道账号或别的协议时不给 url; 没有 url 或代理回 404 时客户端显示 "云端暂未提供下载"。事件流里的 `media` 由客户端按同样规则改写 (`parseCloudAgentStreamEvent(data, {gateway, base})`)。只有附件的消息 `blocks` 为空 (不再塞空文本块), `text` 是摘要 `[图片] a.png [文件] b.pdf` (通知用); 没有正文也没有附件的消息客户端不画气泡。

运行中插话: 客户端输入框有字时是发送键, 空时才是停止键; 以最新发出那条的 `messageId` 为准等回复, 更早的标为被取代。云端回调某条落定时, 同一会话更早还在跑的发送一起落定 (Hark 可能把插话并进同一条回复), 不挂到超时。

## 直连事件流 (页面开着)

实时不经 Hub: 客户端页面开着时直接连远端 VPS 的事件流 `<base>/api/v1/events` (SSE, `Authorization: Bearer <令牌>`)。客户端记下最后一个 `id:` 行, 重连时带 `Last-Event-ID` 续传。连续失败 3 次 (远端没开跨域, 令牌失效, 网络) 显示为不可用并退回按 3 秒经插件取 `reply`, 但不永久放弃: 之后每 60 秒慢重试一次, 页面重新可见时立即重连。离开页面即断开, 后台不挂连接。

上游事件由协议 `parseCloudAgentStreamEvent` 归一成下面几种 (两端同一形状; `agentId` 是上游 `botId`, 新版上游事件可能只有 `accountId`, 这时为 `""`; `projectId` 取上游 `projectId` / `conversationId` / `sessionId`):

| 归一后 | 来源 | 字段 |
| --- | --- | --- |
| `delta` | `message_delta` | `{agentId, messageId, text, accountId?, projectId?, tools?, media?, done?}`; `text` 是到目前为止的全文; `done` 为这条回复的最后一帧 (BotArk 转发 Hark 逐字时给), 客户端据此重取并把临时气泡换成正式消息 (别处发起的回复没有 `message` 事件) |
| `message` | `message` | `{agentId, messageId, accountId?, projectId?, role?, text?, tools?, media?, createdAt?}`; 上游 `role: "bot"` 当 `assistant` |
| `typing` | `typing` | `{agentId, active, accountId?, projectId?}` |
| `activity` | `snapshot` | `{agentId: "", items: [{agentId, accountId?, busy, text?, sessionId?, sessionTitle?}]}` (侧栏) |
| `busy` | `activity` `{accountId, conversationId/sessionId, busy, text}`, `status` `{accountId, status, detail?}` | `{accountId, projectId?, busy, text?}`; `status === "busy"` 为忙, 闲时不带 text |

`tools` 是 `{id, name, status: "running" | "done" | "error", summary?}`, `media` 同上面的 `CloudMedia`。客户端: 属于当前账号且 `projectId` 等于当前会话 (没给 `projectId` 时按账号) 的逐字都拼进临时气泡, 不要求是本端发出的; `typing` / `busy` 直接驱动忙闲与 "正在…" 那一行; `message` 带正文时先并进列表, 1.5 秒内最多重取一次消息。

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/direct` | `{base, events, token}`; 只给接入所属账号本人, 客户端只放内存 |
| `GET /api/v1/cloud-agent/gateways/{id}/media?accountId=&ref=` | 附件代理, 只给接入所属账号本人: 带接入令牌转 `<base>/api/v1/accounts/{accountId}/artifacts?ref=` (云端接口需求见 [features/cloud-agent-webhook.md](../features/cloud-agent-webhook.md) 第 8 节), 流式回传; `ref` 只收 Hark 内部引用, 相对路径或同 base 的地址 (否则 400), 只回传图片 / 音视频 / pdf / 纯文本 / 压缩包 / Office (否则 415, 不回传 html / svg), 不超过 20 MB (否则 413), 跳转只跟 https 且到别处不带令牌; 云端 404 原样 404 |

Web 直连要远端对 AIOA 的域名放行跨域 (`Access-Control-Allow-Origin` 与 `Authorization` 头); 没放行时 Web 退回轮询, 安卓不受影响。

## 主人读直连 (#1737 v2 P2)

主人自己的页面读网关不再经 CF: 管理密钥经 `GET .../gateways/{id}/direct` 取一次后缓存在本机 (Web: IndexedDB, 用浏览器生成的不可导出 AES-GCM 密钥包一层, `client/web/src/core/ca-key.ts`; 安卓: Android Keystore 加密写 App 私有目录, `ui/cloudagent/CaKeys.kt`), 网关回 401 才丢掉重取, 删接入与退出登录时清掉; 事件流用同一把。读都按 BotArk REST v1 原路径直调 `<base>/api/v1/...` (Bearer), 回的形状与上面 CF 代理的对应接口一致, 归一函数在协议 (`cloud-agent-msg.ts` 消息, `cloud-agent-meta.ts` 账号与分组改法, `cloud-agent-direct.ts` 操作表 `cloudDirectOps`), 服务端代理也用同一套:

| 页面要的 | 直连的网关路径 |
| --- | --- |
| 工作区 / 健康 | `GET /workspace`, `GET /health` |
| 账号列表 | `GET /accounts` + `GET /workspace` (协议 `normalizeAccounts`) |
| 单账号额度, 一批账号额度 (原 `account-quotas`), 右栏 / 成员页额度 | `GET /accounts/{id}/quota`, 一批时客户端同时最多 `CLOUD_QUOTA_BATCH_CONCURRENCY` 个 |
| 整体额度 | `GET /quota` |
| 会话列表, 会话消息 (翻页), Agent 消息, 回复 | `GET /accounts/{id}/projects`, `GET /accounts/{id}/projects/{pid}/messages?limit=&before=`, `GET /bots/{id}/messages?limit=`; 回复在本机按协议 `replyTurn` 对 |
| 出口 | `GET /accounts/{id}/proxy` |

路由经切点 `cloud-agent.direct.route` (入参 `{gateway, role, method, path}`, 结果 `{base, auth}` 或 `null`; core: 主人用管理密钥, `null` 才走旧 CF 代理)。只有直连连不上 (网关没放行本站跨域, 网络) 时这条接入记住 1 小时走旧代理, 之后再试; 网关自己的 4xx 照代理同样的状态与说法报给页面, 不回落。旧代理路由保留到 P7。

直连读不再经过服务端, 所以页面读到的额度不再记进服务端额度读数簿, 也不再顺带判额度预警与同组切换 (#894); 读数簿与预警由派活读数 (`ctx.dispatch.agents`) 与 hxoad 交回的整份额度 (`applyRelayWhole`, #1766) 照常喂。打开会话不再顺带对账 "回调没到的运行" (原 `reconcile`), 进行中仍以回调为准。

## 主人写直连 (#1737 v2 P3)

写操作同样经切点 `cloud-agent.direct.route` 直调网关, 连不上才走上面的 CF 代理:

| 页面要的 | 直连的网关路径 |
| --- | --- |
| 发送 / 运行中插话 | `POST /accounts/{id}/projects/{pid}/messages` (或 `POST /bots/{id}/messages`); 上游 403 换出口重试最多 `CLOUD_AGENT_ROTATE_MAX` 次 (协议 `withDirectRotate`) |
| 停止 | `POST /accounts/{id}/projects/{pid}/stop` (404 记不支持, 只停本地) |
| 新开 / 删除会话 | `POST /accounts/{id}/projects` (403 换出口重试), `DELETE /accounts/{id}/projects/{pid}` |
| 账号改名 / 移分组 / 置顶, Agent 改名, 分组增删改 / 折叠 / 移动 | `GET /workspace` + `POST /workspace/metadata` (带 `baseRev`, `stale_rev` 重放一次; 协议 `patchAccountVia` / `mutateWorkspace`); "未分组" 折叠只存本机 |
| 盯会话动态 | `POST /accounts/{id}/watch` |
| 换出口 | `POST /accounts/{id}/proxy/rotate` |
| 消息附件 | `GET /accounts/{id}/artifacts?ref=` (Bearer 管理密钥; Web 取成 blob, 只收代理同样的类型, 不放 html / svg; 安卓先直取, 不成再走 Hub 代理) |

安卓这一版的账号与分组元数据写 (改名, 移分组, 置顶, 分组增删改) 仍走 CF 代理, 其余同 Web。

"进行中" 改由客户端推导 (规则在协议 `cloud-agent-runs.ts`, Web `core/ca-runs.ts`, 安卓 `CaRuns.kt`): 直连发出的本机记一条; 事件流里 Agent 的整条消息或逐字最后一帧落定那个账号 / 会话的发送, 停止记被中断, 发出 30 分钟没落定记超时。服务端 `GET .../runs` 只在打开, 手动刷新, 事件流断开 (之后 30 秒一次), 或落定的账号还有服务端在跑的行 (桥接转发) 时取, 与本机的合并; 事件流连着时不再轮询。页面隐藏 / 应用退后台时把还在跑的用一次 `POST .../runs` 交服务端登记, 后台提醒照旧由网关回调 (`run.started`, `message.completed`) 发; 页面开着时每条消息客户端不再打 CF。


## 后台提醒 (Webhook)

离开页面后的提醒是每条接入的开关 (两端输入框旁 "后台提醒", 状态存服务端)。现状 (#187 常开): 列表与新接入时服务端给没开的接入自动打开 (`ensureNotify`), 手动关掉后过 10 分钟 (`HOOK_RETRY_MS`) 下一次列表会再打开。打开时服务端向远端 `POST <base>/api/v1/webhooks` 注册 `{url: "https://<AIOA 服务地址>/api/v1/cloud-agent/hook/{接入 id}", events: ["message.completed", "run.started", "run.failed"]}` (旧网关回 400 `invalid_events` 时退回只订 `message.completed`, 已有回调补订 `PATCH {events}`, #1055), 保存返回的 webhook id 与 secret (secret 用 `TOKEN_SECRET` / `AUTH_TOKEN` 派生的密钥 AES-GCM 加密落库); 关闭时 `DELETE <base>/api/v1/webhooks/{id}`。远端已有的同 url 回调优先复用, 本地没有 secret 时用 `PATCH rotateSecret: true` 取新的。 <!-- check-docs: ignore -->

| 方法 路径 | 说明 |
| --- | --- |
| `POST /api/v1/cloud-agent/gateways/{id}/notify` | `{enabled: boolean}` 开 / 关后台提醒, 返回 `{enabled, id?, lastDeliveryAt?, lastStatus?, runEvents?}` (`runEvents`: 订上了运行事件 true, 网关不支持 false, 没问过不给) |
| `POST /api/v1/cloud-agent/hook/{id}` | 公开回调, 不需要 bearer; 校验 `X-Webhook-Id`, `X-Webhook-Timestamp` (与当前时间差不超过 300 秒) 与 `X-Webhook-Signature`, 按 `X-Webhook-Delivery` 去重 |

回调签名是 `HMAC-SHA256(secret, timestamp + "." + 原始请求体)` 的 `sha256=<hex>`, 轮换 24 小时内允许逗号分隔多个值。运行事件 `run.started` / `run.failed` 的处理见 [features/cloud-agent-webhook.md](../features/cloud-agent-webhook.md) 第 16 节 (#1055); `type=message.completed`: 用 `replyTo` 对上发送时登记的 `messageId`, 再用 `messages(id, botId, {accountId, projectId})` 取回复; 取不到退回 `preview`。结果 (包括 `status=error` / `interrupted`) 往接入所属账号的通知群 (主人是 `plugin-hengxin666.cloud-agent`, 子号见上) 发一条带推送的消息, 群不存在时自动建。

发送接口每次发送都把 `messageId` 记进 `cloud_agent_sent` (不论 notify 开没开); `?watch=1` 是旧客户端的兼容写法, 没开提醒时先自动打开再登记, 不再创建插件闹钟。旧 `GET /api/v1/cloud-agent/watches` 仍保留, 返回空数组; `DELETE .../watches/{watchId}` 也兼容返回。云端回调按 `X-Webhook-Delivery` 在内存去重 (#1360, 不再落 `cloud_agent_delivery`), 处理成功后重复投递直接 200; DO 回收后再来的由处理幂等兜住 (首次落定才响, 状态不回退, 归档按回复 id 记一次)。桥接转发 (`agent.session.send` 带 `bridge`) 不记 `cloud_agent_sent`, 状态看 `ctx_bridge`。

### 提醒直达 (跳转目标 open)

回调与旧盯回复发到通知群的消息带跳转目标 (通用组件, 协议 `protocol/src/v1/nav.ts`, 宿主接口见 [plugin-ui.md](plugin-ui.md) 的 "跳转目标 open"): `data.open = {to: "plugin", plugin: "hengxin666.cloud-agent", path: [接入 id, accountId, projectId]}` (缺的段不带), 同时 `data.url = navHref(open)` = `/#/plugins/hengxin666.cloud-agent/<接入>/<账号>/<会话>` (各段 `encodeURIComponent`) 给不认 `open` 的旧客户端。Web Push 的 payload 带 `open` 与 `url`, 小米推送的 `payload` 是 JSON `{text, open, url}`。客户端打开插件空间后把 `path` 交给云 Agent 界面, 选中接入, 账号与会话。

## 额度

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/quota` | `{accounts: QuotaAccount[], totals: QuotaMeter[]}` |

额度不依赖固定平台字段: 服务端递归扫描远端返回里的几组固定字段对 (`dailyUsed / dailyLimit`, `poolUsed / poolLimit`, `usedTokens / limitTokens`, `used / limit`, `used / total`, `spent / budget`) 与 `*Percent` / `*Ratio` 数值 (0 到 1 的 ratio 换成百分比), 归一出 `{id, label, used, limit, unit, percent, resetAt?}`。`resetAt` (毫秒) 先认同层与字段对同前缀的 `<前缀>ResetsAt` / `<前缀>ResetAt` (`dailyUsed` 配 `dailyResetsAt`, `poolUsed` 配 `poolResetsAt`, BotArk 转发的 Hark billing summary), 没有再认同层通用的 `resetAt` / `periodEnd` / `renewAt` / `expiresAt`; 秒与毫秒的数字, 能被 `Date.parse` 的字符串都认 (#688)。群右栏 (Web) 与成员页 (安卓) 的云 Agent 行按它每项一段 "今日 剩 72% · 00:00 刷新" (协议 `cloudQuotaLines`, 切点 `ui.chat.rail.agent.quota`), 只查我接入且接了网关账号的。 刷新时机 (#861 #1495 #23241, 协议 `CLOUD_QUOTA_*`, 两端同表): 服务端 Hub 内存里同一账号读数复用 60 秒 (`CLOUD_QUOTA_SERVE_MS`), 多个界面与派活候选共用一次网关请求; 客户端有界面在看的账号 (插件里选中的, 右栏 / 成员页我接入的) 每 20 分钟 (`CLOUD_QUOTA_WATCH_MS`), 其余 30 分钟 (`CLOUD_QUOTA_STALE_MS`) 补, 页面在后台不取; 回合落定 (回调写回, 事件流落定, 群里桥接 Agent 停止工作) 后该账号失效, 至少等 3 秒且离上次读数满 20 分钟再重取 (`cloudQuotaSettleDelay`), 回合开始不算, 同一账号期间多次失效只取一次; 并发上限 2 与同账号去重不变。单个账号失败只影响该账号的 `error`, 失败行即使没有 `accountId` 也保留。`totals` 按 id 相加, 百分比不相加而取最高的一个。

## 界面 (#187)

两端都是手写整页, 组件类型 `cloud_agent` (`protocol` 的 `ITEM_TYPES`), 不走通用渲染: 空间里有这个组件就整页显示, 按组件类型认, 不认插件 id。

- 入口: 私有源清单用 `contributes.widgets` 声明一个带 `panel` 的组件, 有账号启用后服务端落成插件空间 `widgets:hengxin666.cloud-agent` (`tab: "none"`), 只列给启用了的账号 (#200, 子号也是), 只进插件空间不进总览:

```json
{ "contributes": { "widgets": [{ "id": "hengxin666.cloud-agent.main", "title": "云 Agent", "panel": { "id": "main", "title": "云 Agent", "icon": "bot", "size": "full", "refresh": { "mode": "push" }, "items": [{ "id": "ca", "type": "cloud_agent" }] } }] } }
```

  清单的 `engines` 与 `builtWith` 按能力表 `client-caps.ts` 里 `cloud_agent` 登记的构建号写。
- 页面: 接入切换, 额度条 (每个账号, used / limit / percent 与重置时间), 后台提醒状态, 分组 -> Agent (状态, 当前会话, 置顶); 点 Agent 进对话: 当前会话或账号下的项目会话, 消息按块渲染 (markdown, 工具卡, 状态, 错误), 发消息。
- 实时: 页面开着时客户端直连远端事件流 (见上), 顶栏显示 "实时 / 连接中 / 回调"; "后台提醒" 开关决定离开页面后要不要推到插件群。
- 停止: 点停止立即结束本地等待并去掉 "工作中" 气泡, 再调停止接口, 随后立即重取消息与会话列表; 云端不支持时提示 "已停止等待, Agent 可能仍在后台跑完这一轮"。
- 名字: 侧栏, 对话头, 最近的回复都是名字为主, 邮箱为副; 改名先在本地列表生效。分组折叠记在本机 `localStorage["ca.shut.<接入 id>"]`, 并防抖 1.5 秒写回云端 (`PATCH .../groups/{groupId}` `{collapsed}`)。
- 接入管理: 新增 (先验证), 改名, 删除, 健康检查; 令牌只提交不回显。
- 与 hxoa 联动 (#749 切片 2): hxoa 插件启用且有在线的接入时, 输入框旁有 "工作区": 给这个账号接入的 Agent 勾选授权哪些逻辑工作区 (同一仓库在几台机器上合成一项, 显示各台在线与现在连哪台; 经映射已能用的锁住), 取消即收回; 引导 (让它跑 `hxaioa workspaces`) 可复制或放进输入框, 主人看过再发。账号还没接入过群时提示先接入。机器顺序在 hxoa 插件页调。接口见 `docs/api/hxoa.md`。
- 代码: Web `client/web/src/ui/cloudagent/` 与 `client/web/src/core/cloud-agent.ts`, 安卓 `client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/`。

## 错误

参数错误 (接入 id, 路径里的远端 id, 查询参数, 编码不合法, 请求体) 一律 400, 不打远端。远端 400 / 401 / 403 / 404 / 409 / 429 原样透传, 错误带 `cloud_agent` code; 其余为 502。停用时带 `?purge=1` 清空全部接入。

## 用量

没有定时任务, 不加常驻; 实时走客户端直连, 不占 Hub。后台提醒只在开关切换时各打一次云端注册 / 注销, 回复完成由远端回调, 每次回调一次出网取消息与一次群推送。每次调用对应一次 Worker / DO 请求与一到两次出网。退回轮询时每 3 秒一次, 一轮对话约 10 到 20 次请求。写库只在增删改接入, 发送登记与回调去重时发生。

页面开着 (在前台) 时两端的兜底定时 (#390), 每次都是一次 Worker 请求 + 一次 DO 请求, 打上游的还占等待期间的 DO 时长:

| 什么 | 间隔 | 打上游 |
|---|---|---|
| 进行中 `runs` | 30 秒, 另在发送, 落定与 `message` 事件后重取 (3 秒内合成一次) | 否 |
| 会话列表 `projects` | 60 秒 | 是 |
| 当前会话消息 | 事件流通着 120 秒, 断着 30 秒; 事件, 落定, 发送触发的重取合流, 1.5 秒内最多一次 | 是 |
| 选中账号额度 | 20 分钟 | 是 |
| 其它账号额度 | 30 分钟内不重取 | 是 |

页面开着且事件流通着时约 280 次/小时 (7 个账号时), 以前约 830 次。退到后台都停 (安卓会话列表以前不停)。
