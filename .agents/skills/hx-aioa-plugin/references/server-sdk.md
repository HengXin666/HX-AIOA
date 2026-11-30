# 服务端插件 SDK (L2a)

真源: `server/src/plugins/sdk/types.ts` (`defineServerPlugin`, `ServerPluginDef`, `PluginContext`), `sdk/host.ts` (`PluginHost`, 装配与执行), `sdk/net.ts` (出网约束), `sdk/gate.ts` (停用即 404), `sdk/pipeline-ext.ts` (接进消息流水线), `sdk/attach.ts` (Hub 构造时挂上), 登记表 `server/src/plugins/registry.ts`。现有示例: `server/src/plugins/todo-plugin.ts` (account), `server/src/github/plugin.ts`, `server/src/gh/plugin.ts`, `server/src/hxoa/plugin.ts` (owner)。

代码编进部署, 跑在唯一的 Hub DO 里, 所有账号共享它的 CPU; 一个插件死循环会拖垮所有人。只有合进主仓的受信代码能走这层。

## defineServerPlugin 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 与清单 id, `L2A_PLUGINS` 里的常量一致 |
| `scope` | 是 | `owner`: 数据属于整个部署, 只看主人的启用, 子号启用返回 400; `account`: 按调用者自己的账号启用。必须与 `L2A_TENANCY` 的 `data` 对应 (`shared` 对 `owner`), 单测核对 |
| `manifest` | 否 | 随部署打包的清单 (`import manifest from "../../../plugins/<id>/plugin.json"`); 出网权限取它与白名单快照的并集, 单测用它核对声明。清单在私有源的插件 (如 hxoa) 不打包 |
| `create(ctx)` | 是 | 返回服务实例 `S`; 第一次用到才调用 (懒创建), 同一个 Hub 只建一次; 没启用的插件唤醒时零开销。建表放这里 |
| `routes(ctx)` | 否 | 返回 `PluginRoute[]` (`route(方法, 路径, 权限, handler)` 加可选 `gate`); 宿主统一包门控 |
| `cron.halfHourly` / `cron.daily` | 否 | `(svc, ctx) => 结果`; 每 30 分钟一次的 RPC 与每天一次里跑, 只跑启用了的插件; 抛错只记日志, 不影响别的插件; 返回非空值会汇总进 RPC 结果 |
| `hooks[adapter]` | 否 | `{ owns?, on(svc, body, headers, ctx) }`; webhook 入库前调用。`owns: true` 表示独占这个 adapter, 插件没启用时整个 adapter 返回 404 且不入库 |
| `provides[service]` | 否 | `(svc) => 实现`; 清单 `provides` 里每个服务各一个; 内核按账号选出提供者后调用 |
| `listens[event]` | 否 | `(svc, uid, payload, from) => void`; 清单 `listens` 里声明的才会收到 |
| `pipes[贡献 id]` | 否 | `(svc, value, uid) => 新值 / null / undefined`; 对应清单 `push.route` / `message.beforeSend` 的贡献 |
| `transports[贡献 id]` | 否 | `(svc, job) => Promise<boolean>`; 对应清单 `core.push.transport` 的贡献 |
| `changed(svc, uid, change, ctx)` | 否 | 自己的白名单, 启用或设置变了 (allowed / updated / revoked / enabled / disabled; 改设置也发 updated) 后调用; 生命周期钩子, 不经事件总线, 可以借它失效缓存 |
| `boot(svc, ctx)` | 否 | Hub 每次唤醒后跑一次 (会建服务), 只给启动时要排程的插件 (如待办重排到点提醒) |
| `timer` | 否 | `{ names, fire(svc, 名字, ctx) }`; 用 `ctx.timers` 排的 Hub 闹钟, 名字在 `names` 里或以 `名字:` 开头的到点交给它 |
| `pdata` | 否 | 自己 pdata 集合在通用 `/pdata` 接口上的附加规则: `channelOf` (按群限制: 群 Agent 的 key 只碰白名单里的群, 子号只碰看得到的群), `check` (取值校验), `fix` (写入前规范化服务端维护的字段), `touched` (主人的数据改了之后, 如通知旧客户端); 见 `server/src/plugins/todo-plugin.ts` |
| `purge(svc, ctx)` | 否 | 主人停用带 `?purge=1` 时清部署级数据, 返回删掉的行数; 子号停用不调用 |

## 路由门控 gate

