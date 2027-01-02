# 全局盘面: hxoa 派活上报 (#2622)

hxoad 把 `hxoa cloud` 派出去的每条活推给 HX-AIOA, 盘面 (`#/overview/ledger`) 一条派活一行, 状态随上报前进。全自动: hxoad 在派活状态变化时自己推, leader 和执行的 Agent 都不用发登记; `POST /api/v1/bindings` 的手工登记只给非 hxoa 来源的活。人工登记与验收见 `docs/api/topics.md` 的 bindings 一节。

## 走哪条路, 怎么鉴权

不新开通道, 不颁新令牌: 复用 hxoad 已有的外推 `POST /api/v1/hxoa/{conn}/push` (#612, `protocol/src/v1/plugin-hxoa-push.ts`)。

- `{conn}`: AIOA 里这条 hxoa 接入的 id, 就是登记推送时 AIOA 下发给 hxoad 的那个。
- 鉴权: 请求体用登记推送时给的密钥签 HMAC-SHA256, 头 `X-Hxoa-Signature: sha256=<hex>`, 与心跳 / 令牌事件同一把密钥同一种签法。
- 头 `X-Hxoa-Event`: 单条时是 `dispatch`, 合批时是 `batch` (和心跳, 令牌事件合进同一个批也行, 按 `msgs` 顺序处理)。
- 归属: 这条接入属于谁, 行就记在谁的盘面 (虚拟群 `ledger:<主人 uid>`), 只有他看得到。
- 插件 hxoa 没开, 或接入已删: 和心跳一样回 `pluginOff` (404), hxoad 按现有逻辑停推。

## 消息体

```jsonc
{
  "type": "dispatch",
  "at": 1798885536076,          // 这次状态发生的时刻, unix 毫秒
  "server": "hxoad-xxxx",       // 同心跳的 server
  "id": "bc3a4cff-c5c5-...",    // 幂等键: hxoa cloud 派活那条首发任务消息的 message_id
  "state": "progress",          // 见下表
  "text": "连上我的本地工作区之后再做: ...",  // 任务原文, 第一次上报必带 (<= 2000 字), 之后可省
  "agent": "cloud-V2",          // 执行者显示名 (hxoa 连接身份或 Agent 名), 可省; 多次上报不同名字会累加
  "title": "W6 全局盘面",        // 可省, 短标题 (<= 80 字), 有就当行标题, 没有用 text 前一段
  "session": "acc_xxx/0fa2...", // 可省, 上游会话 (hxoa cloud log 的目标), 只存不显示账号
  "repo": "HengXin666/HX-AIOA", // 可省, 下面 issue / pr 所在仓库
  "issue": 2622,                // 可省, 执行者开的 issue
  "pr": 2630,                   // 可省, state 为 pr / merged 时带
  "step": { "done": 3, "total": 6, "title": "服务端登记与验收接口" },  // 可省, 计划进度
  "note": "10 分钟没动, 卡在 hxoa push 写入被拒"  // 可省, <= 200 字, stalled / reconnected 时说原因
}
```

字段校验不过整体回 400 (中文原因), 不部分生效。

## 幂等与前进

- 行的键: `(conn, id)`。同一个 `id` 重复推送, 内容没变就不写库, 回 `{ ok: true, ignored: "replay" }`; 内容有变只改这一行。
- 行的阶段 (六格) 只前进不后退; `state` 是 hxoa 侧最新状态, 按最新一条覆盖 (以 `at` 为准, 比已记的旧就丢掉)。
- `issue` / `pr` 记下后, 之后 GitHub 的 PR 打开 / 合入 / 部署事件会自动推进这一行 (已有的 #2169 链路), hxoad 不必再报 merged, 报了也幂等。

| state | 含义 | 盘面显示 | 六格至少到 |
| --- | --- | --- | --- |
| `sent` | 首条连接提示已发出 | 已发出 | 派活 |
| `connected` | 令牌首次连上, 任务已发 | 已连上 | 派活 |
| `progress` | 有计划步骤在推进 (带 step) | 进度 3/6 · 步骤名 | 开工 |
| `replied` | 对方回复了本回合 | 已回复 | 开工 |
| `stalled` | 可能卡住 (hxoa 判定, 带 note) | 可能卡住 (红) | 不变 |
| `reconnected` | 换号或重接后继续 | 已重接 | 不变 |
| `pr` | 开了 PR (带 pr) | PR #N | PR |
| `merged` | PR 已合入 (带 pr) | 已合入 | 合入 |

## 主人侧 (同一行)

- 通过 / 打回: `POST /api/v1/bindings/review` `{room, seq, verdict: "pass"|"reject", note?}`。打回的一句话执行者可读: `GET /api/v1/ctx/ledger` 行上的 `review.note`; hxoad 也会在下一次推送的回应里拿到 `{ reviews: [{ id, verdict, note, at }] }` (只回这条接入上报过, 且推送之后新出的打回, 每条只回一次), 由 hxoa 侧转给执行者。带 `dispatch` 的推送一定进 Hub 会带上; 只有心跳 / 令牌事件的推送可能由边缘 Worker 直接答 (#1806), 那样的回应不带。
- 归档: `POST /api/v1/bindings/archive` `{room, seq, archived: true|false}`; PR 已合入且主人通过后自动归档。归档行默认不在列表里, `GET /api/v1/bindings?stage=archived` 看。

## 读

`GET /api/v1/bindings` 每行多出:

```jsonc
"dispatch": { "conn": "...", "id": "...", "state": "progress", "at": 1798885536076, "step": { "done": 3, "total": 6, "title": "..." }, "note": "..." },
"archived": { "at": 1798885536076, "auto": true }
```
