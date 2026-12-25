# 性能与免费额度

部署跑在 Cloudflare 免费计划上, 所有 HTTP 请求都经 Worker 转发到同一个 Hub DO。插件的每个设计决定都先过这几条。

## 额度

| 资源 | 免费额度 | 计法 |
|---|---|---|
| Worker 请求 | 每天 10 万 | 每个 HTTP 请求 1 次 |
| DO 请求 | 每天 10 万 | 每个 HTTP 请求 1 次; WebSocket 入站消息, cron, RPC 也算 |
| SQLite 行读取 | 每天 500 万 | 按扫描行数算; pdata 每次写只按主键与索引读几行 (一个集合约 7 行), 与行数无关 |
| SQLite 行写入 | 每天 10 万 | pdata 新建一行约 4 行写入, 改一行 2 行, 删除 3 行; 设置每个值一行 |
| CPU | 每个请求约 10ms | 所有账号的插件共享 Hub DO 一个线程 |

额度在 UTC 0 点重置, 是整个部署共享的, 不是每个插件一份。

数据放 pdata 还是自建表, 每种写法花多少读写行, 怎么隔离, 见 `docs/design/plugin-storage.md`。服务端插件的 pdata 写得多时在 `pdata` 钩子里声明 `store: "d1"` (#1438, 待办已声明): 存 D1 `TEMP_MAIL_DB` (每次写约 2 行, 另一份额度), Hub 库一行不写; 读全在 Hub 内存, 接口与语义不变。分不分表本身不改变额度, 高频追加的时序数据自建表, 主键按 (主体, 时间)。

## 硬约束

- 热路径不查库: 门控, pipeline, 事件分发, `plugin-contrib` 都只读内存。`server/test/plugin-sdk-scale.test.ts` 用 60 个插件测 "热路径 0 次 SQL" 与单次开销上限, 改宿主后必须仍然通过。
- 不新增 DO 跳转, 不为插件单独建 DO, 不在 Hub DO 上挂长连接 (只用休眠 WebSocket, 禁止 `ws.accept()`)。
- 插件不加定时拉取, 变化一律推送; 服务端定时只能挂在已有的每 30 分钟与每天一次的 cron 上。
- 只持久化真正的数据; 在线状态, 输入中这类瞬时状态不落库。内容没变不写库也不推送。
- 插件 Agent 默认用长连 (`hxaioa watch`); `agent.interval` 只作退路, 不小于 60 秒 (20 秒一次一天就是 4320 次)。
- `create` 里建表用 `CREATE TABLE IF NOT EXISTS`, 第一次用到才建; 没启用的插件不该有任何开销。
- `ctx.settings(uid)` 按 (账号, 插件) 缓存在内存, 每次唤醒后第一次读查一次库, 改设置时失效 (`server/src/plugins/settings.ts`); `message.beforeSend` 每条消息都跑, 不要在里面查库。

## 预算字段 budget

`{ "cron": "*/30 * * * *", "agentPoll": 0, "requestsPerDay": 200 }`

- `cron`: 5 段 cron, 估每天触发次数 (只看分和时, 上界)。
- `agentPoll`: 0 表示 Agent 用长连, 否则不小于 60 秒。
- `requestsPerDay`: 自报的其它请求 (客户端调接口, webhook 等), 非负整数。
- `viewPoll` (#1189): `{ "everySec": 60, "why": "上游没有推送接口" }`, 界面确要定时重取才写。不写时宿主丢掉界面的 `refresh.everySec` (服务端日志记一行告警); 写了取声明与界面值较慢的。市场插件不小于 60 秒。首选 `refresh: { data: true }` + 服务端推 `pdata_sync` (写入点调 `pushPData`), 按时刻推进的用 `ctx.timers` 在下一个变化时刻推一次。

估算 (`dailyRequests`) = cron 每天次数 + Agent 轮次 x 3 + 界面定时重取 `ceil(3600 / viewPoll.everySec)` (按每天可见一小时) + `requestsPerDay`; Agent 周期取 `agentPoll` 与 `agent.interval` 里较短的正数。全部插件合计超过 5 万 (`PLUGIN_DAILY_BUDGET`, 额度一半) 时放行与市场 CI 都拒绝 (`budget` 冲突)。市场 CI 按市场里全部插件算, 服务端放行按白名单算。

估算是自报的, 没有机制保证与代码一致: 写服务端插件时按真实的 cron, webhook 量与客户端调用量填, 审查时核对。估算不含行写入, 写库多的插件在 PR 里另外说明每天大约写多少行。
