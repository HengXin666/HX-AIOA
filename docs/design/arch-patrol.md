# 架构巡检尺子 (#1144 部分 I)

`node tools/arch-patrol.mjs` (`pnpm run patrol:arch`): 一条命令只读扫仓库, 出固定字段的指标, 每轮巡检用同一把尺子比改前改后。纯 Node 22, 不装依赖, 不联网, 不改文件 (只有 `--out` 写你指定的那个文件)。

## 为什么有它

主人要的巡检是五项, 前四项原话:

1. "所有的功能是否都能很方便的，非轮询的(节约 cf 额度)给 Agent 提供接口，同时接口具有插件 AOP 拓展性，并且是一个通用接口，允许按照运行的 Agent 模型/公司 进行重写实现（比如非 hark 的用基类，hark 专门多态了用具体的实现类，以避免 if 符合设计模式）"
2. "任何接口目前是否可达，系统是否存在冗余实现？某些一次性的实现是否可以通过重新设计进行实现？以确保可拓展性和简洁？"
3. "网络性能优化，实时性优化 cf 数据库读写次数优化 DO 链接时长，交互，稳定性优化（比如减少不必要的断开）"
4. "插件巡检（是否提供多端，ui 是否现代，额度存储，网络优化，是否支持共享，Agent 是否提供 cli 操作（并且对其可见））"
5. 以上任何变更先规划: 改前 / 改后 / 怎么测, 反复做。第 5 项要求每一轮的数用同一把尺子量, 所以把第 1 轮手工巡检 (rg, 读代码, `routes-audit.py`) 的测法固化成这个脚本。

## 用法

| 命令 | 作用 |
| --- | --- |
| `node tools/arch-patrol.mjs` | 中文表格摘要 + 插件矩阵 |
| `--json` / `--out <文件>` | 打印 / 写出完整 JSON (每项带 `value`, 一句 `how`, 多数带 `items` 文件:行明细) |
| `--diff <旧 json>` | 现在的数对上一轮: 每项 改前 → 改后, 按指标方向标 变好 / 变差 |
| `--root <目录>` | 扫别的副本 (默认当前目录) |
| `--self-test` | 每条规则一个小样本断言 (`tools/arch-patrol/selftest.mjs`) |

