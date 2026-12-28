# 服务端插件 SDK (L2a)

真源: `server/src/plugins/sdk/types.ts` (`defineServerPlugin`, `ServerPluginDef`, `PluginContext`), `sdk/host.ts` (`PluginHost`, 装配与执行), `sdk/net.ts` (出网约束), `sdk/gate.ts` (停用即 404), `sdk/pipeline-ext.ts` (接进消息流水线), `sdk/attach.ts` (Hub 构造时挂上), 登记表 `server/src/plugins/registry.ts`。现有示例: `server/src/plugins/todo-plugin.ts` (pdata), `server/src/gh/plugin.ts` 与 `server/src/hxoa/plugin.ts` (表带账号列, 每个账号一份服务), `server/src/github/plugin.ts` (每个账号一套表与 KV 键)。

代码编进部署, 跑在唯一的 Hub DO 里, 所有账号共享它的 CPU; 一个插件死循环会拖垮所有人。只有合进主仓的受信代码能走这层。

## defineServerPlugin 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 与清单 id, `L2A_PLUGINS` 里的常量一致 |
| `manifest` | 否 | 随部署打包的清单 (`import manifest from "../../../plugins/<id>/plugin.json"`); 出网权限取它与白名单快照的并集, 单测用它核对声明。清单在私有源的插件 (如 hxoa) 不打包 |
| `create(ctx)` | 是 | 返回服务实例 `S`; 第一次用到才调用 (懒创建), 同一个 Hub 只建一次; 没启用的插件唤醒时零开销。不在这里建表 (#1751) |
| `schema(ctx, svc)` | 有表就要 | 建表, 建索引, 补列, 删旧表 (#1751): Hub 唤醒的 init 里对有账号启用的插件调一次, 结构变更第一次执行只在这里, 请求与插件入口里不许有; 表在服务类构造里建的写 `schema: (_ctx, svc) => void svc()` |
| `routes(ctx)` | 否 | 返回 `PluginRoute[]` (`route(方法, 路径, 权限, handler)` 加可选 `gate`); 宿主统一包门控 |
| `cron.halfHourly` / `cron.daily` | 否 | `(svc, ctx) => 结果`; 每 30 分钟一次的 RPC 与每天一次里跑, 有账号启用时才调; 函数里只处理 `ctx.core().l2a.users(id)` 里的账号, 没配置的账号直接跳过 (不读不写); 抛错只记日志, 不影响别的插件; 返回非空值会汇总进 RPC 结果 |
| `hooks[adapter]` | 否 | `{ owns?, on(svc, body, headers, ctx) }`; webhook 入库前调用, 插件自己按账号分发 (只发给启用了且关心这条事件的账号)。`owns: true` 表示独占这个 adapter, 没有任何账号启用时整个 adapter 返回 404 且不入库 |
| `provides[service]` | 否 | `(svc, uid) => 实现`; 清单 `provides` 里每个服务各一个; 内核按账号选出提供者后调用, 实现只碰 `uid` 这个账号的数据 (如 gh 给的是这个账号自己的令牌) |
| `listens[event]` | 否 | `(svc, uid, payload, from) => void`; 清单 `listens` 里声明的才会收到 |
| `pipes[贡献 id]` | 否 | `(svc, value, uid) => 新值 / null / undefined`; 对应清单 `push.route` / `message.beforeSend` 的贡献 |
| `transports[贡献 id]` | 否 | `(svc, job) => Promise<boolean>`; 对应清单 `core.push.transport` 的贡献 |
| `changed(svc, uid, change, ctx)` | 否 | 自己的白名单, 启用或设置变了 (allowed / updated / revoked / enabled / disabled; 改设置也发 updated) 后调用; 生命周期钩子, 不经事件总线, 可以借它失效缓存 |
| `boot(svc, ctx)` | 否 | Hub 每次唤醒后跑一次 (会建服务), 只给启动时要排程的插件 (如待办重排到点提醒) |
| `timer` | 否 | `{ names, soft?, fire(svc, 名字, ctx) }`; 用 `ctx.timers` 排的 Hub 闹钟, 名字在 `names` 里或以 `名字:` 开头的到点交给它; `soft` 里的名字只记内存不写定时表, 实例回收后闹钟到点探一次, 插件按源头推导到期任务 (#1367) |
| `aspects` / `aspectMeta` | 否 | 切面 (#1168): 按协议 `AOP_POINTS` 的切点挂, 经 `aop.run` 组链; `aspectMeta` 声明 `mode` / `writes` / `before` / `after` / `reach`, 不写按 `around` 且可改全部非 `ctx` 字段 (见 `SKILL.md` 硬规则) |
| `actions[短名]` | 否 | `(svc, uid, args, req, ctx) => JSON 结果`; 清单 `contributes.actions` 里不写 `call` 的动作 (#1170), 出错抛 `ApiFail` |
| `pdata` | 否 | 自己 pdata 集合在通用 `/pdata` 接口上的附加规则: `channelOf` (按群限制: 群 Agent 的 key 只碰白名单里的群, 子号只碰看得到的群), `check` (取值校验), `fix` (写入前规范化服务端维护的字段), `touched` (主人的数据改了之后, 如通知旧客户端), `at` (`{ v, of(coll, item) }`, 行的到点时刻, 内核写入时记进 `pdata_at`, 用 `core.pdata.due` 按时刻取, 不扫整表; 规则改了加 `v`); 见 `server/src/plugins/todo-plugin.ts` |
| `shares` | 否 | 清单 `shares` 声明的资源的实现 (#204): `list(svc, owner, type)` 列所有者的资源 `[{ rid, title }]`, `title(svc, owner, type, rid)` 取标题, 资源没了返回 `null`; 不写就不能共享。成员经 pdata 读写所有者那份还要在 `pdata` 里给 `shareOf(body)` (行属于哪个资源) 与可选的 `shareWrite` (附加写规则), 见 `server/src/plugins/todo-plugin.ts` |
| `purge(svc, uid, ctx)` | 否 | 某个账号停用带 `?purge=1` 时清这个账号的数据, 返回删掉的行数 |

插件界面 (#209): `views: { [清单 views 的 id]: { render, act, calls } }`, 用 `@hx-aioa/server/sdk` 的 `ui` 拼 `PluginView`; render 只读本账号数据, 不要在里面出网; act 抛 `ApiFail` 给出中文报错, 回 `{ view?, toast? }`。细节见 `ext-points.md` 的 views 一节。

动作契约 (#2272): 写了 `act` 就必须写 `calls`, 列出这个界面的按钮会发, act 会接的全部动作名, 类型上二者同有同无; 宿主只把 `calls` 里有的动作交给 act, 别的一律回 400 `这个按钮的动作没有实现: <call>`, 不再静默重画。
- 写全名, 或以 `*` 结尾认一族前缀 (如 `"ep.*"` 认 `ep.mark` `ep.upto`, 不认 `ep` 本身); 单独一个 `*` 不算, 不许全收。
- 最好引用 act 分支用的同一组常量 (`Object.values(CALL)`, `[CALL_SYNC]`), 改一处两边一起变。
- 只当菜单外壳, 自己的 call 从不发出的动作不用列; 手机感知这类不经按钮但走同一接口的动作 (如地铁的 `METRO_SENSE_CALL`) 要列。
- 不写 act 的界面收到任何动作都回 400。
- 判定函数 `viewCallDeclared(calls, call)` 从 `@hx-aioa/server/sdk` 导出, 静态检查与单测照它判。

## 路由门控 gate

| gate | 判谁的启用 |
|---|---|
| 不写 / `account` | 调用者所属账号: 主人与子号是自己, key 归建它的账号 (`server/src/plugins/who.ts` 的 `dataAcctOf`) |
| `none` | 宿主不拦, 插件自己判 (只用于兼容旧接口) |

#200 起所有插件按账号独享, 没有部署级 `scope`, 没有主人专属或子号只读。处理函数里取账号: 读写插件数据用 `dataAcctOf(core, who)` (key 用建它的账号的数据); 账号自己的配置接口 (令牌, 地址, 规则) 用 `personOf(core, who)`, 取不到 (是 key) 就 403。

没启用时返回 404 (当接口不存在), 并先读掉请求体; 处理函数不会被调用。门控只查内核内存 (主人 id 已缓存), 0 次查库。

## PluginContext

| 字段 | 说明 |
|---|---|
| `id` | 插件 id |
| `env` `sql` `storage` | Worker 环境变量, Hub 的 SQLite 与存储 |
| `core()` | 内核对象 (`kernel`, `users`, `pdata`, `spaces`, `l2a` 等); 发自己的事件用 `ctx.core().l2a.emit(ctx.id, uid, 事件, 数据)`; 处理函数 (hooks, listens, changed) 可以是 async, 宿主统一接住异常 |
| `fetch` | 按清单 `net:` 约束的 fetch, 没声明的主机直接拒绝 (`NetDenied`); 重定向由它逐跳跟 (最多 5 跳), 每跳都查主机; 本机地址也要声明 (`net:localhost`) |
| `timers` | Hub 共用闹钟 (`set(名字, 时刻)`, `clear(名字)`), 名字要登记在 `timer.names` |
| `table(name)` | 表名加前缀 `p_<id 里非字母数字换成 _>_<name>`, 自己的表一律用它命名 |
| `settings(uid)` | 这个账号在本插件 `settings` 上的取值 (已合并默认值, 有缓存, 改了自动失效); 每个账号各改各的 |
| `access(uid, type, rid, owner?)` | 共享 (#204): uid 对所有者那个资源的访问权 `owner` / `write` / `read` / `null`, 只查内存; 自己的路由读写别人的数据前必须先问它 |
| `shared(uid, type)` / `members(owner, type, rid)` | 共享给 uid 且已接受的资源 `[{ owner, rid, role }]`; 某资源的成员 (含待接受) |
| `dropResource(owner, type, rid)` | 插件删了资源时调, 内核清掉它的授权; 唯一的写方法, 没有 invite / notify |
| `service(uid, 名)` | 用别的插件提供的服务, 只能拿到自己清单 `requires` / `optional` 里声明过且版本满足的; 不要绕过它去 `core().l2a.get` 别的插件。提供方用 `provides` 只交出接口需要的几样 (如 gh 的 `GhIssues`), 不交整个服务实例 |

插件的底层模块 (不经 `ctx` 的函数) 要出网时, 用 `sdk/fetcher.ts` 的 `fetcher()` 建一个模块级出网口, 在 `create` 里 `use(ctx.fetch)` 换成受约束的 fetch, 见 `server/src/gh/net.ts` 与 `server/src/gh/plugin.ts`。不要在插件代码里直接调全局 `fetch`。

## 宿主还提供 (`core.l2a`)

- `get(id)`: 取服务实例 (懒创建); `on(id, uid?)`: 给了 uid 看这个账号, 不给看有没有任何账号启用; `users(id)`: 启用了的账号 (定时任务与 webhook 只处理这些)。
- `service<T>(uid, "service:x")`: 这个账号上某服务的实现; `grants(uid, plugin, "service:x")`: 该插件清单声明了要它且账号上有提供者。
- `unmet(uid, id)` / `dependents(uid, id)`: 启用前缺的服务, 停用后会断的插件, 见 `references/runtime.md`。
- `emit` / `publish`: 插件事件与内核事件。

## 按账号存数据 (#200)

- 新表带账号列 (`u TEXT NOT NULL`, 主键以它开头), 每个查询都带 `u = ?`; 或者像 GitHub 接入那样每个账号一套表名 (`ns.ts` 的账号后缀)。
- 已有单份数据的插件改成按账号时, 一次性把旧行归到主人名下 (`ALTER TABLE ... ADD COLUMN u` 后 `UPDATE ... SET u = 主人`, 或搬表后删旧表), 用 `pragma_table_info` 判断, 不扫 `sqlite_master` (#169)。
- 内存缓存 (列表, 锁, 设备码等) 也按账号分开, 常见写法是服务里放一个 `Map<账号, 账号实例>`, 第一次用到才建。
- 定时任务只处理启用了且配置好的账号 (`core.l2a.users(id)` 再过滤), 没配置的账号零读写; 多个账号共用每次调用的子请求额度时要分摊或轮流。

## 新增一个服务端插件

1. 在自己的目录 (如 `server/src/notes/`) 写服务类与 `plugin.ts`, 用 `defineServerPlugin`。
2. 协议: 在 `protocol/src/v1/` 定义插件 id 常量, 加进 `plugin-l2a.ts` 的 `BUILTIN_L2A` (并进 `L2A_PLUGINS`)。
3. 登记表: `server/src/plugins/registry.ts` 的 `SERVER_PLUGINS` 加一行 `[ID]: notesPlugin`。它 `satisfies Record<L2aPlugin, ...>`, 漏加或多加 tsc 都报错。
4. 清单: `plugins/<id>/plugin.json` 写 `"api": "2"`, `"server": true`, 代码里用到的服务, 事件, pipeline, 通道, `net:` 全部声明; 只用服务端不要界面的写 `"clients": ["*"]`。
5. 测试: 用 `server/test/sdk-fixture.ts` 的 `hub()` 与 `row()` 搭最小 Hub, 测门控, 懒创建, 自己的接口; `server/test/plugin-sdk.test.ts` 的登记表测试会核对代码实现与清单声明。
6. 新增环境变量或密钥时, 同一提交更新 `docs/deploy/env.md` (写清归属插件)。

内核其它文件 (`api.ts` `cron.ts` `hooks.ts` `hub.ts` `pipeline.ts` `core.ts`) 不用改。要改它们才能接上, 说明 SDK 缺能力, 先补 SDK 并同步本 skill。

```ts
import { NOTES_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/someone.notes/plugin.json";
import { ROOM, route } from "../core";
import { dataAcctOf } from "../plugins/who";
import { defineServerPlugin } from "../plugins/sdk/types";
import { NotesService } from "./service";

// 表带账号列 u, 每个查询都带上它; 定时只处理启用了的账号
export const notesPlugin = defineServerPlugin({
  id: NOTES_PLUGIN,
  manifest,
  create: (ctx) => new NotesService(ctx.sql, ctx.table("items"), ctx.fetch),
  routes: () => [route("POST", "/api/v1/notes", ROOM, (c) => c.core.l2a.get(NOTES_PLUGIN).add(dataAcctOf(c.core, c.who), c))],
  cron: { daily: (svc, ctx) => svc.compact(ctx.core().l2a.users(NOTES_PLUGIN)) },
  listens: { "core.message": (svc, uid, payload) => svc.onMessage(uid, payload) },
  purge: (svc, uid) => svc.purge(uid),
});
```

## 迁移已有内置模块

照 `todo` `github` `gh` `hxoa` 的做法: 服务类不动, 把 `Core` 上的字段, `api.ts` 的路由, `cron.ts` / `hooks.ts` 里的分支搬进 `plugin.ts`, 门控换成 `gate`; 接口路径与行为不变, 已有测试照跑。
