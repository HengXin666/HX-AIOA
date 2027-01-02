# 插件体系重新设计 (D 方案) 定稿 v1

讨论记录见 issue [#99](https://github.com/HengXin666/HX-AIOA/issues/99)。本文是定稿, 写插件和实现都以本文为准; 有改动先改本文。

![定稿 v1](plugin-arch/7-v1.png)

## 1. 结论一览

| 问题 | 定稿 |
| --- | --- |
| 方案 | D: Hub 内的运行时内核 (服务 + 事件 + 可撤销注册) + 清单在运行时强制 |
| 谁决定能用什么 | 管理员白名单 (全局, 多管理员取并集), 每个插件在白名单里**只有一个版本** |
| 谁决定装什么 | 每个账号从白名单里自己启用, 瞬间生效, 不部署 |
| 启用状态放哪 | 主 Hub 内存 `Map<账号, Set<插件>>`, Hub 唤醒时从 SQLite 读一次; 判断 0 次查库, 0 次额外 DO 请求 |
| 依赖求解 | v1 不做 PubGrub: 白名单每个插件只有一个版本, 只检查 `engines` 与 `requires` 是否被满足 |
| 服务端代码 | L2a: 白名单里的代码编进部署, 账号开关; 第三方源不能带服务端代码, 逻辑走 L3 Agent; 主人私有源的服务端插件构建时编入部署 (#207); Dynamic Workers (L2b) 不进 v1 |
| 安卓 "改一切" 的边界 | 主题 token + 服务端驱动 UI (工作台 schema) + WebView 插槽; WebView 插槽要单独权限 `ui.webview` (Web 已做: 插件自带前端 #2624, `docs/design/plugin-frontend.md`; 安卓跟进) |
| `single` 扩展点冲突 | 不搞 "后装覆盖": 放进白名单时 CI 报冲突, 管理员指定默认提供者; 账号可在白名单里的提供者之间改选 |
| 插件 id | `<GitHub 登录名小写>.<名字>`, 例 `hengxin666.notes`; 市场 PR 作者必须等于该登录名, CI 校验 (维护者除外); 现有 `todo` 已迁为 `hengxin666.todo` (#101), 旧 id 只作路径别名 |
| 信任模型 | 官方市场 (仓库 PR + CI + 管理员放行) 之外, 管理员可在运行时加第三方源, 主人可加私有源 (#118, 见下文 "实现状态 (市场源)"); 每个插件仍要管理员逐个放行; 本地开发插件只能在管理员自己的账号开 "开发模式", 只允许 L0 / L1 / L3; 管理员也可以不建源导入单个插件 (#118 第 3 步), 存进 "本地导入" 源, 同样逐个放行 |
| 事件总线 | 只在 Hub 内存分发, 至多一次, 不落库; 要可靠就由插件自己写 `pdata` |
| 版本支持窗口 | 最近 2 个协议大版本 |
| 版本兼容 | 启动不等更新; 握手三档 (兼容 / 建议更新 / 低于底线), 低于底线只灰掉新功能; 只有安全漏洞才完全拒绝 |

## 2. 清单 `plugin.json` v2

在现有字段 (`id name summary version icon tags author readme prompt group agent space`) 上**只加不改**, 旧清单按 `api: "1"` 理解, 照常能用。

```jsonc
{
  "id": "hengxin666.todo",
  "version": "2.0.0",
  "api": "2",                                   // 清单 schema 版本
  "engines": { "aioa": "^2" },                  // 需要的宿主协议大版本 (当前 PROTOCOL_VERSION = 2)
  "requires": { "service:chat.messages": "^1" },
  "optional": { "service:calendar.events": "^1" },
  "provides": { "service:todo.items": "1.0.0" },
  "contributes": {
    "commands":   [{ "id": "hengxin666.todo.add", "title": "加待办" }],
    "widgets":    [{ "id": "hengxin666.todo.list", "schema": "widgets/list.json" }],
    "settings":   [{ "id": "hengxin666.todo.remind", "type": "boolean", "default": true }],
    "collections":[{ "name": "items", "schema": "data/items.json", "index": ["state"] }],
    "push.route": [{ "id": "hengxin666.todo.due", "writes": ["route"] }]
  },
  "permissions": ["data:own", "push:send"],     // 见第 6 节
  "budget": { "cron": "0 * * * *", "agentPoll": 0 } // 见第 7 节, 市场 CI 累加; 界面确要定时重取再加 "viewPoll": { "everySec": 60, "why": "..." }
}
```

扩展点基数沿用 issue 正文 4.2 (`single` / `multiple` / `layered` / `pipeline`)。命名空间: 所有 id, 设置键, 集合名都以插件 id 开头, 撞名 = 冲突, CI 拒绝。

## 实现状态

接口见 `docs/api/plugins.md`。

| 项 | 状态 |
| --- | --- |
| P1 清单 v2, 校验, 静态冲突检测, 市场 CI 与预算 | 已实现 |
| P2 白名单, 账号启用 (内存 Set), 单选改选, `plugin_update` 推送 | 已实现; 安装期间被撤销会回滚, 未做通用安装锁 |
| P3 pdata (乐观锁, 墓碑, 增量, 配额, 批量写) | 已实现; rev 由最大 rev 推出, 只在清除时记下限, 每次写入不多写计数行 |
| P4 Agent 长连收到更新秒级醒来 | 已实现 (`hxaioa watch --once`) |
| P5 扩展点注册表, 服务, 事件总线, 可撤销注册 | 已实现; 每个扩展点有契约测试 (`server/test/plugin-ext-contract.test.ts`, 新加扩展点不补测试会失败, 测的是内核的校验与裁决); 客户端读生效贡献走 `GET /plugin-contrib/{point}`。主题: 默认主题内置, 主题插件 (`core.theme.base` 的 light / dark 颜色令牌) 可整套覆盖, 安卓与 Web 已接; `push.route` / `message.beforeSend` / `core.push.transport` 自 #176 接进消息流水线, 由服务端插件执行, 见下文 "实现状态 (#176)" |
| 现有两个插件迁移 | 待办 #101 已实现: `todo` → `hengxin666.todo` (api 2, 数据在 pdata 的 `items`), 旧 id 作别名, 群与工作台沿用 `plugin-todo`; 一次性迁移在 Hub 唤醒时一个事务里做完, 旧待办接口转发到 pdata 保留一个大版本; 旧接口按调用者账号判断启用。GitHub 接入 #102 已实现: 内置插件 `hengxin666.github`, 清单 `agent` 可选, 主人启用状态门控接口 / webhook / cron (内存判断), 停用 `purge` 清 `gh_*` 表, 升级迁移为主人启用; 安卓按启用状态显示入口, 收 `plugin_update` 刷新。合并主线后第三个: GitHub 授权 (旧 base 插件 `gh`, 主线 #98) 迁为无 Agent 内置插件 `hengxin666.gh`, 提供 `service:gh.issues`, 待办清单 `optional` 声明它; 待办 pdata 行补上主线的 repo / issue / parent / gh / doneAt 与 hold 状态 |
| 客户端处理 `plugin_update` / `pdata_sync` 自动刷新 | 安卓: 待办组件按 `pdata_sync` 增量刷新, 停用或撤销待办清空本地副本; 插件市场与详情收到 `plugin_update` 重拉; GitHub 入口按启用显示。Web: 市场页按 `plugin_update` 重拉, 待办按 `pdata_sync` 增量; #176 起命令, 设置, 主题, 聊天呈现也按 `plugin_update` 重拉 `/plugin-contrib` |
| 管理员 (admin 子号) 的市场列表与安装, 账号启用界面 | 安卓已做: 主人与子号都能看市场; 管理员放行 / 撤销 (高危权限单独确认); 每个账号自己启用 (高危权限单独确认), 单选改选; 安装 Agent 只有主人 (群与 Agent 归主人) |
| L2a 服务端插件代码, 握手三档, 支持窗口, 开发模式 | 已实现: 清单 `server: true` + `L2A_PLUGINS` 登记, 代码经 `defineServerPlugin` 写在插件自己的目录并在 `server/src/plugins/registry.ts` 登记一行 (#176; 私有源的由 `pnpm run gen:private` 生成登记, #207), 放行没部署的返回 `plugin_needs_deploy` (白名单变化不触发部署, 新代码走 PR + 部署, 与第 4 节一致); 握手 `pv` 与 `welcome.compat` 四档, 窗口 2 个大版本; 开发模式 `/plugin-dev` (只 L0 / L1 / L3, 只开发者自己可见)。详见 `docs/api/plugins.md` |

### 实现状态 (市场源)

#118 的三步都已实现。接口见 `docs/api/plugins.md` 的 "市场源" 与 "导入单个插件" 两节。

| 项 | 实现 | 代码 |
| --- | --- | --- |
| 第三方源 | 管理员经 `POST /api/v1/plugin-sources` 贴仓库链接添加 (不是部署配置, 最多 10 个); 官方源在前, 同 id 以先出现的源为准; 第三方 id 要写成 `<作者>.<名字>`, 不能用 `hengxin666.*`, 旧 id 别名或已部署的服务端插件 id, 清单不能写 `"server": true` (放行时 400); 放行核对 `digest`, 记下来源; 模板 `templates/plugin-index` | `server/src/plugins/market.ts` (`addSource`, `entryBad`, `check`), `server/src/plugins/api-sources.ts` |
| 主人私有源 | 公开读 404 时用主人的 GitHub 授权再读, 记为 `private: true`, 只有主人能加, 放行, 撤销, 移除; 可接手官方命名空间与已部署的服务端插件 (#124 换源迁移); 放行后按账号独享 (#200); 服务端代码构建时编入部署 (#207, `docs/design/private-plugins.md`); 主人的私有源是 `HengXin666/aioa-private-plugins` | `market.ts`, `server/src/plugins/allow-apply.ts`, `tools/private-plugins.ts` |
| 始终信任 | 主人可信任单个插件 (#202) 或整个源 (#203): 已放行过的插件出新版且不提权时自动放行 | `server/src/plugins/trust.ts` |
| 导入单个插件 | 管理员经 `POST /api/v1/plugin-imports` 粘贴清单 + 提示词或给插件目录链接, 存成 "本地导入" 源 (`local: true`, 排在最后) 的正式版本; 约束同第三方源, 不占别的源与开发插件的 id; 同 id 升版本再导入即更新; 与开发模式的区别: 开发模式只对开发者本人, 改了立刻生效 | `server/src/plugins/market-import.ts`, `import-store.ts`, `market.ts` (`local`, `localFile`) |

### 实现状态 (#176)

#176 把 P5 与 L2a 里 "只有类型" 的部分接上了运行时。写插件的流程, 选层与审查清单见 skill `.agents/skills/hx-aioa-plugin/`, 接口见 `docs/api/plugins.md`。

| 项 | 补齐了什么 | 代码 |
| --- | --- | --- |
| 服务端插件 SDK | `defineServerPlugin` + `PluginHost`: 宿主统一装配路由, 定时, webhook, 服务, 事件, pipeline 与推送通道; 内核其它文件不点名具体插件, 新插件只加自己的目录, `L2A_PLUGINS` 与登记表各一行; 待办, GitHub 接入, GitHub 授权, hxoa 接入迁到 SDK, 接口与行为不变 | `server/src/plugins/sdk/`, `server/src/plugins/registry.ts` |
| 门控 | 统一在路由层, `owner` / `account` / `none` 三种, 没启用 404 且不进处理函数; 插件没启用时不建服务 (懒创建); 主人 id 缓存, 门控 0 次查库 | `sdk/host.ts`, `sdk/gate.ts` |
| `net:` 权限 | 运行时约束出网: 插件只经 `ctx.fetch` (或在 `create` 里换上的模块级出网口) 出网, 没声明的主机拒绝; GitHub 授权补声明 `net:github.com` (2.3.0) | `sdk/net.ts`, `sdk/fetcher.ts` |
| 服务表与依赖 | 账号层面检查 `requires`: 启用缺提供者, 停用断依赖都返回 409 `plugin_needs_deps`, 不连带开关; `core.l2a.service` / `grants` 按账号选提供者 | `sdk/host.ts` (`unmet` / `dependents`), `api-allow.ts` |
| 事件总线 | 服务端插件经清单 `listens` 接收, 分发按当前白名单快照判 (换版本去掉声明即收不到); 内核事件 `core.message`, `core.plugin.enabled`, `core.plugin.disabled` | `kernel.ts`, `sdk/host.ts` |
| pipeline 与推送通道 | `message.beforeSend`, `push.route`, `core.push.transport` 接进消息流水线; 只收清单 `writes` 声明的字段, 按主人的启用与改选执行 | `sdk/pipeline-ext.ts`, `server/src/pipeline.ts` |
| 客户端扩展点 | `settings`: 账号覆盖清单默认值, `/api/v1/plugin-settings/{id}`, 服务端插件经 `ctx.settings` 读; `commands` 的 `run` (api 经服务端代理只落在插件自己的接口, open, send; 不写是客户端手写命令); 带 `panel` 的 `widgets` 在有账号启用后落成插件空间 `widgets:<id>` (#200 起只列给启用了的账号), 只进插件空间不进总览; `core.chat.renderer` 字段枚举; Web 自 web-185 接上命令, 设置, 主题, 聊天呈现, 安卓自 android-167 接上命令, 设置, 聊天呈现 (主题自 android-125) | `settings.ts`, `api-settings.ts`, `widgets.ts`, `client/web/src/core/plugin-ext.ts` |
| 性能 | 白名单冲突检查结果缓存到白名单变化; 60 个插件同时注册时门控, pipeline, 事件分发 0 次查库并有单次开销上限 | `kernel.ts` (`check`), `server/test/plugin-sdk-scale.test.ts` |

#176 收尾又补上: 待办的存储与提醒搬进待办插件自己的服务 (内核 Core 不再有 todos / remind), 群删除与 pdata 写入走内核事件 (`core.chat.deleted`, `core.pdata.changed`) 由插件订阅, 通用 pdata 接口的待办特例改成插件声明的 `PDataHooks`, 闹钟与启动钩子 (`timer`, `boot`), 出网逐跳检查重定向且本机地址也要声明, 主人停用部署级提供者时检查所有账号的依赖方 (#200 起没有部署级提供者, 依赖都按账号自己的启用算), 设置有缓存且改了会推送。

仍未做 (不在 #176): 通用安装锁与安装事务, 插件自定义扩展点, `optional` 的条件激活, 事件 schema 版本, 每插件熔断与 CPU 计量, pdata 每日写入配额, 客户端把插件代码加载进宿主页面 (`ui.webview` 插槽 Web 已做: 插件自带前端 #2624, 整页插槽里的沙箱 iframe, `docs/design/plugin-frontend.md`; 安卓跟进), `push:send` 的执行点, 对提供者跑的一致性测试 (现有契约测试测的是内核)。

## 3. 运行时 (主 Hub 内)

- 内核三件事: 服务表 (`provides` / `requires`), 事件总线 (`emits` / `listens`), 可撤销注册 (每次注册返回一个撤销句柄, 卸载 = 按插件撤销全部)。
- 请求进 Hub 后: 解析出账号 → 查内存 Set → 未启用直接 404 (界面不展示), 启用则交给插件。
- 安装 / 卸载 / 升级: 目标是每账号一把锁, 一次 `transactionSync` 写完 (启用记录, 设置默认值, 集合迁移), 失败整体回滚。v1 现状 (与上表 P2 一致): 没有通用安装锁也没有包成一个事务; 安装与升级在等待 (拉市场, 下发工作台) 之后复查插件是否被撤销或换了版本, 是就撤掉已写的部分并返回 409 (`server/src/plugins/update.ts`); 设置默认值不落库, 读时由清单合并。
- 变化推送: Hub 改完内存后经 WebSocket 推 `plugin_update` (只推给该账号的界面连接与 Agent 长连, 不推安卓后台连接)。

## 4. 热加载

| 层 | 内容 | 生效方式 |
| --- | --- | --- |
| L0 声明 | 提示词, 布局, 主题 token, 文案, 集合 schema | 宿主解释, 收到 `plugin_update` 即生效 |
| L1 客户端 | 设计: Web 动态 `import()`; 安卓服务端驱动 UI。v1 现状: 两端都不把插件代码加载进宿主, 只按 `/plugin-contrib` 渲染声明 (命令, 设置, 主题, 聊天呈现), 带 `panel` 的组件落成插件空间走工作台渲染; Web 自 web-1312 起整页插槽可画插件自带前端 (`contributes.frontends`, 沙箱 iframe, #2624, 已做) | 同上, 拉取失败当没有贡献 |
| L2a 服务端 | 白名单代码编进部署 | 代码变化走 PR 合进主仓再部署; 白名单变化不触发部署, 只能放行这次部署里有的 (否则 `plugin_needs_deploy`); 账号开关不部署 |
| L3 Agent | 插件逻辑跑在用户的 Agent 上 | Agent 长连收到带 `guide` 的 `plugin_update`, `hxaioa watch` 立即提示重拉 (`--once` 时立即醒来), 不再等每天一次 |

## 5. 数据 `pdata`

- 一张表 `pdata(acct, plugin, coll, id, ver, updated, deleted, body)`, 主键 `(acct, plugin, coll, id)`。
- 写入带读到的 `ver`, 不匹配返回 409; 删除写墓碑; 客户端按 `since` 增量同步。
- 只持久化真正的数据; 配额按 (账号, 插件) 计。实际表结构 (另有 `rev` 列与索引 `pdata_coll_rev`), 每次写入的读写行与额度对照见 [plugin-storage.md](plugin-storage.md)。
- 现有 `todo` 表一次性迁移成 `hengxin666.todo` 的 `items` 集合 (#101): 账号 = 主人, id = `<群>:<待办 id>`, 保留原 `updated`; 和改 id 一起在 `transactionSync` 里做, 做完删表并打标记, 重复跑不重复写。

## 6. 权限

`data:own` (自己的集合), `data:read:<插件>.<集合>` (读别人公开的集合, 需用户授权), `push:send`, `net:<域名>` (只对 L2a), `ui.webview`, `core.replace` (替换 `single` 核心扩展点)。后三项是高危, 单独确认。

## 7. 请求预算

所有 HTTP 请求都经 Worker 转发到同一个 Hub DO, 每个请求 = 1 次 Worker 请求 + 1 次 DO 请求; WebSocket 入站消息, cron, RPC 也算 DO 请求。免费额度两者都是每天 10 万 (UTC 0 点重置)。

- 不新增 DO 跳转, 不为插件单独建 DO, 插件不加定时拉取, 变化一律推送。
- 插件 Agent 默认用长连 (`hxaioa watch`), `agent.interval` 只作退路; 退路间隔不小于 60 秒 (20 秒一次一天就是 4,320 次)。
- 插件 Agent 的名字取 `agent.name`, 守同群不重名 (#586, #598): 安装时与群里已有的 Agent (含覆盖本群的外接令牌) 重名就加序号 (早报 2), 超过 32 字 (`AGENT_NAME_MAX`) 就截短, 规则同 `defaultAgentName`; 不回 409, 因为用户装插件时改不了名。清单校验不限长度, 只拒收空白名; 安装取名时去首尾空白。
- `budget` 声明 cron 与预计拉取; 市场 CI 按白名单累加估算每天请求, 超过 5 万 (额度一半) 不让进白名单。
- 插件界面 (#1189, 主人原话 "非轮询的(节约 cf 额度)"): 数据变了由服务端推 `pdata_sync`, 界面写 `refresh: { data: true }` 重取; 按时刻推进的 (如地铁到站) 用 `Timers` 在下一个变化时刻推一次, 不开固定周期。界面的 `refresh.everySec` 只有清单声明 `budget.viewPoll: { everySec, why }` 才生效, 宿主取声明与界面值较慢的; 没声明就丢掉并在服务端日志记一行告警。`why` 写推送为什么做不到 (如上游没有推送接口)。市场插件 `everySec` 不小于 60 秒 (`OFFICIAL_MIN_VIEW_POLL_S`, `tools/check-plugins.ts` 拦), 每天估算按界面可见一小时计 `ceil(3600 / everySec)`。随部署的内核视图在代码清单里同样声明 (如 hxoa 活动页只在 hxoad 没开推送时每 5 秒重取)。

## 8. 实施顺序

| 步 | 内容 | 完成标准 |
| --- | --- | --- |
| P1 | 清单 v2 类型与校验 (protocol), 旧清单兼容; 市场 CI 校验命名空间与冲突 | `pnpm run typecheck`; 旧 `todo` 清单校验通过 |
| P2 | 白名单 + 账号启用 (Hub 内存 Set, 安装锁与事务, `plugin_update` 推送) | e2e: 启用后立刻可用, 停用后立刻 404, 不部署 |
| P3 | `pdata` 通用数据层 + 增量同步; `todo` 迁移 | e2e: 409, 墓碑, since 同步 |
| P4 | Agent 长连收 `plugin_update` 立即换指令; 插件 Agent 改为默认长连 | 改提示词后 Agent 秒级生效, 不用重启 |
| P5 | 扩展点注册表, 核心功能逐个改为内置插件 (主题, 工作台组件, 推送路由先行) | 每个扩展点有契约测试 |

## 附: 选型过程

![最终方案](plugin-arch/6-final.png)

![服务端代码两条路](plugin-arch/4-server-code.png)

![版本兼容](plugin-arch/5-compat.png)

![四个方案](plugin-arch/1-options.png)

![评分矩阵](plugin-arch/2-matrix.png)

![D 方案流程](plugin-arch/3-plan-d.png)