JSON 顶层: `meta` (`schema: 4`, 生成时间, git HEAD, 列文件方式), `metrics` (分组固定), `notes` (算不出的项写原因, 该项为 `null`)。文件列表用 `git ls-files --cached --others --exclude-standard`, 拿不到时遍历目录, 都跳过 `node_modules` `dist`; "产品代码" 不含测试, 自测, mock, harness 与生成物 (`.gen.` 等, 是别处的副本, #1911)。

## 指标与测法

| 字段 | 含义 | 测法 (完整一句见 JSON 的 `how`) |
| --- | --- | --- |
| `agent.productBranches` | 按产品 / 模型 / 公司写死的分支 | src 去注释后按行数 `sessionViaOf(` `harkClassOf(` `isManual(` `MANUAL_PRODUCTS` `origin` 与 `"hark"` `hark_forbidden` `^hark_` 与 `via` 和 manual/gateway 比较; `kind` `product` `instance` `brand` 与协议产品表里的名字比较 (`byName`); 安卓 proto/main/pages 的同类写法 (`android`); 去掉定义行, import 与生成物 (三项 agent 指标都不扫 `.gen.`) |
| `agent.kindBranches` | 按 Agent 种类写死的分支 | TS `(kind\|k) === "local\|cloud-user\|cloud-poll"` (种类名写左边也算), 同文件里存了种类名的常量参与比较 (`const BRIDGE_KIND = "cloud-user"; g.kind === BRIDGE_KIND`, 单列 `viaAlias`, #1144) 与 `family ===` (只认看得到种类的文件, 不与上项重复); 安卓 main/java 的 `AgentKind.X` 与 `family == AgentFamily.` |
| `agent.adapterRegistry` | 按产品多态的 adapter | `AgentAdapter` 接口 / 实现类 / `abstract class *Agent*` 个数 |
| `aop.points` `aop.contracted` | 切点总数, 带协议契约的数与比例 | 协议 `AOP_POINTS`, 服务端 `GrantPoints`, CLI `POINT_*` 取并集; 契约 = 在 `AOP_POINTS` (含按域拆出的 `protocol/src/v1/aop-points-*.ts` 块) |
| `aop.runCalls` | 通用切面运行时的调用 | `aop.run(` 次数 (#1168 起服务端切点全部经 `aop.run`) |
| `aop.coreMigrated` | 设计核心切点迁了几个 | `aop.md` 第 4 节 期 P1-P4 的切点 + 第 8 节 P1-P4 的 `ui.*`, 在 src 以字符串出现算已迁 |
| `aop.ratchetDirect` | 棘轮记的直调总数 | `tools/aop-ratchet.json` 的 `calls` 求和 |
| `poll.cliWaitOps` | Agent 等待类轮询与 CLI 回退轮询 | ops 表 `COST_POLL` 的 op + 定义文件外复用 `waitReply` + `viaPoll` / `startPolling` 回退函数 |
| `poll.web` | Web 网络轮询点 (附间隔) | 取数的 `setInterval` (不算时钟重画, 心跳) + `timer = setTimeout(pull…)` 自循环 (不算防抖); 间隔常量解析成毫秒, 另记 <30 秒的个数 |
| `poll.android` | 安卓轮询 (粗计) | main 与 pages 下 `delay(` 参数含 POLL / REFRESH_MS / WATCH_MS / SAFETY_ / `every *` |
| `poll.pluginEverySec` | 插件界面定时重取 | server/src 的 `everySec:` (不算 SDK 定义) |
| `poll.serverAlarmUpstream` | 服务端盯上游 | `*_POLL_MS` `*_EVERY_MS` `TIMER_*FOLLOW*` 常量 + wrangler `crons` |
| `routes.broken` 的 `relay` | hxoad 读副本的调用 (#1911) | CLI 发给 hxoad 的 `/api/v1/...`, 对得上协议 `CTX_RELAY_*` (`/v1/aioa` 换成 `/api/v1`) 的单列 `relay`, 不计入断链 |
| `routes.dead` 的 `external` | 仓外入口 | `routes.mjs` 的 `EXTERNAL`: 线上计量有调用而调用方在仓外 (curl, 旧版客户端, 服务端内部改写路径), 每条写出处与日期; 安卓 `listOf(API) + segs` 包装, 全限定对象常量, `"/$X/..?q"` 字面量算调用方 |
| `routes.*` | 路由可达性 | 移植自 `routes-audit.py`: 路由表 × 五端 (web, android, cli, tools, agent 文档) 模板匹配; `dead` 去掉写死分发入口与人工核过的漏判, `e2eOnly` 只有 `tools/e2e-*`, `broken` 调用方有服务端无, `mechanisms` 自编正则的助手 + 手写分发, `twins` ctx 与群侧同后缀成对; `agentNotRunOp` (#1168 第 2 块) Agent 专用路由 (`/ctx/` `/chat-agent/`) 里对得上 `ops-agent.ts` 某行 http, 条目却没带 op id 或仓里没有 `runOp` 的条数 (`tools/arch-patrol/routes-op.mjs`) |
| `docs.apiStale` | 文档写了服务端没有的接口 | 讲现状的文档 (docs/api, features, deploy, client, agent 指引, skills, 插件与提示词 md; 不含 docs/design 与 docs/process) 里写成 `方法 /api/...` 的, 服务端没有同方法同路径的路由; 占位 `{x}` `{中文}` `<x>`, 查询参数 `[?a=1]`, 可选段 `[/{id}]` 与末尾 `/...` 前缀都认; 标题含 "未实现" 或 "草案" 的小节不算; 开头有 `<!-- arch-patrol: upstream -->` 的上游接口文档不判 (`tools/arch-patrol/docs.mjs`) |
| `docs.apiUndocumented` | 没有任何文档提到的接口 | 服务端 `/api` 路由 (不含 WS 升级) 在上面这些文档里一次都没被提到: 完整路径, docs/api 里省前缀的反引号短路径, 以及接着上一个完整路径写的 `.../x` 简写都算提到 |
| `dup.cliWebSockets` | CLI 各写一套长连 | `cli/src` 含 `new WebSocket(` 的文件 |
| `dup.legacyFiles` | 旧协议与一次性迁移 | src 下文件名含 legacy / compat / migrate |
| `dup.pathConstCopies` | 手抄路径常量 | CLI 解析为 `/api` 的常量 + 安卓 `const val X = "api/v1…"`; 另记同协议值与安卓内部重复 |
| `dup.pragmaTableInfo` | 加列惯用法 | server/src 含 `pragma_table_info` 的行 |
| `dup.kernelPluginIdFiles` | 内核点名插件 | 引用协议 `*PLUGIN*` id 常量的 server/src 文件, 排除插件自有目录 |
| `size.over500` `size.near500` | 规范 4.1 行数 | 代码文件换行数 >500 / 451-500; 门禁 `tools/check-lines.mjs` 同口径, >500 按文件棘轮, 451-500 的个数记 `lines-ratchet.json` 的 `near` 只减不增 (#1911) |
| `plugins.matrix` | 官方插件逐个 | views 数, 客户端点名文件数, 专属界面目录文件数, everySec, `INSERT OR REPLACE`, 共享, CLI, 清单 actions |

## schema 变更

- schema 4 (#1144 接口面, 2026-12-27): `agent.productBranches` 多认两类, 分别记 `byName` 与 `android`: TS 里 `kind` `product` `instance` `brand` 与协议产品表 (`CTX_PRODUCTS` `CLOUD_PRODUCTS` `AG_INSTANCE_KINDS`, 不含 other custom) 里的名字直接比较; 安卓 proto/main/pages 的 `MANUAL_PRODUCTS` `isManual(` `manual(p)` `"hark_` `hark_forbidden` `ORIGIN_HARK` 与 `== "hark"` (安卓适配器子类 `: AgentAdapter()` 所在文件单列 `inAdapters`)。`agent.adapterRegistry` 多一个 `android` (安卓 `open class AgentAdapter` 与子类个数), `value` 仍只数 TS。
- schema 3 (#1144 文档面, 2026-12-27): 加 `docs` 组 (`apiStale` `apiUndocumented`); `routes.total` 多认公开入口表 `PUBLIC_ROUTES` 里的 `GET /github/tracked` (写死分发 14 → 15 条), 路径常量认 `export const A = B;` 别名 (原来解析不出的 `PATH_CLOUD_AGENT_ACCOUNT_PROJECTS` 现在能解析)。

## 每轮怎么比

1. 改动前: `node tools/arch-patrol.mjs --out patrol-<轮次>.json`, 把这份 JSON 附在规划评论或 PR 里 (不进仓库)。
2. 改完: `node tools/arch-patrol.mjs --diff patrol-<轮次>.json`, 把对比表贴进 PR 的验证证据; 下一轮再 `--out` 一份新的。
3. 改了某条规则 (数字会因规则跳变): 同一个 PR 升 `meta.schema`, 并在 PR 里写清哪项怎么变; 旧 JSON 只和同 schema 的比。

## 为什么不做门禁

- 规则是静态启发式 (按行, 按名字), 有误报漏报; 当门禁会逼人绕规则而不是改架构, 拦截已有 `check-aop` 棘轮与 `ixd-gate` 负责。
- 很多指标的方向要看上下文 (路由总数, 切点总数), 只有人能判断变化是不是变好。
- 所以它永远退出 0, 只出数; 某项算不出给 `null` 并在 `notes` 写原因, 不让一项坏掉拖垮整份。

CI 建议 (未改 workflow): 在已有 CI 里加一步 `node tools/arch-patrol.mjs --out arch-patrol.json` 并上传为 artifact, 方便 PR 下载两份做 `--diff`。
