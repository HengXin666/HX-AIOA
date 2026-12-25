# 地铁通勤插件接口

插件 `hengxin666.metro` (服务端插件, L2a), 代码在 `server/src/metro/`, 协议常量与类型在 `protocol/src/v1/plugin-metro.ts`。所有接口按调用者账号门控 (没启用返回 404), 数据按账号存。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/v1/metro/plan?from=&to=&at=` | 算路与时刻, 回 `{ plan, path, times }`; `at` 是毫秒时间戳, 不给用现在 |
| `GET` | `/api/v1/metro/trip` | 进行中的行程, 回 `{ trip }` (没有为 `null`) |
| `POST` | `/api/v1/metro/trip` | 开始行程, 体 `{ "route": "<路线 id>", "dir"?: "ab" \| "ba" }` (`dir` 不给按在哪头判断) 或 `{ "from": "车公庙", "to": "深圳北站" }`; 已有行程就换成新的 |
| `DELETE` | `/api/v1/metro/trip` | 结束行程 |
| `POST` | `/api/v1/metro/trip/auto` | 按当前时刻挑一条常用路线开始, 回 `{ trip, message }`; 给命令与桌面快捷方式用 (#223) |
| `POST` | `/api/v1/metro/trip/stop` | 结束行程, 回 `{ ok, message }`; 命令代理只走 POST |
| `POST` | `/api/v1/metro/position` | 位置上报 `MetroFix`, 回 `{ phase, eta }`; 没有行程时只记下最近位置 (开始常用路线时判断在哪头) |

站名写错时回 400, 报错里给出相近的站名。常用路线的增删改在插件页 (`views`) 里做, 不另开接口。

## 位置上报 MetroFix

字段全部可选: `ts` `lat` `lon` (GCJ-02) `acc` (米) `motion` (`still` `walk` `vehicle` `unknown`) `underground` `pressure` (百帕)。认不出的字段与类型不对的值直接丢掉。

阶段只往前走: `pending` 等出发, `near_origin` 起点附近, `in_station` 进站, `riding` 车上, `near_dest` 快到, `arrived` 到达 (行程随即结束)。判断规则见 `server/src/metro/locate.ts`, 没有上报时按时刻推进 (`trips.ts` 的 `byTime`)。

## 通知

一趟行程只有一条消息: 用 `ctx.notify` 的 `key` (去重键) 原地更新, 并带 `live` (#223): 安卓上是一条常驻的实时通知, 进度条为沿途第几站, 上车前倒数到上车, 上车后倒数到到达, 带 "结束行程" 按钮 (直接调插件页的 `stop`)。阶段变化 (到站附近, 进站, 上车, 快到, 到达) 才响, 其余更新 `silent` 只经长连; 手动结束, 换一趟或插件停用时同 key 发一条 `ongoing: false` 的 "行程已结束" (不响)。文字没变不发, 非阶段变化一分钟最多更新一次; 时刻点 (上车, 每个换乘, 快到, 到达) 用 Hub 闹钟 `metro:tick:<账号>` 推进, 定时出发用 `metro:sched:<账号>|<路线 id>`。

## 到站数据源

`server/src/metro/arrivals.ts` 的 `ArrivalProvider`: `expectedWait` (同步, 给算路) 与 `next` (异步, 给行程)。现在只有 `timetable` (首末班 + 高峰 / 平峰发车间隔估算)。接实时接口: 实现一个 provider, 用 `withFallback(实时, 时刻表)` 包上, 在 `PROVIDERS` 登记一行, 清单加 `net:<主机>`; 用户在插件设置 `hengxin666.metro.provider` 里选用。

## 数据

`server/src/metro/data/shenzhen.json` 由 `node tools/metro-data.mjs` 从 openmetro (MPL-2.0) 生成, 约 70KB, 随部署打包。线网有变化时重跑并升插件版本。
