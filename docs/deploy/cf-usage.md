# CF 额度页

App "我 → 管理 → CF 总览" (接口只给主账号)。服务端 `GET /api/v1/cf/usage` 查 CF GraphQL 分析接口, 结果缓存 10 分钟: 内存一层, Cache API 一层 (isolate 回收后还在, 不占 DO 写入)。App 端把上次的结果存在本机, 打开立刻显示, 后台刷新后替换。

| 项 | 免费额度 / 天 | 数据来源 |
|---|---|---|
| Worker 请求 | 100,000 | `workersInvocationsAdaptive.sum.requests` |
| DO 请求 | 100,000 | `durableObjectsInvocationsAdaptiveGroups.sum.requests` (原始计数; 计费时 WS 入站消息按 20:1 折算, 所以实际计费更少) |
| DO 时长 | 13,000 GB-s | `durableObjectsPeriodicGroups.sum.duration` |
| 行写入 | 100,000 | `durableObjectsPeriodicGroups.sum.rowsWritten` |
| 行读取 | 5,000,000 | `durableObjectsPeriodicGroups.sum.rowsRead` |
| D1 行写入 (全账号) | 100,000 | `d1AnalyticsAdaptiveGroups.sum.rowsWritten`, 按 `databaseId` 拆, 库名来自 REST `/d1/database` |
| D1 行读取 (全账号) | 5,000,000 | `d1AnalyticsAdaptiveGroups.sum.rowsRead`, 拆法同上 |

