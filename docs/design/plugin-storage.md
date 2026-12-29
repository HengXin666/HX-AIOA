# 插件数据在 CF 上的存储模型 (#199)

设计插件时用这篇估算数据放哪, 每次读写花多少行额度。文中每条说法都标了代码位置, 与代码不一致时以代码为准并改这篇。行数是按 SQLite 查询计划估算的上界, 上线后用 `GET /api/v1/cf/sql` 按 "入口 + 语句" 核对 (`server/src/sql-meter.ts`)。

## 1. 结论

- 所有插件数据都在同一个 Hub Durable Object 的 SQLite 里: Worker 只按 `HUB_NAME = "main"` 取这一个 DO (`server/src/index.ts`, `server/src/constants.ts`), DO 类是 SQLite 存储 (`server/wrangler.toml` 的 `new_sqlite_classes = ["Hub"]`)。另有按账号的 `u:<id>` 实例, 只用于踢会话与删号时清空 (`server/src/accounts/service.ts` 的 `userHub`), 不存插件数据。
- 通用插件数据 `pdata` 是一张所有账号, 所有插件共用的表; 服务端插件 (L2a) 可以另建自己的表, 表名加 `p_<插件>_` 前缀。
- CF 按读行, 写行, 存储量计费, 不按表数。读行等于扫描行数, 与整表多大无关; 写一行时每个涉及的索引各多算一行 ([D1 计费](https://developers.cloudflare.com/d1/platform/pricing/), DO SQLite 的行读写口径与它相同, 见 [DO 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/))。
- 所以分不分表本身不改变额度: 同样走主键前缀的查询, 共用表和分表读写行一样。改变额度的是每次查询扫多少行, 以及每次写更新几个索引。
- `pdata` 每次写只按主键与索引读几行, 与这个插件在这个账号下有多少行无关 (#379, 见第 4 节); 改之前每次写要扫这个 (账号, 插件) 的全部行, 行数接近上限时读行额度比写行额度先耗尽。
- 高频追加的数据 (价格历史, 指标点, 日志) 不放 `pdata`, 自建表, 主键按 (主体, 时间) 排。

## 2. 数据放在哪

| 存储 | 插件能不能用 | 用在哪 |
|---|---|---|
| Hub DO 的 SQLite 表 | 能: `pdata` 经内核接口; 服务端插件经 `ctx.sql` 直接用 | 全部插件数据 |
| Hub DO 的 KV (`ctx.storage.get/put`) | 服务端插件能 (`PluginContext.storage`, `server/src/plugins/sdk/types.ts`) | 少量单值: GitHub 接入的状态键 (`server/src/github/ns.ts`), 待办提醒的 "上次提醒到哪" (`server/src/plugins/todo-remind.ts` 的 `KEY_LAST`) |
| R2 桶 `FILES` | SDK 没有 R2 通道; `ctx.env` 里虽有绑定, 没有插件用它 | 只给文件功能 (`server/src/files/data.ts`), 桶不存在时文件接口返回 503 |
| Workers KV | 没有 | `server/wrangler.toml` 没有 KV 命名空间绑定 |
| D1 `TEMP_MAIL_DB` | 邮件插件 `hengxin666.mail` (`server/src/mail/d1.ts`, #1408); 服务端插件在 `pdata` 钩子里声明 `store: "d1"` 的 pdata (现在只有待办, #1438: `server/src/plugins/pdata-d1.ts`, 表 `aioa_pdata` `aioa_pdata_seq` `aioa_pdata_ver`, 按 Hub 实例分; Hub 内存做热副本, 写在入口返回前落 D1, Hub 库不写; 存量在唤醒时一次搬走; 没绑 D1 照旧存 Hub) | 清理临时邮箱的超期邮件 (`server/src/mail-cleanup.ts`); 邮件群的索引 `aioa_mail`, 筛选计数 `aioa_mail_facet`, 设置 `aioa_mail_conf`, 规则转发记录 `aioa_mail_fwd`, 是另一份额度, 不占 Hub 的行读写; Hub 只留邮件群的 `ev` 与 R2 原文。没绑时邮件列表与筛选为空 |
| D1 `WORKFLOW_DB` (`hx-aioa-workflow`) | 只有工作流用 (`server/src/workflow/d1.ts`, #1440) | 用户工作流 `aioa_flow` `aioa_flow_run`, 旧评审节点运行记录 `aioa_wf_run` (代码已删, 表留着等主人定, #2273); 与 Hub 旧表同结构同语句, 第一次用到时把 Hub 旧表搬过去再删 (`server/src/workflow/migrate.ts`)。没绑时工作流页与评审节点报存储不可用 |
| D1 `REVIEW_DB` (`hx-aioa-review`) | 只有代码评审插件 `hengxin666.codereview` 用 (`server/src/codereview/d1-store.ts`, #2273), 不与别的库共用 | 仓库配置 `cr_repo`, 评审记录 `cr_run`, 轮次 `cr_round`, 发现台账 `cr_finding`, 主键都以账号开头; 建表在 Hub init 发起一次。部署建不了库时不绑, 不退回别的库, 插件报评审存储不可用并停开新轮 |
| 边缘缓存 (`caches.default`) | 内核代用 | 插件图标与截图代理, 不写 DO (`server/src/plugins/api-asset.ts`) |

DO 的 KV 方法存在一张隐藏的 SQLite 表里, `get` / `put` / `delete` / `list` 按行读写计费, 每个键一行 ([DO 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/))。它和 SQL 表共用同一份额度, 不是另一份免费额度。

## 3. 表与键

### 3.1 内核维护的插件表

| 表 | 主键 | 一行是什么 | 代码 |
|---|---|---|---|
| `pdata` | `(acct, plugin, coll, id)`; 另有索引 `pdata_coll_rev (acct, plugin, coll, rev)` 与只收墓碑的部分索引 `pdata_tomb (acct, plugin, rev) WHERE deleted = 1` | 集合里的一条数据, `body` 是 JSON 文本; 删除留墓碑 (`deleted = 1`, `body = NULL`) | `server/src/plugins/pdata-sql.ts` 第 33-37 行 (`pdata.ts` 的 `PDataStore` 按插件分到 SQLite / 内存 + D1 引擎) |
| `pdata_seq` | `(acct, plugin)` | `rev` 是清除时记下的 rev 下限; `n` 是行数 (含墓碑), 只在新建, 回收墓碑, 清除时写 | 同上第 39-42 行, `put` / `importRow` / `purge`; 旧库升级时按现有行补 `n` |
| `pdata_gc` | `(acct, plugin)` | 被回收墓碑的最大 rev, `since` 比它小的增量要整份重拉 | 同上第 44 行, `recycle` / `purge` |
| `pdata_at` | `(acct, plugin, coll, id)`, `WITHOUT ROWID`; 索引 `pdata_at_at (plugin, coll, at)` | 声明了 `pdata.at` 的服务端插件 (现在只有待办) 一行的到点时刻, 写入时同步 | 同上第 45-46 行, `keyAt` / `due` |
| `pdata_at_v` | `plugin` | 到点规则的版本, 变了 (含第一次) 就整份重算这个插件的 `pdata_at` | 同上第 47 行, `rebuildAt` |
| `plugin_setting` | `(acct, plugin, k)` | settings 扩展点上一个设置值, 只在改设置时写 | `server/src/plugins/settings.ts` |
| `plugin_sense` | `(acct, plugin)` | 手机感知要求 | `server/src/plugins/sense-store.ts` |
| `plugin_enable` 等 | 见代码 | 启用, 改选, 白名单, 信任, 共享 | `server/src/plugins/allow-store.ts`, `trust-store.ts`, `share-store.ts` |

`pdata` 的上限在 `protocol/src/v1/plugin-api.ts`: `body` 序列化后不超过 `MAX_PDATA_BODY = 16000` 字, 每个 (账号, 插件) 最多 `MAX_PDATA_ROWS = 2000` 行 (含墓碑), 一页最多 `MAX_PDATA_PAGE = 200` 行, 批量写一次最多 `MAX_PDATA_BATCH = 50` 行。满了先回收最早的一条墓碑, 没有墓碑可收才拒绝 (`pdata-sql.ts` 的 `recycle` 与 `put`; D1 插件在内存引擎 `pdata-mem.ts`, 同名)。

### 3.2 服务端插件自建的表

- `ctx.table(name)` 返回 `p_<插件 id>_<name>`, 插件 id 里不是小写字母, 数字, 下划线的字符换成 `_` (前缀 `server/src/plugins/sdk/table.ts` 的 `pluginTablePrefix`, 在 `server/src/plugins/sdk/host.ts` 第 74 行与第 100 行接上)。
- 服务实例第一次用到才建 (`create`, `server/src/plugins/sdk/types.ts` 的 `ServerPluginDef.create`); 实际做法是在存储类里第一次调用时 `CREATE TABLE IF NOT EXISTS`, 例如地铁插件的 `MetroStore.init` (`server/src/metro/store.ts`)。没启用的插件不建表, 不读写。
- 邮件插件不用 Hub 的表: 索引放 D1 (见第 2 节), 第一次用到时把旧版 Hub 里的 `mail` `mail_conf` `mail_fwd` `mail_facet` 搬过去再删掉 (`server/src/mail/migrate.ts`)。
- 不经 `ctx.table` 建表的内置插件也用同一个前缀 (`server/src/plugins/sdk/table.ts` 的 `pluginTable`), 例如 hxoa 的 `p_hengxin666_hxoa_*` (`server/src/hxoa/tables.ts`, #1442)。SQL 计量先按语句里的表前缀把行读写归到插件 (`server/src/sql-meter-owner.ts`, 最长前缀匹配), 认不出再看入口与 `ctx.sql` 的标记 (#1191); 没有前缀的表算内核。
- 从别处算得出的派生态 (例如 hxoa 的 "上次查看") 不进 Hub, 存插件自己的后端 (hxoad 的 `/v1/admin/pstore/{ns}`), Hub 只在 DO 内存缓存 (#1442, #1439)。云 Agent 进行中的回合卡同理 (#22166): 经 `store.vps.call` 存命名空间 `cloud-agent.turns`, 首段插一行 ev 定位置, 落定原地写它, 每回合 INSERT 1 DELETE 0 UPDATE 1, 不写别的 `ev` (`docs/features/turn-offload.md`)。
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

按 `pdata-sql.ts` 的语句与 SQLite 查询计划估算, `N` 是这个账号在这个插件下的 `pdata` 行数 (含墓碑, 不超过 2000), `c` 是这个插件在这个账号下用到的集合数 (一般 1 到 3)。`server/test/pdata-cost.test.ts` 记下每种写法执行的语句, 用 `EXPLAIN QUERY PLAN` 断言没有一步随 N 变多 (扫表, 或只按 `(acct, plugin)` 前缀走索引却既没有 `LIMIT` 也不是取索引下一列的 `MIN` / `MAX`), 并断言 N 从 10 到上限每种写法的语句数一样。

| 操作 | 读行 | 写行 | 为什么 |
|---|---|---|---|
| 读一行 `get` | 1 | 0 | 主键精确查找 |
| 增量列表 `list(since)` | 返回行数 + 1 (再加 `pdata_gc` 1 行) | 0 | 走 `pdata_coll_rev` 的 `(acct, plugin, coll, rev > ?)` 范围 |
| 待办按群 `withPrefix` | 该前缀下的行数 | 0 | 主键范围 `id >= ? AND id < ?` |
| 新建一行 `put` | 约 2c + 5 | 4 | 行数从 `pdata_seq.n` 取 1 行; 最大 rev 按集合逐个跳着取 (`MAX_REV_SQL`, 每步走 `pdata_coll_rev` 一步定位); 写表 1 行, 主键索引 1 行, `pdata_coll_rev` 1 行, `pdata_seq` 1 行 (这个插件在这个账号下第一次写是 2 行) |
| 改已有一行 `put` | 约 2c + 5 | 2 | 同上取最大 rev; `rev` 变了, 写表 1 行加 `pdata_coll_rev` 1 行, 行数没变不写 `pdata_seq` |
| 内容没变的 `put` | 1 | 0 | 先比较 `body`, 一样就不写 |
| 删除 (写墓碑) `remove` | 约 2c + 5 | 3 | 同改一行, 多 `pdata_tomb` 1 行; 复活墓碑同样是 3 行 |
| 满了新建 (回收墓碑) | 约 2c + 8 | 约 9 | 最早的墓碑走 `pdata_tomb` 一步定位; 删墓碑 4 行 (表, 主键, 两个索引), `pdata_gc` upsert 1 行, 再加新建的 4 行 |
| 清除 `purge` | 约 N + 2c + 3 | 约被删行数 x 3 (墓碑 x 4), 加 `pdata_seq` / `pdata_gc` 各一两行 | `DELETE` 扫一遍要删的行; 每删一行连各个索引各算一行 |
| 带到点时刻的集合 (待办) | 每次写再加 1 | 时刻没变 0, 变了 2 (`pdata_at` 与它的索引) | `keyAt` 先按主键读旧时刻, 一样就不写 |
| 设置改一个值 | 0 到 1 | 1 到 2 | `ON CONFLICT DO UPDATE` 一行, 主键索引视是否新键 (`settings.ts`) |
| DO KV `get` / `put` | 每个键 1 | 每个键 1 | 隐藏表, 见第 2 节 |

一个集合 (c = 1) 时每次写约读 7 行, N 取 2000 也一样; 改之前 N 取 2000 时新建一行约读 4000 行, 改一行约读 2000 行。代价是新建多写 1 行 (`pdata_seq.n`), 删除与复活多写 1 行 (`pdata_tomb`), 改已有行不变。

### 4.1 待办提醒

待办提醒排程 `TodoRemind.plan` 与到点 `fire` 不读 `pdata`, 读 `pdata_at` (`server/src/plugins/todo-remind.ts` 的 `rows`, `pdata.ts` 的 `due`): `WHERE plugin = ? AND coll = ? AND at > ?` 走 `pdata_at_at`, 按时刻排, 排程取到第一个启用着的账号的行就停, 读行约等于跳过的停用账号行数 + 1; 到点读 (上次, 现在] 里的行, 每行再按主键取一次 `body`。到点时刻由待办插件声明 (`todo-plugin.ts` 的 `pdata.at`, 即 `TODO_AT`: 有截止, 有提醒, 没完成, 且写入时还没过), 内核在每次写, 删, 清除, 删号时同步。

改之前排程走 `PDataStore.allWith`, `WHERE plugin = ? AND coll = ?` 不以 `acct` 开头, 查询计划是 `SCAN pdata`, 每次待办变动与每次到点都读整张 `pdata` 表 (所有账号, 所有插件)。`allWith` 现在只剩一次性迁移在用 (`server/src/chat-ids-migrate.ts`)。

升级时 `pdata_at_v` 里没有待办的版本, 第一次唤醒按现有待办整份算一遍 (扫一次表), 之后只在 `TODO_AT.v` (即 `PLAN_VERSION`) 改了时重算。

## 5. 对照免费额度

免费额度 (按天, UTC 0 点重置, 整个账号共用): 读 500 万行, 写 10 万行, SQLite 存储共 5 GB ([DO 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/))。我们给自己定的目标是 5%, 红线 10% (`docs/deploy/cf-budget.md`, `server/src/cf-budget.ts`)。

| 场景 | 每天次数 | 读行 / 天 | 写行 / 天 | 占目标 (读 25 万 / 写 5 千) |
|---|---|---|---|---|
| 小集合 (N = 100) 每天改 500 次 | 500 | 约 3500 | 1000 | 读 1.4%, 写 20% |
| 大集合 (N = 2000) 每天改 500 次 | 500 | 约 3500 | 1000 | 读 1.4%, 写 20% |
| 大集合 (N = 2000) 每天新建 100 行 | 100 | 约 700 | 400 | 读 0.3%, 写 8% |
| 自建时序表, 主键 `(主体, ts)`, 每 5 分钟每个主体一个点, 20 个主体 | 5760 | 个位数 / 次 | 5760 (WITHOUT ROWID) 到 11520 | 写 115% 到 230% |
| 同上, 改成每 30 分钟一个点 | 960 | 个位数 / 次 | 960 (WITHOUT ROWID) | 写 19%; 省额度靠降频率, 不靠分表 |

读法: `pdata` 写入的读行与集合大小无关, 先撞的是写行额度; 改之前 (#379 前) 大集合每天改 500 次约读 100 万行, 新建 100 行约读 40 万行, 都过红线。存储一般不是瓶颈: 一个 (账号, 插件) 的 `pdata` 最多 2000 x 16000 字, 约 32 MB (按 ASCII 计, 中文按 UTF-8 约 3 倍)。

## 6. 该用哪一种

| 数据 | 用 | 理由 |
|---|---|---|
| 用户编辑的条目 (待办, 清单, 笔记, 看板卡片), 要多端增量同步, 要乐观锁, 要按资源共享 | `pdata` | 现成的 `ver` 乐观锁, 墓碑, `since` 增量, `pdata_sync` 推送, 共享与权限; 不用写服务端代码 |
| 行数会长到几百上千且常改的集合 | 仍可用 `pdata`, 但行数到不了 2000 上限以上; 超过上限或要按别的列查就改自建表 | `pdata` 每次写的读行与行数无关 (第 4 节), 但每行连索引写 2 到 4 行, 且有 2000 行上限 |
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

## 7. 已做的优化与取舍 (#379)

- 最大 rev 不存, 按集合逐个跳着取 (每步一步定位, 读行只和集合数有关): 改已有行不用多写一行; 只有行数 `n` 存进 `pdata_seq`, 在新建, 回收, 清除时顺手写。没选 "最大 rev 也存进 `pdata_seq`", 因为那样每次改动都多 1 行写入, 而写行才是先撞的额度。
- 没加 `(acct, plugin, rev)` 索引: 它只能让 `MAX(rev)` 一步定位, `COUNT(*)` 仍要扫 N 行, 且每次新建与改动都多 1 行写入。
- 回收墓碑用只收墓碑的部分索引 `pdata_tomb`: 改活行不碰它, 删除与复活多 1 行写入, 换来满了以后每次新建不再读 N 行。
- 待办提醒用内核维护的 `pdata_at`, 不给 `allWith` 加 `(plugin, coll)` 索引: 后者每次仍要读全部账号的全部待办; 到点时刻由插件经 `pdata.at` 声明, 内核不点名待办。

上线后用 `GET /api/v1/cf/sql` 按 "入口 + 语句" 核对上面的估算。
