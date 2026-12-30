# CF 额度: Durable Objects 何时计费, 何时起不来, 怎么少醒

来源
- [DO 定价](https://developers.cloudflare.com/durable-objects/platform/pricing/) (2026-12-30 版, 含 4 个计费算例与 FAQ, 下称 定价)
- [DO 生命周期](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) (五种状态, 休眠条件, 15 分钟在途窗口, 下称 生命周期)
- [DO 使用 WebSocket](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) (休眠 API, 自动 ping/pong, 合帧, 下称 WS)
- [DO 代码更新](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/) (deferred / immediate, max_delay, 下称 代码更新)
- [BV1ompf69E9K](https://www.bilibili.com/video/BV1ompf69E9K) 《Cloudflare 免费额度 2026 一次讲清》 优哥跨境, 2026-10-13 (按官方页核过, 讲每样什么时候清零, 超了是停还是收钱)
- [浅水虾: D1 免费行读取一天连崩两次](https://billflare.dev/zh/guides/qianshuixia2026-cloudflare-stack-pitfalls) (Billflare 收录的复盘; DO 的 SQLite 行读写计量与 D1 同口径, 见 定价 脚注)

视频只读了页面简介与章节表, 没有转写, 时间点留空; 数字以官方页 2026-12-30 读到的为准, 官方会调。

AIOA 已有的 (不重复): 主 Hub 用休眠 API (`acceptWebSocket`, `serializeAttachment`, `setWebSocketAutoResponse` 在 `server/src/hub.ts`); 时长对账按账单 15 分钟桶对计量活跃秒 (#1406, `server/src/ctx/cf-duration.ts`); 免费档 "一个 DO 全天不休眠 = 10,800 GB-s, 占 83%" 的推算在 `docs/design/research-cf-probe-panels.md`; cf-gate 额度表在 `tools/cf-gate-rules.json`。本批只补这些没写到的那层。

## 一句话

时长只在 "醒着且不能休眠" 时算; 让对象不能休眠的是在途的 I/O 和计时器, 不是连接本身; 免费档行写超额不是变慢, 是整个对象起不来。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| O10 | 休眠要五条同时成立: 没有挂着的 `setTimeout` / `setInterval`, 没有未完成的 I/O 或 `waitUntil`, 没有开着的出站连接, 不用标准 WebSocket API, 没有正在处理的请求; 满足后空闲 10 秒休眠, 不满足的空闲对象 70-140 秒后才逐出, 期间一直计时长。每个在途操作最多把对象钉 15 分钟, 窗口不合并, 后发的会续上。AIOA: 时长对账里的 "空转秒" 按这五类分因 (哪类在途操作挂着), 每小时前 3 入口旁标出; 优先查 Hub 里的出站 fetch / RPC (等网关, 等 VPS), 改成不在 DO 里等或带短超时 abort。适用边界: 短于 10 秒的计时器 (如 `pipeline.ts` 1.5 秒兜底, `timers.ts` 0 毫秒 kick) 只把休眠往后推几秒, 不是大头, 不必先改。 | 生命周期 "Durable Object Lifecycle state transitions", "Pending operations prevent eviction" | 待落 → #1868 |
| O11 | 免费档 SQLite 行读或行写超当日额度后, 这个账号的 SQLite DO 不能启动, 连不碰存储的请求也失败, 00:00 UTC (北京 08:00) 才恢复。会被计成行写的不只 INSERT / UPDATE: 每次 `setAlarm()` 记一行写, 删除记写, KV 风格的 `get` / `put` / `delete` / `list` 也按行计。AIOA: 行写预算除了 10% 目标线, 再设一道硬墙前的熔断线 (如日额度 80%), 到线先停非关键写 (探针, 统计, 在读标记), 保住群消息与派活; 闹钟先 `getAlarm` 判空再设, 不在每次事件里重设。 | 定价 "Workers Free plan" 说明, SQLite 脚注 2-4 | 待落 → #1868, #1405 |
| O12 | WebSocket 计费口径: 建连算 1 次请求; 入站消息按 20 条折 1 次请求, 出站消息不计, 协议层 ping 不计; `setWebSocketAutoResponse()` 处理的应用层回声不计时长。合帧: 每条消息都有运行时切换开销, 把 10-100 条逻辑消息合成一帧, 按 50-100 毫秒或 50-100 条先到为准。AIOA: 客户端上行的心跳 / 在读这类高频小消息, 能用自动回声的走自动回声, 不能的在客户端合批再发; 下行推帧不算请求但算处理时长, 继续合帧 (`projects/feed.ts` 已在合)。适用边界: 20:1 只影响请求计费, 不减时长, 时长看每条处理多久。 | 定价 Compute billing 脚注 2-4; WS "Automatic ping/pong handling", "Batch messages to reduce overhead" | 待落 → #1909 (右栏在读改推帧) |
| O13 | 一次 RPC 方法调用就是一次 RPC 会话, 计 1 次 DO 请求; 方法返回 `RpcTarget` 对象后, 在它上面的后续调用属于同一会话, 不另计。AIOA: 现在 Worker 到 Hub 主要走 `stub.fetch` (每次 1 次请求); 若以后改 RPC, 一次入口里要连调 Hub 几个方法的, 让第一个方法返回会话对象或做成一个批量方法, 别一个入口打 N 次。另: 无效请求在 Worker 里先挡掉再转 DO (升级头不对, 鉴权失败), 不让它进 DO 计请求。 | 定价 Compute billing 脚注 1; WS "Validate requests in a Worker" | 待落 → #1909 |
| O14 | 部署时活跃的 DO 默认按 `deferred` 等它休眠再换新代码, `max_delay` 默认 300 秒 (最长 86400); 到点还醒着就重置, 挂在它上面的 WebSocket 全断; 每次部署各起一个计时器, 连着部署会更早触发重置。用休眠 API 接的连接在对象休眠后换代码不断。AIOA: `server/wrangler.toml` 没配 `code_update_strategy`, `deploy.yml` 直接 `wrangler deploy`, 即用默认 deferred 300 秒; 主 Hub 一直有人在用时多半走到 300 秒重置, 全员重连 (每条重连 = 请求 + 冷唤醒 + 补帧)。做法: 连发几个 PR 时合成一次部署; 量一次部署后重连峰的请求与 GB-s, 再决定要不要调长 `max_delay`。 | 代码更新 "deferred" 表与计时器说明; WS "WebSocket disconnection during code updates" | 待落 → #1405 |
| O15 | 免费额度要分 "超了停摆" 和 "超了收钱" 两类看: Workers, D1, KV, DO 超了报错不收钱, 但当天停摆; 各项清零时间不同 (按天的在 00:00 UTC)。AIOA: CF 额度面板与 cf-gate 评审每项标上 "超了会怎样", DO 行写 / 行读一项标红 (停摆面最大, 见 O11), 告警按 "距停摆还剩多少" 写, 不只写百分比。 | BV1ompf69E9K 简介与章节 (0:00 哪一样超了会收钱, 5:00 KV 和 D1); 定价 "Workers Free plan" | 待落 → #1405 |
| D34 | 行读按 "扫过的行" 算, 不按返回的行算: 一个每 10 分钟跑的清理任务, 表里 6,152 行, 关联表索引列序反了用不上, 每次空跑扫 502,500 行, 2 小时 14 分烧光 500 万行日额度; 改成先用条件筛候选 (没东西就收工) + 补局部索引后, 每次降到 11 行。AIOA: 定时任务与对账类查询上线前跑一次 `EXPLAIN QUERY PLAN`, 结果贴进 PR 的 CF 额度评审; "没活就不扫" 写成定时任务的第一句。适用边界: 案例是 D1, DO 的 SQLite 计量同口径 (定价脚注 1), 索引也会放大行写 (每改 1 行要改 k 个索引), 不是越多越好。 | 浅水虾复盘 "第一崩"; 定价 SQLite 脚注 1 | 待落 → #1405, #1868 |

## 用法

- 查时长红线 (#1868) 前读 O10, O11, D34; 查入口次数 (#1909) 前读 O12, O13。
- 做 CF 架构巡检 (#1405) 与 cf-gate 规则前读 O11, O14, O15。
- 改部署方式前读 O14, 先量再调, 不凭推算改默认。
