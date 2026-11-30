# 云 Agent 网关接口

内置插件 `hengxin666.cloud-agent` (L2a, 按 #176 的 `defineServerPlugin` 接入): 代码在本仓库 `server/src/cloud-agent/` (入口 `plugin.ts`), 协议在 `protocol/src/v1/plugin-cloud-agent.ts`, 清单在主人的私有源。#200 起按账号独享: 每个账号 (主人与子号) 自己启用, 自己的接入只有自己看得到, 调用者账号没启用时整组 404 (宿主门控); 只有账号本人能调 (Agent 的 key 返回 403)。接入表带账号列 `u` (#200 前的接入归主人); 回调按接入 id 找到所属账号, 那个账号没启用时 404。

每条接入存远端云 Agent 服务的访问令牌, 在服务端用 `TOKEN_SECRET` (没有时用 `AUTH_TOKEN`) 派生的密钥 AES-GCM 加密落库 (表 `p_hengxin666_cloud_agent_gateway`, 由 `ctx.table("gateway")` 命名), 任何接口都不返回它。服务端带它转发到远端的 `<base>/api/v1/*`, 出网只走宿主给的 `ctx.fetch`; 网关地址由主人配置, 所以代码随部署声明 `net:*`。地址必须是 https, 本机调试可用 `http://localhost` / `http://127.0.0.1`; 可以带路径前缀, 不能带账号, 参数或锚点。后台提醒另有 `cloud_agent_sent` 与 `cloud_agent_delivery` 两张表 (同样由 `ctx.table` 命名)。

插件不在 Hub 里挂长连接, 也不长等: 每个接口最多打一到两次远端 (单次 20 秒超时, 探测 5 秒), 发送只等远端受理, 回复由调用方轮询; 打开后台提醒后由远端在回复落定时回调, 服务端推一条到接入所属账号的通知群 (主人是插件群; 子号是它自己的 "云 Agent" 通知群 `self:<账号>:plugin-hengxin666.cloud-agent`, 只有它是成员, 主人的群列表, 推送与兜底推送里都没有; 子号只走长连提醒, 厂商推送与 Web Push 只到主人的设备), 不再定时去问。

## 接入

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways` | `{gateways: Gateway[]}`; 默认只读本地, 不打远端; `?health=1` 时每条并行探一次 `/health`, 连上的带 `health`, 连不上的带 `error` |
| `POST /api/v1/cloud-agent/gateways` | `{name, base, token}` 新接入; 先验证 `/health` 与 `/workspace` (令牌有效); 最多 20 条 |
| `PATCH /api/v1/cloud-agent/gateways/{id}` | `{name}` 改名 |
| `DELETE /api/v1/cloud-agent/gateways/{id}` | 删接入 |
| `GET /api/v1/cloud-agent/gateways/{id}/health` | `{ok, version?}` |

## 工作区与分组

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/workspace` | `{groups, agents, accounts, updatedAt?}`; 已去掉远端的平台字段 |
| `PATCH /api/v1/cloud-agent/gateways/{id}/workspace` | `{groups?, agents?}` 一次替换分组 / 改 Agent, 返回改后的工作区 |
| `GET /api/v1/cloud-agent/gateways/{id}/groups` | `{groups}` |
| `POST /api/v1/cloud-agent/gateways/{id}/groups` | `{name}` 新建分组 → `{id, name}`; 重名 409 |
| `PATCH /api/v1/cloud-agent/gateways/{id}/groups/{groupId}` | `{name}` 改名; 与别的分组重名 409 |
| `DELETE /api/v1/cloud-agent/gateways/{id}/groups/{groupId}` | 删除空分组; 有 Agent 或只剩一个分组时 409 |
| `GET /api/v1/cloud-agent/gateways/{id}/agents` | `{agents}` |
| `GET /api/v1/cloud-agent/gateways/{id}/agents/{agentId}` | 单个 Agent, 不存在 404 |
| `PATCH /api/v1/cloud-agent/gateways/{id}/agents/{agentId}` | `{name?, groupId?, pinned?}` 改名 / 移动分组 / 置顶, 返回改后的 Agent |

Agent 是 `{id, name, groupId, accountId, sessionId?, sessionTitle?, status?, pinned?, lastActivityAt?}`。改动先取一次工作区快照, 在本地叠上改动并校验 (分组存在, 不新造成空引用, 被改的 Agent 有可匹配的账号, 否则 404 / 409), 再整份提交给远端的 metadata 接口一次; 原有的 `collapsed` 与 `pinned` 原样带上, 不回读。`pinned` 必须是布尔值, 批量与单个改动用同一套长度上限。

## 对话

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/agents/{agentId}/messages?limit=&accountId=&projectId=` | `{messages: CloudMessage[]}`; 默认 50, 最大 200 |
| `POST /api/v1/cloud-agent/gateways/{id}/agents/{agentId}/messages` | `{text, projectId?}` 发送, 远端受理即返回 `{accepted: true, agentId, messageId?, accountId?, projectId?}` |
| `GET /api/v1/cloud-agent/gateways/{id}/agents/{agentId}/reply?messageId=&accountId=&projectId=` | `{messageId, pending, reply?}` 取这条消息的回复 |
| `GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects` | `{projects}` |
| `GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/messages?limit=` | `{messages}` |
| `POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/messages` | `{text}` 发送到指定会话 → `{accepted: true, projectId, messageId?}` |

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

## 直连事件流 (页面开着)

实时不经 Hub: 客户端页面开着时直接连远端 VPS 的事件流 `<base>/api/v1/events` (SSE, `Authorization: Bearer <令牌>`), 只把逐字 (`message_delta`) 与落定 (`message`) 当信号: 逐字拼进临时气泡, 落定后经插件接口重取 (归一过的) 消息。连续失败 3 次 (远端没开跨域, 令牌失效, 网络) 才退回按 3 秒经插件取 `reply`。离开页面即断开, 后台不挂连接。

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/direct` | `{base, events, token}`; 只给接入所属账号本人, 客户端只放内存 |

Web 直连要远端对 AIOA 的域名放行跨域 (`Access-Control-Allow-Origin` 与 `Authorization` 头); 没放行时 Web 退回轮询, 安卓不受影响。

## 后台提醒 (Webhook)

离开页面后的提醒是每条接入的开关 (两端输入框旁 "后台提醒", 状态存服务端), 默认关。打开时服务端向远端 `POST <base>/api/v1/webhooks` 注册 `{url: "https://<AIOA 服务地址>/api/v1/cloud-agent/hook/{接入 id}", events: ["message.completed"]}`, 保存返回的 webhook id 与 secret (secret 用 `TOKEN_SECRET` / `AUTH_TOKEN` 派生的密钥 AES-GCM 加密落库); 关闭时 `DELETE <base>/api/v1/webhooks/{id}`。远端已有的同 url 回调优先复用, 本地没有 secret 时用 `PATCH rotateSecret: true` 取新的。

| 方法 路径 | 说明 |
| --- | --- |
| `POST /api/v1/cloud-agent/gateways/{id}/notify` | `{enabled: boolean}` 开 / 关后台提醒, 返回 `{enabled, id?, lastDeliveryAt?, lastStatus?}` |
| `POST /api/v1/cloud-agent/hook/{id}` | 公开回调, 不需要 bearer; 校验 `X-Webhook-Id`, `X-Webhook-Timestamp` (与当前时间差不超过 300 秒) 与 `X-Webhook-Signature`, 按 `X-Webhook-Delivery` 去重 |

回调签名是 `HMAC-SHA256(secret, timestamp + "." + 原始请求体)` 的 `sha256=<hex>`, 轮换 24 小时内允许逗号分隔多个值。只处理 `type=message.completed`: 用 `replyTo` 对上发送时登记的 `messageId`, 再用 `messages(id, botId, {accountId, projectId})` 取回复; 取不到退回 `preview`。结果 (包括 `status=error` / `interrupted`) 往接入所属账号的通知群 (主人是 `plugin-hengxin666.cloud-agent`, 子号见上) 发一条带推送的消息, 群不存在时自动建。

发送接口在 notify 打开时把 `messageId` 记进 `cloud_agent_sent`; `?watch=1` 是旧客户端的兼容写法, 没开提醒时先自动打开再登记, 不再创建插件闹钟。旧 `GET /api/v1/cloud-agent/watches` 仍保留, 返回空数组; `DELETE .../watches/{watchId}` 也兼容返回。云端回调按 `X-Webhook-Delivery` 落在 `cloud_agent_delivery`, 处理成功后标 `done`, 重复投递直接 200 不重复推送。

## 额度

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/v1/cloud-agent/gateways/{id}/quota` | `{accounts: QuotaAccount[], totals: QuotaMeter[]}` |

额度不依赖固定平台字段: 服务端递归扫描远端返回里的几组固定字段对 (`dailyUsed / dailyLimit`, `poolUsed / poolLimit`, `usedTokens / limitTokens`, `used / limit`, `used / total`, `spent / budget`) 与 `*Percent` / `*Ratio` 数值 (0 到 1 的 ratio 换成百分比), 归一出 `{id, label, used, limit, unit, percent, resetAt?}`。单个账号失败只影响该账号的 `error`, 失败行即使没有 `accountId` 也保留。`totals` 按 id 相加, 百分比不相加而取最高的一个。

## 界面 (#187)

两端都是手写整页, 组件类型 `cloud_agent` (`protocol` 的 `ITEM_TYPES`), 不走通用渲染: 空间里有这个组件就整页显示, 按组件类型认, 不认插件 id。

- 入口: 私有源清单用 `contributes.widgets` 声明一个带 `panel` 的组件, 有账号启用后服务端落成插件空间 `widgets:hengxin666.cloud-agent` (`tab: "none"`), 只列给启用了的账号 (#200, 子号也是), 只进插件空间不进总览:

```json
{ "contributes": { "widgets": [{ "id": "main", "title": "云 Agent", "panel": { "id": "main", "title": "云 Agent", "icon": "bot", "size": "full", "refresh": { "mode": "push" }, "items": [{ "id": "ca", "type": "cloud_agent" }] } }] } }
```

  清单的 `engines` 与 `builtWith` 按能力表 `client-caps.ts` 里 `cloud_agent` 登记的构建号写。
- 页面: 接入切换, 额度条 (每个账号, used / limit / percent 与重置时间), 后台提醒状态, 分组 -> Agent (状态, 当前会话, 置顶); 点 Agent 进对话: 当前会话或账号下的项目会话, 消息按块渲染 (markdown, 工具卡, 状态, 错误), 发消息。
- 实时: 页面开着时客户端直连远端事件流 (见上), 顶栏显示 "实时 / 连接中 / 轮询"; "后台提醒" 开关决定离开页面后要不要推到插件群。
- 接入管理: 新增 (先验证), 改名, 删除, 健康检查; 令牌只提交不回显。
- 与 hxoa 联动: hxoa 插件启用且有在线的接入时, 输入框旁有 "本机工作区", 选工作区后在 hxoa 新建连接令牌, 连接提示放进输入框, 主人看过再发给 Agent。
- 代码: Web `client/web/src/ui/cloudagent/` 与 `client/web/src/core/cloud-agent.ts`, 安卓 `client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/`。

## 错误

参数错误 (接入 id, 路径里的远端 id, 查询参数, 编码不合法, 请求体) 一律 400, 不打远端。远端 400 / 401 / 403 / 404 / 409 / 429 原样透传, 错误带 `cloud_agent` code; 其余为 502。停用时带 `?purge=1` 清空全部接入。

## 用量

没有定时任务, 不加常驻; 实时走客户端直连, 不占 Hub。后台提醒只在开关切换时各打一次云端注册 / 注销, 回复完成由远端回调, 每次回调一次出网取消息与一次群推送。每次调用对应一次 Worker / DO 请求与一到两次出网。退回轮询时每 3 秒一次, 一轮对话约 10 到 20 次请求。写库只在增删改接入, 发送登记与回调去重时发生。
