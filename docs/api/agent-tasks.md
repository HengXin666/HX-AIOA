# Agent 与任务 (#4)

从 [v1.md](v1.md) §6 拆出; 实现 `server/src/api-agent.ts`, 类型 `protocol/src/v1/`。

Agent 用带 `agent` scope 的接入 key 接入, 属于 key 的主人, 任务只出现在主人的收件箱。两种接入方式, 语义相同:

- **WebSocket** (推荐, 在线状态即时): `wss://域名/api/v1/stream?token=hxk_...&role=agent`, 帧见 [实时流](stream.md) §3。
- **HTTP**: 下列接口, 用 `Authorization: Bearer hxk_...`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/v1/agent/register` | `{ "agent": { "id": "dsh", "name": "DSH", "icon": "bot", "desc": "..." } }`, 同时作为 HTTP 心跳, 2 分钟内有心跳视为在线 |
| `POST` | `/api/v1/agent/tasks` | 任务操作 `TaskOp`, 返回 `{ "task": TaskSnapshot }` |
| `GET` | `/api/v1/agent/actions?agent=dsh` | 待处理的用户动作 `{ "actions": [UserAction] }` (含已投递未确认的) |
| `POST` | `/api/v1/agent/actions/{aid}/ack` | 确认已处理, 之后不再重发 |

`TaskOp` (Agent → 服务端):

```json
{ "taskId": "deploy-42", "op": "create", "agent": "dsh", "title": "部署 hx-aioa 到生产", "summary": "...", "subject": "vps-1" }
{ "taskId": "deploy-42", "op": "progress", "progress": 0.4, "step": "构建镜像" }
{ "taskId": "deploy-42", "op": "say", "text": "镜像已推送, 准备切流量" }
{ "taskId": "deploy-42", "op": "wait", "prompt": { "question": "切换生产流量?", "options": [ { "id": "go", "label": "切换", "style": "danger" }, { "id": "hold", "label": "先不" } ], "allowText": true, "danger": true, "timeoutSec": 1800 } }
{ "taskId": "deploy-42", "op": "done", "result": "部署完成, 耗时 3 分钟" }
{ "taskId": "deploy-42", "op": "fail", "error": "健康检查失败" }
```

任务状态机: `running` → `waiting` (等待确认) → `running` → `done` | `failed` | `cancelled`。`agent` 省略时用连接时 `agent_hello` 声明的 id, 再没有则用 key 名。agent id 第一次注册时绑定到注册它的 key, 其它 key 不能冒用; 任务也只能由创建它的 key 继续操作。已结束的任务只接受 `say` 与重新 `create`。进度 (`progress`) 实时推帧, 最多每 30 秒落库一次。任务归它的任务事件落进的群 (G11): 第一次入总线时按来源归群 (同普通事件, 通常是该 Agent 自己的群), 之后快照与任务信封都带这个 `channel`, 两端据此在群里挂任务卡。`TaskSnapshot`:

```json
{
  "id": "deploy-42", "agent": "dsh", "title": "部署 hx-aioa 到生产", "subject": "vps-1",
  "state": "waiting", "progress": 0.8, "step": "等待确认",
  "prompt": { "id": "p_1", "question": "切换生产流量?", "options": [ { "id": "go", "label": "切换", "style": "danger" }, { "id": "hold", "label": "先不" } ], "allowText": true, "danger": true, "expires": 1763713800000 },
  "channel": "g_dev", "created": 1763712000000, "updated": 1763712100000
}
```

用户动作 (客户端 → 服务端): `POST /api/v1/tasks/{taskId}/actions` 或流帧 `act`:

```json
{ "aid": "a_随机", "taskId": "deploy-42", "kind": "approve", "option": "go", "confirm": true }
```

- `kind`: `reply` (回复文字), `approve`, `reject`, `cancel`, `ask` (带上下文的追问, 不改变状态)。`approve`/`reject`/`reply` 回答当前 `prompt`, 任务回到 `running`; `cancel` 使任务变成 `cancelled`。
- 幂等: 同一 `aid` 重复提交返回 `{ "aid", "state": "duplicate" }`, 不会重复投递。
- 二次确认: `prompt.danger` 为真或所选选项 `style: "danger"` 时, 必须带 `confirm: true`, 否则返回 409 `need_confirm`。客户端应弹出确认框后重发。
- `reply` 在没有 `prompt` 时作为普通留言投递; 有 `prompt` 时视为回答, 但 `prompt` 有选项且 `allowText` 不为真时返回 400。`approve`/`reject` 在没有 `prompt` 时返回 409 `conflict`。
- 超时: `prompt.expires` 之后提交返回 410 `expired`; 到期时服务端把 `prompt.expired` 置真, 任务回到 `running`, 并给 Agent 投递一条 `{ "kind": "reject", "timeout": true, "user": "system" }`。
- 排队: Agent 离线时动作排队 (24 小时), Agent 连上 (WS) 或拉取 (HTTP) 时投递, 直到 Agent `ack`。返回的 `state`: `delivered` (Agent 在线, 已推送) / `queued`。

投递给 Agent 的 `UserAction`: `{ "aid", "taskId", "kind", "option?", "text?", "ts", "user": "hengxin", "promptId?": "p_1", "timeout?": true }`。

查询 (访问令牌): `GET /api/v1/tasks?state=waiting` → `{ "tasks": [TaskSnapshot] }`; `GET /api/v1/tasks/{id}` → `{ "task": TaskSnapshot, "log": [TaskLogEntry] }`, `log` 为完整对话与执行历史: `{ "ts", "role": "agent|user|system", "kind": "create|say|wait|approve|...", "text?", "data?" }`; `GET /api/v1/agents` → `{ "agents": [AgentStatus] }`。
