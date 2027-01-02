# 升级与回滚: 书签, 数据版本闸门, 部署断线

合入 main 就自动部署 (见 [cloudflare.md](cloudflare.md))。本页写一次部署怎么保证数据不丢, 坏了怎么退回, 以及部署会断哪些连接, 客户端怎么续上 (#2460, 对应 HX-Home 升级契约的第 3, 4, 6, 7 条)。

## 一次部署的顺序

`服务端部署` workflow (`.github/workflows/deploy.yml`):

1. PR 阶段: `服务端全量单测` 里的破坏性迁移门禁 (`tools/check-migrations.mjs`, 下文 "expand/contract")
2. 记下线上 100% 的版本 (`wrangler deployments status --json`) 当回滚目标
3. `wrangler deploy`
4. 冒烟 (`tools/deploy-smoke.mjs`): `/health` 要答 `ok`; 配了 `AUTH_TOKEN` 时再读主 Hub 的 `GET /api/v1/deploy/marks`, 闸门要是 `ok`。不过就 `wrangler rollback` 到第 2 步记的版本, 这次部署算失败, 后面的密钥同步不跑
5. 同步密钥

冒烟只认 5xx, 连不上, 闸门不是 `ok` 为失败。主 Hub 按 deferred 策略最多 300 秒后才换新代码, 这期间旧实例答 404, 不算失败; 401/403 (令牌不对) 只提示。`wrangler rollback` 只退代码, 不退数据, 数据按下面的书签恢复。

## 迁移前的书签

Hub 换部署版本后第一次唤醒, 在任何一次性迁移和建表之前取 `ctx.storage.getCurrentBookmark()` (`server/src/upgrade/guard.ts`), 存进本实例的 `upgrade_mark` 表, 每个部署版本一行, 留最近 5 份。同一版本再唤醒不再取不再写; 换版首唤醒多 1 行读与 1 到 2 行写, 之后 0 读。书签按 DO 的时间点恢复工作, 只能回溯 30 天。

- 查看: `GET /api/v1/deploy/marks` (只给母号) → `{ gate, code, minReader, data, marks: [{ ver, bm, at, code, ws }] }`; `ver` 是部署版本 id, `ws` 是换版后还连着的 WebSocket 条数
- 恢复: `POST /api/v1/deploy/restore` `{ "bookmark": "<marks 里的 bm>" }`, 或 `{ "at": <毫秒时间点> }`; 本实例立即重置, 下次唤醒就是书签那一刻的数据。回应里的 `undo` 是恢复前的书签, 再拿它恢复一次就是撤销
- 先退代码再退数据: 先 `wrangler rollback` (或等冒烟自动回滚), 确认迁移弄坏了数据, 再按 "这次部署" 那一行的 `bm` 恢复; 恢复会丢掉书签之后写进本实例的消息

书签只管 Hub 自己的 SQLite。D1 (工作流, 代码评审, 邮件索引), R2 文件, VPS 上的读副本不在里面; D1 用 `wrangler d1 time-travel` 自己恢复。docker 部署 (workerd) 没有书签接口, 不记也不挡启动, 恢复接口返回 400。

## 数据版本闸门

`server/src/upgrade/constants.ts` 有两个数:

| 常量 | 意思 | 什么时候改 |
| --- | --- | --- |
| `SCHEMA_CODE` | 本版代码写出的数据版本 | 加一段会改表结构或数据形状的迁移就 +1 |
| `SCHEMA_MIN_READER` | 本版迁移跑完后, 能安全读写这份数据的最老代码版本 | 只有收缩 (删列, 删表, 改名) 才抬到上一次发版的 `SCHEMA_CODE`; 扩展不动 |

迁移跑完后 `upgrade_mark` 记 `{ v, min }`, 两个数都只增不减。Hub 唤醒时如果 `min` 比本版的 `SCHEMA_CODE` 大 (代码回滚过了收缩那一步), 或者这条记录坏了, 本实例只读:

| 入口 | 只读时 |
| --- | --- |
| HTTP GET / HEAD, 长连接建立 | 照常 |
| HTTP 其它方法 | 503 `schema_newer` |
| 长连接上收到的帧, 闹钟 | 丢掉 |
| RPC (收信, 每日清理, 定时回填) | 抛错, 调用方记日志; CF 邮件路由会把信退回 |
| 一次性迁移, init 建表删旧表 | 不跑 |
| `upgrade_mark` 的闸门记录 | 不改, 不覆盖坏记录 |

退出只读: 重新部署够新的代码, 或按书签恢复到收缩之前。GET 里顺带的记账写 (最后在线时间, 计量) 不拦。闸门从本版开始才有, 回滚到没有闸门的更早版本时不会只读。

## expand/contract

删列, 删表, 改名一律分两次发版, 中间至少隔一次部署, 让每次 `wrangler rollback` 都只退一步且旧代码读得懂数据:

1. 扩展: 加新列或新表, 新代码两边都写 (或读新的, 没有就读旧的), 回填放进一次性迁移账本 (`server/src/startup-migrations.ts`); `SCHEMA_CODE` +1, `SCHEMA_MIN_READER` 不动
2. 收缩: 确认线上已经是第 1 步的代码以后, 再删旧列旧表; `SCHEMA_CODE` +1, `SCHEMA_MIN_READER` 抬到第 1 步的 `SCHEMA_CODE`

门禁 `tools/check-migrations.mjs` 看 PR 在 `server/src` 新增的行: 出现 `DROP TABLE`, `DROP COLUMN`, `RENAME TO`, `RENAME COLUMN` 或 `ALTER TABLE ... DROP` 时, 这一行或上一行要有注释

- `// 契约: <扩展那一步的迁移键或 issue>`: 收缩, 同一个 PR 必须抬高 `SCHEMA_MIN_READER`
- `// 契约: 派生, <为什么>`: 可以随时重建的派生表或缓存 (如汇总表, 投递队列), 不用抬

完整诊断写进 CI 产物 `migration-report`。本地: `node tools/check-migrations.mjs --base origin/main`。

## 部署会断哪些连接

CF 换代码时, 正在跑的 Durable Object 按 `deferred` 策略最多再跑 300 秒旧代码 (不配置时的默认, `server/wrangler.toml` 没写 `code_update_strategy`; 现在钉的 wrangler 3.114 也不认这个字段)。Hub 只用休眠 API 接长连接 (`acceptWebSocket`), 所以:

- 这 300 秒里 Hub 休眠过一次: 下次唤醒直接是新代码, 长连接不断
- 一直醒着到 300 秒: 实例重置, 挂在上面的长连接全部以 1001 断开, 进行中的 HTTP 请求由 Worker 换存根重试一次 (#1612), 仍不行回 503

每次部署会写一条日志 `升级守门: 部署 <版本> 迁移前书签已记, 换版后还连着的 WebSocket N 条`, 也记在书签的 `ws` 里: N 大于 0 说明这次换版没断线, 等于 0 而部署前有人在线说明到点重置了。要不要调长 `max_delay` (最长 86400 秒, 要先升 wrangler) 按这个数决定, 不凭推算改默认 (见 `docs/research/entries/2026-12-cf-do-cost.md` O14)。

断了以后各端自己续上, 不需要人点:

| 端 | 第一次重连 | 换版途中再失败 | 补什么 |
| --- | --- | --- | --- |
| Web (`client/web/src/core/link-hub.ts`) | 1 到 1.5 秒 | 2, 4, 8 秒…, 前台最多 30 秒, 页面都在后台最多 300 秒, 回到前台立刻连 | 带 `since` (已收到的最大 seq / rev) 补发, 在线状态与进行中的回合卡由 welcome 后补帧换新, 3 秒宽限 |
| 安卓 (`:link` 进程, `LinkSocket.kt`) | 0.5 秒起 | 前台最多 30 秒, 后台 120 秒, 省电档 300 秒; 网络回调立即重连 | 带 `since` 补发 |
| CLI `hxaioa` 监听 (`cli/src/watch.mjs`) | 按 `retry.mjs` 退避 | 同左 | 按本地游标续上 |
| 主机探针 | 照常重连 | — | 重连时顺带检查新版并自动更新 (见 `docs/features/terminal.md`) |

消息以服务端为准, seq 递增, 断线期间的消息重连后按 seq 补齐, 不会丢; 断的只是这几秒里的实时推送与输入中状态。Web 断线续连带 since 的自测见 `client/web/src/core/link-hub.check.ts` (含 1001 部署断开)。