| gate | 判谁的启用 |
|---|---|
| 不写 | 跟插件 `scope` |
| `owner` | 主人 |
| `account` | 调用者自己的账号 (取不到账号时按主人) |
| `none` | 宿主不拦, 插件自己判 (只用于兼容旧接口) |

门控之前宿主还按 `L2A_TENANCY` 拦子号 (#198): `audience: owner` 的插件子号一律 403; `data: shared` 且 `members: read` 的子号只能 GET。路由写 `own: true` 表示只碰调用者自己账号的数据, 不受只读限制。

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
| `settings(uid)` | 这个账号在本插件 `settings` 上的取值 (已合并默认值, 有缓存, 改了自动失效); `owner` 插件只有一份 (主人的), 忽略 uid, 也只有主人能改 |
| `service(uid, 名)` | 用别的插件提供的服务, 只能拿到自己清单 `requires` / `optional` 里声明过且版本满足的; 不要绕过它去 `core().l2a.get` 别的插件。提供方用 `provides` 只交出接口需要的几样 (如 gh 的 `GhIssues`), 不交整个服务实例 |

插件的底层模块 (不经 `ctx` 的函数) 要出网时, 用 `sdk/fetcher.ts` 的 `fetcher()` 建一个模块级出网口, 在 `create` 里 `use(ctx.fetch)` 换成受约束的 fetch, 见 `server/src/gh/net.ts` 与 `server/src/gh/plugin.ts`。不要在插件代码里直接调全局 `fetch`。

## 宿主还提供 (`core.l2a`)

- `get(id)`: 取服务实例 (懒创建); `on(id, uid?)`: 是否启用 (`owner` 插件看主人)。
- `service<T>(uid, "service:x")`: 这个账号上某服务的实现; `grants(uid, plugin, "service:x")`: 该插件清单声明了要它且账号上有提供者。
- `unmet(uid, id)` / `dependents(uid, id)`: 启用前缺的服务, 停用后会断的插件, 见 `references/runtime.md`。
- `emit` / `publish`: 插件事件与内核事件。

## 新增一个服务端插件

1. 在自己的目录 (如 `server/src/notes/`) 写服务类与 `plugin.ts`, 用 `defineServerPlugin`。
2. 协议: 在 `protocol/src/v1/` 定义插件 id 常量, 加进 `plugin-l2a.ts` 的 `L2A_PLUGINS`。
3. 登记表: `server/src/plugins/registry.ts` 的 `SERVER_PLUGINS` 加一行 `[ID]: notesPlugin`。它 `satisfies Record<L2aPlugin, ...>`, 漏加或多加 tsc 都报错。
4. 清单: `plugins/<id>/plugin.json` 写 `"api": "2"`, `"server": true`, 代码里用到的服务, 事件, pipeline, 通道, `net:` 全部声明; 只用服务端不要界面的写 `"clients": ["*"]`。
5. 测试: 用 `server/test/sdk-fixture.ts` 的 `hub()` 与 `row()` 搭最小 Hub, 测门控, 懒创建, 自己的接口; `server/test/plugin-sdk.test.ts` 的登记表测试会核对代码实现与清单声明。
6. 新增环境变量或密钥时, 同一提交更新 `docs/deploy/env.md` (写清归属插件)。

内核其它文件 (`api.ts` `cron.ts` `hooks.ts` `hub.ts` `pipeline.ts` `core.ts`) 不用改。要改它们才能接上, 说明 SDK 缺能力, 先补 SDK 并同步本 skill。

```ts
import { NOTES_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/someone.notes/plugin.json";
import { OWNER, route } from "../core";
import { defineServerPlugin } from "../plugins/sdk/types";
import { NotesService } from "./service";

export const notesPlugin = defineServerPlugin({
  id: NOTES_PLUGIN,
  scope: "owner",
  manifest,
  create: (ctx) => new NotesService(ctx.sql, ctx.table("items"), ctx.fetch),
  routes: () => [route("POST", "/api/v1/notes", OWNER, (c) => c.core.l2a.get(NOTES_PLUGIN).add(c))],
  cron: { daily: (svc) => svc.compact() },
  listens: { "core.message": (svc, uid, payload) => svc.onMessage(uid, payload) },
  purge: (svc) => svc.purge(),
});
```

## 迁移已有内置模块

照 `todo` `github` `gh` `hxoa` 的做法: 服务类不动, 把 `Core` 上的字段, `api.ts` 的路由, `cron.ts` / `hooks.ts` 里的分支搬进 `plugin.ts`, 门控换成 `gate`; 接口路径与行为不变, 已有测试照跑。
