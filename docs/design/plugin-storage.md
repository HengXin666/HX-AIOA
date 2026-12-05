# 插件数据在 CF 上的存储模型 (#199)

设计插件时用这篇估算数据放哪, 每次读写花多少行额度。文中每条说法都标了代码位置, 与代码不一致时以代码为准并改这篇。行数是按 SQLite 查询计划估算的上界, 上线后用 `GET /api/v1/cf/sql` 按 "入口 + 语句" 核对 (`server/src/sql-meter.ts`)。

## 1. 结论

- 所有插件数据都在同一个 Hub Durable Object 的 SQLite 里: Worker 只按 `HUB_NAME = "main"` 取这一个 DO (`server/src/index.ts`, `server/src/constants.ts`), DO 类是 SQLite 存储 (`server/wrangler.toml` 的 `new_sqlite_classes = ["Hub"]`)。另有按账号的 `u:<id>` 实例, 只用于踢会话与删号时清空 (`server/src/accounts/service.ts` 的 `userHub`), 不存插件数据。
- 通用插件数据 `pdata` 是一张所有账号, 所有插件共用的表; 服务端插件 (L2a) 可以另建自己的表, 表名加 `p_<插件>_` 前缀。
- CF 按读行, 写行, 存储量计费, 不按表数。读行等于扫描行数, 与整表多大无关; 写一行时每个涉及的索引各多算一行 ([D1 计费](https://developers.cloudflare.com/d1/platform/pricing/), DO SQLite 的行读写口径与它相同, 见 [DO 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/))。
- 所以分不分表本身不改变额度: 同样走主键前缀的查询, 共用表和分表读写行一样。改变额度的是每次查询扫多少行, 以及每次写更新几个索引。
- `pdata` 现在真正的开销在两条按 (账号, 插件) 的统计: 每次写都要扫这个插件在这个账号下的全部行 (见第 4 节)。行数接近上限时, 读行额度比写行额度先耗尽。
- 高频追加的数据 (价格历史, 指标点, 日志) 不放 `pdata`, 自建表, 主键按 (主体, 时间) 排。

## 2. 数据放在哪

| 存储 | 插件能不能用 | 用在哪 |
|---|---|---|
| Hub DO 的 SQLite 表 | 能: `pdata` 经内核接口; 服务端插件经 `ctx.sql` 直接用 | 全部插件数据 |
| Hub DO 的 KV (`ctx.storage.get/put`) | 服务端插件能 (`PluginContext.storage`, `server/src/plugins/sdk/types.ts`) | 少量单值: GitHub 接入的状态键 (`server/src/github/ns.ts`), 待办提醒的 "上次提醒到哪" (`server/src/plugins/todo-remind.ts` 的 `KEY_LAST`) |
| R2 桶 `FILES` | SDK 没有 R2 通道; `ctx.env` 里虽有绑定, 没有插件用它 | 只给文件功能 (`server/src/files/data.ts`), 桶不存在时文件接口返回 503 |
| Workers KV | 没有 | `server/wrangler.toml` 没有 KV 命名空间绑定 |
| D1 `TEMP_MAIL_DB` | 不用 | 只用于清理临时邮箱的超期邮件 (`server/wrangler.toml` 注释) |
| 边缘缓存 (`caches.default`) | 内核代用 | 插件图标与截图代理, 不写 DO (`server/src/plugins/api-asset.ts`) |

DO 的 KV 方法存在一张隐藏的 SQLite 表里, `get` / `put` / `delete` / `list` 按行读写计费, 每个键一行 ([DO 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/))。它和 SQL 表共用同一份额度, 不是另一份免费额度。

## 3. 表与键

### 3.1 内核维护的插件表

| 表 | 主键 | 一行是什么 | 代码 |
|---|---|---|---|
| `pdata` | `(acct, plugin, coll, id)`; 另有索引 `pdata_coll_rev (acct, plugin, coll, rev)` | 集合里的一条数据, `body` 是 JSON 文本; 删除留墓碑 (`deleted = 1`, `body = NULL`) | `server/src/plugins/pdata.ts` 第 36-39 行 |
| `pdata_seq` | `(acct, plugin)` | 清除数据时记下的 rev 下限, 平时不写 | 同上第 41 行, `purge` |
| `pdata_gc` | `(acct, plugin)` | 被回收墓碑的最大 rev, `since` 比它小的增量要整份重拉 | 同上第 43 行, `recycle` / `purge` |
| `plugin_setting` | `(acct, plugin, k)` | settings 扩展点上一个设置值, 只在改设置时写 | `server/src/plugins/settings.ts` |
| `plugin_sense` | `(acct, plugin)` | 手机感知要求 | `server/src/plugins/sense-store.ts` |
| `plugin_enable` 等 | 见代码 | 启用, 改选, 白名单, 信任, 共享 | `server/src/plugins/allow-store.ts`, `trust-store.ts`, `share-store.ts` |

`pdata` 的上限在 `protocol/src/v1/plugin-api.ts`: `body` 序列化后不超过 `MAX_PDATA_BODY = 16000` 字, 每个 (账号, 插件) 最多 `MAX_PDATA_ROWS = 2000` 行 (含墓碑), 一页最多 `MAX_PDATA_PAGE = 200` 行, 批量写一次最多 `MAX_PDATA_BATCH = 50` 行。满了先回收最早的一条墓碑, 没有墓碑可收才拒绝 (`pdata.ts` 的 `recycle` 与 `put`)。

### 3.2 服务端插件自建的表

- `ctx.table(name)` 返回 `p_<插件 id>_<name>`, 插件 id 里不是小写字母, 数字, 下划线的字符换成 `_` (`server/src/plugins/sdk/host.ts` 第 66 行与第 90 行)。
- 服务实例第一次用到才建 (`create`, `server/src/plugins/sdk/types.ts` 的 `ServerPluginDef.create`); 实际做法是在存储类里第一次调用时 `CREATE TABLE IF NOT EXISTS`, 例如地铁插件的 `MetroStore.init` (`server/src/metro/store.ts`)。没启用的插件不建表, 不读写。
- 已有的例子: 地铁 `routes` / `trip` / `fix` / `end` 四张表, 每行带账号列 `u` (`server/src/metro/plugin.ts`, `server/src/metro/store.ts`); 云 Agent 的 `gateway` / `sent` / `delivery` (`server/src/cloud-agent/plugin.ts`)。
- GitHub 接入是 #200 之前的存量: 表名用 `gh_*`, 不走 `ctx.table`, 非主人账号在表名与 KV 键后加账号后缀 (`server/src/github/ns.ts`, `server/src/github/store.ts`)。新插件不照这个写。

### 3.3 隔离靠什么

| 维度 | `pdata` | 自建表与 KV |
|---|---|---|
| 插件之间 | 接口按路径里的插件 id 读写, 插件 Agent 只能写自己的集合, 读别的插件要清单里有 `data:read:<插件>.<集合>` (`server/src/plugins/api-pdata.ts` 的 `target`) | 只有表名前缀这条约定; `ctx.sql` 与 `ctx.storage` 是整个 Hub 的, 宿主不拦跨表访问。L2a 是随部署编入的代码, 靠审查守住 |
| 账号之间 | 每行带 `acct`, 接口按调用者所属账号取 (`api-pdata.ts`); 读写别人那份只能经共享 (`?owner=`, 插件要声明 `shareOf`) | 插件自己在每行带账号列 (如地铁的 `u`), 每条查询带上它 |
| 集合之间 | 只能读写清单 `contributes.collections` 里声明过的集合, 有 `fields` 时按字段校验 (`api-pdata.ts`, `pdata.ts` 的 `checkBody`) | 插件自己管 |
| 停用带 `?purge=1` | 内核删 `pdata` 与设置 (`server/src/plugins/api-allow.ts`) | 调插件的 `purge` (`host.ts` 的 `purge`); 没写 `purge` 就不清 |
| 删号 | 内核删这个账号的 `pdata` 与设置 (`server/src/plugins/forget.ts`) | 调插件的 `forget`, 没写就用 `purge` (`host.ts` 的 `forget`) |

自建表的插件必须写 `purge`; 否则停用清除时它的表原样留着, 占存储。

## 4. 每种写法花多少行

按 `pdata.ts` 的语句与 SQLite 查询计划估算, `N` 是这个账号在这个插件下的 `pdata` 行数 (含墓碑, 不超过 2000)。查询计划见本 PR 的评论, 用 `EXPLAIN QUERY PLAN` 在同样的表结构上跑出。

| 操作 | 读行 | 写行 | 为什么 |
|---|---|---|---|
| 读一行 `get` | 1 | 0 | 主键精确查找 |
| 增量列表 `list(since)` | 返回行数 + 1 (再加 `pdata_gc` 1 行) | 0 | 走 `pdata_coll_rev` 的 `(acct, plugin, coll, rev > ?)` 范围 |
| 待办按群 `withPrefix` | 该前缀下的行数 | 0 | 主键范围 `id >= ? AND id < ?` |
| 新建一行 `put` | 约 2N + 3 | 3 | `count` 的 `COUNT(*)` 与 `maxRev` 的 `MAX(rev)` 都只能按 `(acct, plugin)` 扫覆盖索引, 跨集合求 `MAX(rev)` 不能一步定位; 写表 1 行, 主键索引 1 行, `pdata_coll_rev` 1 行 |
| 改已有一行 `put` | 约 N + 3 | 2 | 只有 `maxRev` 扫 N 行; `rev` 变了, 写表 1 行加 `pdata_coll_rev` 1 行, 主键列没变 |
| 内容没变的 `put` | 1 | 0 | 先比较 `body`, 一样就不写 (`pdata.ts` 第 100 行) |
| 删除 (写墓碑) `remove` | 约 N + 3 | 2 | 同改一行 |
| 满了新建 (回收墓碑) | 约 3N + 5 | 约 7 | 多一次按 `(acct, plugin)` 找最早墓碑 (还要临时排序), 删墓碑 3 行, `pdata_gc` upsert 1 行 |
| 清除 `purge` | 约 2N + 2 | 约被删行数 x 3, 加 `pdata_seq` / `pdata_gc` 各一两行 | `maxRev` 扫一遍, `DELETE` 再扫一遍; 每删一行连两个索引各算一行 |
| 设置改一个值 | 0 到 1 | 1 到 2 | `ON CONFLICT DO UPDATE` 一行, 主键索引视是否新键 (`settings.ts`) |
| DO KV `get` / `put` | 每个键 1 | 每个键 1 | 隐藏表, 见第 2 节 |

N 取 2000 时, 新建一行约读 4000 行, 改一行约读 2000 行。

### 4.1 和整表大小有关的那一条

待办提醒排程 `TodoRemind.plan` 调 `PDataStore.allWith` (`server/src/plugins/todo-remind.ts` 的 `rows`, `pdata.ts` 的 `allWith`): `WHERE plugin = ? AND coll = ?` 不以 `acct` 开头, 用不上主键与索引, 查询计划是 `SCAN pdata`, 读行等于整张 `pdata` 表的行数 (所有账号, 所有插件)。`json_extract` 的筛选在扫描之后做, 不省读行。每次待办写入都会经 `core.pdata.changed` 触发一次 (`server/src/plugins/todo-plugin.ts`, 同一轮里多次变动合成一次), 闹钟到点再扫两次 (`fire` 取到点的行, 再 `plan` 排下一个)。这是目前唯一一处共用表变大会直接变贵的地方; 自建表不受它影响。

## 5. 对照免费额度

免费额度 (按天, UTC 0 点重置, 整个账号共用): 读 500 万行, 写 10 万行, SQLite 存储共 5 GB ([DO 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/))。我们给自己定的目标是 5%, 红线 10% (`docs/deploy/cf-budget.md`, `server/src/cf-budget.ts`)。

| 场景 | 每天次数 | 读行 / 天 | 写行 / 天 | 占目标 (读 25 万 / 写 5 千) |
|---|---|---|---|---|
| 小集合 (N = 100) 每天改 500 次 | 500 | 约 5 万 | 1000 | 读 20%, 写 20% |
| 大集合 (N = 2000) 每天改 500 次 | 500 | 约 100 万 | 1000 | 读 400% (过红线), 写 20% |
| 大集合 (N = 2000) 每天新建 100 行 | 100 | 约 40 万 | 300 | 读 160%, 写 6% |
| 自建时序表, 主键 `(主体, ts)`, 每 5 分钟每个主体一个点, 20 个主体 | 5760 | 个位数 / 次 | 5760 (WITHOUT ROWID) 到 11520 | 写 115% 到 230% |
| 同上, 改成每 30 分钟一个点 | 960 | 个位数 / 次 | 960 (WITHOUT ROWID) | 写 19%; 省额度靠降频率, 不靠分表 |

读法: 大集合上的 `pdata` 写入先撞读行额度, 不是写行额度。存储一般不是瓶颈: 一个 (账号, 插件) 的 `pdata` 最多 2000 x 16000 字, 约 32 MB (按 ASCII 计, 中文按 UTF-8 约 3 倍)。

## 6. 该用哪一种

| 数据 | 用 | 理由 |
|---|---|---|
| 用户编辑的条目 (待办, 清单, 笔记, 看板卡片), 要多端增量同步, 要乐观锁, 要按资源共享 | `pdata` | 现成的 `ver` 乐观锁, 墓碑, `since` 增量, `pdata_sync` 推送, 共享与权限; 不用写服务端代码 |
| 行数会长到几百上千且常改的集合 | 控制行数 (清掉不用的旧行), 或改自建表 | `pdata` 每次写的读行随 N 线性增长 (第 4 节), 自建表按主键写只读 1 行 |
| 高频追加的时序数据 (价格历史, 指标点), 要按时间范围查或汇总 | 自建表, 主键 `(主体, ts)`, 优先 `WITHOUT ROWID`, 不另加索引 | 写一行只算 1 到 2 行, 按时间范围查走主键前缀 |
| 每个账号一份的少量状态 (进行中的行程, 上次位置) | 自建表一行一账号 (如地铁的 `trip` / `fix`) | 一次读写 1 行 |
| 整个插件一个的单值 (游标, 版本标记) | `ctx.storage` KV | 1 行读写, 不用建表 |
| 文件与大对象 | 不放插件数据 | 插件没有 R2 通道; 走文件功能 |
| 在线, 输入中, 进度这类瞬时状态 | 不落库 | 根 `AGENTS.md` 第 6 节 |

自建表的写法要点如下, 都来自 `docs/deploy/cf-budget.md` 的规则。

- 构造函数里不跑随数据量变大的查询; 建表放在第一次用到时。
- 判断列在不在用 `pragma_table_info('表')`, 地铁加列就是这样 (`server/src/metro/store.ts`)。
- 写之前先比较, 没变不写; 原地更新用 `ON CONFLICT DO UPDATE`, 不用 `INSERT OR REPLACE` (先删后插, 两行)。
- 每个索引都让每次写入多算一行; 查询都能走主键前缀就不加索引。
- 每条查询都以账号列开头, 否则就是全表扫。

## 7. 可以做的优化 (未做)

- 计数与最大 rev 存进 `pdata_seq`, 每次写入顺手更新: 每次写多 1 行写入, 省掉 N 到 2N 行读; 代价是 `pdata_seq` 从 "只在清除时写" 变成每次都写 (`pdata.ts` 第 63 行注释写的正是当初为了省写入没这么做)。
- 加索引 `(acct, plugin, rev)`: `MAX(rev)` 变成一步定位, 但 `COUNT(*)` 仍要扫 N 行, 且每次新建与改动多 1 行写入。
- 待办提醒的全表扫描: 给 `allWith` 一个能用上的索引 (如 `(plugin, coll)` 开头), 或把下一次提醒时刻记在待办插件自己的表里。

改之前先用 `GET /api/v1/cf/sql` 量一下现在的 `pdata` 入口到底花了多少行, 再决定。