D1 两项 (#762): HX-AIOA 自己的 D1 只有邮件索引与插件数据 (`TEMP_MAIL_DB`) 和工作流库 (`WORKFLOW_DB`), 但 D1 与 DO SQLite 各有一份行额度, 都是整个账号共用, 别的 Worker (临时邮箱, 网盘等) 能把它用满。2026-12-18 (UTC) D1 行写入到 93,385 (93%), 其中 `temp-email-db` 85,127: 批量注册一天建了 7,489 个临时邮箱, 每个邮箱约 10 行写入 (表, 自增序号, 唯一索引, 4 个二级索引, 收信再 4 行, 推算)。D1 另查一次, 失败时只缺这两项, 原来五项照常。

额度每天 UTC 0 点重置, 见 https://developers.cloudflare.com/durable-objects/platform/pricing/ 。

## 按时段 (#215)

`GET /api/v1/cf/usage?bucket=1h|30m` (owner) 在全天用量之外多给 `timeline` (类型 `CfTimeline`, 协议 `protocol/src/v1/cf-usage.ts`): 今天 (UTC 日, 免费额度按它重置) 每个时段的增量, 累计与推算。不带 `bucket` 时和以前一样只给全天用量; 时段查询整体失败时给 `timelineError`, 全天用量照常。

- 时段: `1h` (默认, 一天 24 桶) 用维度 `datetimeHour`; `30m` (48 桶) 用 `datetimeFifteenMinutes` 再两两合并 (行数是 5 分钟维度的三分之一)。`start` 是今天 UTC 0 点, `resetAt` 是下次重置 (明天 UTC 0 点), 两端按本机时区显示。
- 每个数据集单独查一次 (6 次, 并行), 某个查不到 (计划不支持, token 权限不够) 只把它的序列标 `unavailable` 写原因, 不影响其它序列。结果缓存 5 分钟 (`cf-cache.ts` 同样两层, 键 `timeline-1h` / `timeline-30m`)。
- 序列 (`series[]`, 按 `product` 分 do / d1 / worker 三组, 两端同名):

| key | 数据集.字段 | 类型 | 对照额度 |
|---|---|---|---|
| doRequests | `durableObjectsInvocationsAdaptiveGroups.sum.requests` | 增量 | 100,000 / 天 |
| doDuration | `durableObjectsPeriodicGroups.sum.duration` (GB-s) | 增量 | 13,000 / 天 |
| doRowsRead | `durableObjectsPeriodicGroups.sum.rowsRead` (SQLite 行) | 增量 | 5,000,000 / 天 |
| doRowsWritten | `durableObjectsPeriodicGroups.sum.rowsWritten` | 增量 | 100,000 / 天 |
| doStoredBytes | `durableObjectsStorageGroups.max.storedBytes` | 存量 | 5 GB |
| d1RowsRead | `d1AnalyticsAdaptiveGroups.sum.rowsRead` | 增量 | 5,000,000 / 天 |
| d1RowsWritten | `d1AnalyticsAdaptiveGroups.sum.rowsWritten` | 增量 | 100,000 / 天 |
| d1Queries | `d1AnalyticsAdaptiveGroups.sum.readQueries + writeQueries` | 增量 | 无 |
| d1StoredBytes | `d1StorageAdaptiveGroups.max.databaseSizeBytes` (按 `databaseId` 分组后相加) | 存量 | 5 GB |
| workerRequests | `workersInvocationsAdaptive.sum.requests` | 增量 | 100,000 / 天 |

- 增量类: `points` 是每桶增量, `cumulative` 是到该桶末的累计, `total` 是今天到现在。存量类: `points` 是每桶的最大值 (按库取最大, 空桶沿用上一桶, 再相加), 不按天重置, 没有推算。
- 推算 (`projection`, 满载口径 #1504): 取今天最忙一桶的速度 `perHour` (收完的桶与当前桶已有的量取最大, 只有当前桶时按它已走的时长算; 没任务的空闲桶不拉低预计, 红线是给忙的日子定的), `endOfDay` = 现在的累计 + 速度 × 到 UTC 日末的时长, `ratio` = endOfDay / 额度; 会超额时 `overAt` 是预计越线的时刻, 已经超额时 `over: true`, `overAt` 是累计越线的那一刻 (桶内按比例插值)。`projected` 与 X 轴等长, 当前桶之前为 null, 是图上的预计虚线。
- 字段名已用 GraphQL 内省核对 (`AccountDurableObjectsPeriodicGroupsSum` 等), DO 的 `storageReadUnits` / `storageWriteUnits` / `storageDeletes` 只对旧的 KV 存储 DO 计数, SQLite 存储的 DO 看 `rowsRead` / `rowsWritten`, 所以不单列。本账号的 `durableObjectsStorageGroups` 没有数据, DO 存储一项显示 "CF 今天没有存储统计"。
- 界面: Web 额度页 "按时段" 区块 (`client/web/src/ui/resources/CfTimeline.tsx`, 图表件 `ui/kit/chart.tsx` 的 `KitCombo`), 安卓额度页 "按时段" (`ui/settings/CfTimelineSection.kt`, 组件库 `ComboChart` 的 `limit` / `tipValue`); 1 小时 / 30 分钟切换, 每个产品一段可折叠, 每项一张 柱 (这一段) + 线 (累计, 预计虚线) + 额度虚线, 悬停 / 按住看本地时间段, 增量, 累计与占额度比例; 文字如 "按满载, 预计 18:40 超额" 或 "按满载, 预计全天 62%" (Web; 安卓文案本期未改, 数字随服务端变成满载口径)。安卓手机一列, 平板两列。Web 截图自检开 `/?cfmock`。可比 (#1736, #2041 收尾): 有预算的五项带 `red`, `quant` 是今天每次操作的归一值 (分子 / 分母同屏, 不和昨天比, 不再另查昨天) 与超红线时段数两句, 两端摘要先说它再接推算; 见 `docs/features/quant-compare.md`。

## 按接口 (#1504)

Web 额度页 "按时段" 之后的 "按接口" 区块 (`client/web/src/ui/resources/CfEndpoints.tsx`, 纯函数 `cf-endpoints-model.ts`, 自测 `cf-endpoints.check.ts`): 一眼看出哪个入口 (路由模板, 长连接帧, 定时 / 闹钟 / RPC, 唤醒 init) 吃得多。只画已有的 Hub SQL 计量, 不新增计量, 轮询或落库。

- 读: `GET /api/v1/cf/endpoints?days=1|7` (主人, 切点 `cf.endpoints.read`, 回 `CfEndpoints`, 协议 `cf-usage.ts`)。今天现读 Hub 内存计量 (按入口的次数, 行读写, 活跃毫秒, 冷唤醒, 每个入口最费的 5 条语句), 不读跨天入口记录, 不碰 SQLite; 历史经 `store.vps.call` 按天列 hxoad pstore 命名空间 `aioa.cf_meter` (近 7 天 7 次出站, 今天 1 次), 26 小时内同一小时以内存为准。VPS 不在线时只回今天, `vps.on` 为假并写原因。每次 1 个 Worker 请求 + 1 个 DO 请求, 0 行。
- 存: `cron halfHourly` 里 (切点 `cf.meter.archive`, core 在 `server/src/cf-meter-archive.ts`) 把收完的小时桶按入口合计 (次数, 行读写, 活跃毫秒, 冷唤醒; 不带语句) 写进 `aioa.cf_meter`, 键 `h␟UTC 日␟小时起点`, 重复交只覆盖。平时交结束在最近 3 小时内的, 每天 UTC 0 点后第一轮交满 26 小时并按天删 30 天前的 (留 30 天)。没有 VPS 时记一行日志跳过, 不影响 cron。出站子请求不算 Worker / DO 请求, 0 行读写。
- 算 (浏览器, 0 CF 开销): 维度 行写 | 行读 | DO 请求 | DO 时长 | Worker 请求, 范围 今天 | 近 7 天。DO 时长 = 活跃秒 × 0.125 GB (`CF_DO_GB`); Worker 请求只数 HTTP 入口; DO 请求数全部入口。满载每天 = 该入口在窗口内最忙的一小时 × 24; 全天合计按 "每小时全部入口合计" 取最忙的一小时 × 24; 空闲小时不拉低估算。红线 = 免费额度 × `CF_BUDGET` 红线比例, 由接口带下 (`red`)。
- 未计量 = CF 账单今天该项 (`/cf/usage`, 有按 worker 拆分时取本部署脚本 `hx-aioa`, 否则总量) − 计量合计, 不小于 0: 静态资源请求, 别的 DO 实例 (HxoaWatcher, 子号 Hub), 空转时长都在这里。
- 界面: 顶部一句 (最费的入口占今天该项的比例, 满载估算全天占红线); 排行每个入口一行横条 (按种类分色), 列 今天 / 满载每天 / 占红线, 前 12 行之后 "其他 N 个入口" 可展开, 最后是灰色斜纹的 "未计量"; 点开一行看每小时 (近 7 天时每天) 的柱 + 满载虚线与今天最费的语句; 底部写历史来自 VPS 与最后归档时间。打开页面读一次, 有刷新按钮, 不自动刷新。截图自检 `/?cfmock`。

## 配置

1. 给部署令牌 `CLOUDFLARE_API_TOKEN` 加权限 `账户 · Account Analytics · 读取` (编辑已有令牌即可, 见 [cloudflare.md](cloudflare.md))。
2. `gh workflow run deploy.yml`: 部署时同步为 Worker 密钥 `CF_API_TOKEN`, 账号 id 从已有的 `CLOUDFLARE_ACCOUNT_ID` 同步为 `CF_ACCOUNT_ID`。

想把额度页的权限拆开时, 另建只给 `账户 · Account Analytics · 读取` 的令牌, `gh secret set CF_ANALYTICS_TOKEN`, 配了优先用它 (#2334)。

## 提醒

cron 每 30 分钟检查一次, 任一项 (含 D1 两项) 用到 80% 时在 "CF 额度" 群发一条, 每天 (UTC) 最多一条, 每项写出用得最多的 Worker 或库。 另有按预算红线 (默认 10%) 的提醒与每日记录, 见 [cf-budget.md](cf-budget.md)。没配置 token 时不检查。 与 GitHub 回填共用同一次 RPC (`Hub.halfHourly`), 每 30 分钟只算 1 次 DO 请求。

## 存储

点进额度页最下面的 "存储": 整个账号的 DO 存储 (`durableObjectsStorageGroups.max.storedBytes`, CF 统计有延迟) 对照免费 5 GB, 以及主 Hub 数据库当前大小 (`sql.databaseSize`, 实时)。存储不按天重置。

## CF 总览 (根域名 → 服务)

`GET /api/v1/cf/zones?range=1d|7d` (owner), 服务端缓存 5 分钟 (同上两层), CF GraphQL 限额是每用户 5 分钟 300 次。每个根域名另给 `workerReq` (近 24 小时按主机名归到 Worker 的请求) 和整体的 `workerDayLimit`, App 显示该站点占每日 Worker 额度的比例。

- 根域名列表: REST `/zones` (token 需 区域 · Analytics · 读取, 资源选全部区域)。
- 每个根域名: 请求, 流量, 缓存命中, 拦截威胁, 状态码分布, 来源国家; 1d 按小时 (httpRequests1hGroups), 7d 按天 (httpRequests1dGroups)。
- 主机名排行: httpRequestsAdaptiveGroups 按 clientRequestHTTPHost, 固定近 24 小时。
- 主机名对应的服务: Worker 路由/自定义域名, Pages 项目域名; 需要 token 另加 账户 · Workers 脚本 · 读取 和 账户 · Cloudflare Pages · 读取, 没有时不标。
- Worker: workersInvocationsAdaptive 按脚本, 请求/错误/子请求/CPU 中位与 P99 (微秒)。

## CF 存储 (R2 / KV / D1)

`GET /api/v1/cf/storage` (owner), 缓存 5 分钟。每类存储的总大小与本期用量对照免费额度 (R2 操作按月, KV/D1 按天, UTC), 并列出每个桶/命名空间/数据库。R2 用 r2StorageAdaptiveGroups / r2OperationsAdaptiveGroups, KV 用 kvStorageAdaptiveGroups / kvOperationsAdaptiveGroups, D1 大小来自 REST `/d1/database` 的 file_size, 用量来自 d1AnalyticsAdaptiveGroups。token 需 Workers R2 存储 / KV 存储 / D1 读取。

## 按 worker 拆分

`/api/v1/cf/usage` 的每一项可带 `by: [{name, used}]`: Worker 请求与 DO 请求按 `scriptName` 分组; DO 时长与行读写只能按 `namespaceId` 分组, 用 DO 命名空间列表 (REST) 对回 worker, 对不上的显示为 `命名空间 xxxxxx`。拆分失败时 `split` 写原因, 总量照常。安卓额度页的进度条按 worker 分色, 点开看各 worker 的数字。

R2 / KV / D1 的额度 (`/api/v1/cf/storage` 的 `quotas[].by`) 按绑定拆: 列出账号下所有 worker 的设置 (`/workers/scripts/{name}/settings`) 取 r2_bucket / kv_namespace / d1 绑定, 资源归到绑定它的 worker (多个用 + 连), 没被绑定的记为 "未绑定"。每个桶/库也带 `worker`。
