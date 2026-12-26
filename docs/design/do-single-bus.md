# DO 全局单例与总线 (#1672)

## 定义

**承载 WS 与业务状态的 DO 只有 Hub `"main"` 一个实例。** 白名单里的辅助 DO 只能是无 WS、无业务表的定时器, 且只经总线寻址。

- 寻址 DO 与接 WS 只在 `server/src/bus/hub-bus.ts`: `mainHub` / `mainStub` / `userHub` / `watcher` / `isMainHub` / `acceptWs`。Worker 入口的换存根重试在 `bus/worker-hub.ts`, 寻址仍调 `hub-bus.ts`。
- 接 WS 只用休眠 API, 经 `acceptWs`; 非 main 实例 (`u:<id>` 子号 Hub) 在 `isMainHub` 判出后 `acceptWs` 回 false, 调用方回 403。
- 不休眠的 `ws.accept()` 只在 Worker 侧收 Hub 回的客户端那头 (`server/src/ctx/listen-worker.ts`), DO 里不许用。
- `u:<id>` 子号 Hub 只用于踢会话与删号清空 (`accounts/service.ts` 的 `userHub`), 不接 WS, 不存业务数据; 存量清点另议。

## 白名单

| DO 类 | 实例 | 绑定 | 迁移 | 能做什么 |
| --- | --- | --- | --- | --- |
| `Hub` | `"main"` (`HUB_NAME`), 另有子号 `u:<id>` | `HUB` | `v1` | 全部 WS 与业务状态 |
| `HxoaWatcher` | `"hxoa-watch"` (`WATCHER_NAME`) | `HXOA_WATCH` (可选) | `v2` | hxoa 提醒轮询的闹钟, 存储一行 (键 `s`: 清单 + 断线状态) |

加类要先改这张表和 `tools/check-do-bus.mjs` 的 `DO_CLASSES`, 再走 CF 额度评审。已发的迁移 tag 不能改不能删。

## HxoaWatcher 的约束

- 无 WS: 不接 WS, 没有 `fetch` 入口与 `webSocket*` 回调。
- 无业务表: 只用 KV 形式的 `ctx.storage` (键 `s` 与计量落库), 不用 `ctx.storage.sql`。
- 只经总线: 自己由 `watcher(env)` 寻址, 往外只调 `mainHub(env).hxoaWatch(ops)`; 从总线只许引入 `mainHub`。
- 节奏不动: 有事 30 秒 (`WATCH_EVERY_MS`), 空闲 5 分钟 (`WATCH_IDLE_MS`); 清单空时闹钟自停。没绑 `HXOA_WATCH` (本地, 测试) 时照旧在 Hub 里轮询。

### 为什么它是例外

全局单例管的是 "承载 WS 与业务状态的 DO 只有一个"。HxoaWatcher 不接 WS, 不存业务数据 (存储只有一行可丢的清单与断线状态, Hub 的接入表有全量), 对外只有 `sync` / `alarm` / `meterReport` 三个入口, 唯一的出站调用是把一轮攒下的事一次 RPC 交给主 Hub, 所以不构成第二个主线。它存在只为一件事: 把每 30 秒一次的 hxoa 活动轮询挪出 Hub, 否则每个闹钟都把 Hub 整个唤醒 (全部模块构造与迁移检查各跑一遍), 成本见下。只有同时满足上面四条约束才允许留在白名单, 任一条被打破 (`do-bus` 会红) 就要么改回去, 要么走退役。

### 闹钟怎么算

- 一个 DO 一个闹钟 (根 `AGENTS.md` 第 6 节): HxoaWatcher 只有 `ctx.storage` 的那一个闹钟, 不和 Hub 共用, 也不经 Hub 的 `Timers` (`Timers` 是 Hub 内多个定时用途复用一个闹钟的分拍, HxoaWatcher 只有一个用途, 直接 `setAlarm`)。
- 谁来排: Hub 的 `hxoa/plugin.ts` `arm()` 在清单指纹变了时调 `watcher(env).sync(清单)`, 同时清掉 Hub 自己的 `hxoa.watch` 定时; `sync` 存下清单后, 清单非空且没有闹钟就 `setAlarm(now + nextIn())`, 清单空且有闹钟就 `deleteAlarm()`; 已有闹钟不推迟也不提前。
- 每次 `alarm()`: 清单空直接返回不续排 (闹钟就此停); 否则跑一轮 `tick()`, 有事才 `mainHub(env).hxoaWatch(ops)` 叫 Hub, 然后续排 `setAlarm(now + nextIn())`。
- `nextIn()`: 这一轮 "有事" 就 30 秒 (`WATCH_EVERY_MS`), 否则 5 分钟 (`WATCH_IDLE_MS`)。"有事" 是任一接入满足其一 (`hxoa/watch.ts`): 有 Agent 正在跑命令 (`current`), 或 10 分钟内 (`BUSY_MS`) 有新计划 / 检查点, 或这一轮扫出了要提醒的事件; 刚连不上还没发过断线提醒 (下一轮 30 秒确认), 或刚恢复连接。长期离线且已提醒过的不催快。
- 上限: 单个实例一天最多 86400 / 30 = 2,880 次闹钟, 全空闲 86400 / 300 = 288 次; 清单空时 0 次。推送在线的接入 (#1428) 不进清单, 不占闹钟。

成本 (CF 免费额度/天: DO 请求 100,000, 行读 5,000,000, 行写 100,000; 红线单项 10%): 空闲约 288 次 DO 请求 (0.3%), 满载 (全天有事) 2,880 次 (2.9%); 行写 <20 加计量 ≤72。并回 Hub 时满载日行读 57.6–144 万 (11.5–28.8%), 超红线, 所以保留为独立定时器。

## 退役条件 (靠 hxoad 推送, #1428)

推送在线的接入不进清单。清单里只剩没推送的接入, 所以清单为空就是全部接入都在推送。满足下面三条, 才删 `HxoaWatcher`:

1. **清单空**: 连续 14 天, `HxoaWatcher` 每天闹钟次数 ≤ 120 (计量 `[hxoa-watch]` 的 `alarm` 入口, `hxaioa ctx cf`)。120 次 = 每天累计不到 1 小时按 30 秒节奏轮询; 其余时间键 `s` 不存在, 闹钟没设。
2. **回落到 Hub 也在红线内**: 删类后推送断线的接入回到 Hub 里轮询 (`hxoa/plugin.ts` 放回轮询)。按条件 1 的上限, Hub 每天多唤醒 ≤ 120 次, 每次约 200–500 行读, 合计 ≤ 6 万行读 (≤ 1.2%), DO 请求 ≤ 120 (0.12%)。实测按删类后连续 3 个检查点 `ctx cf` 推算全天, 任一项超 10% 就回滚。
3. **没推送的老 hxoad 清零**: 同期 `hxoaWatch` 的断线 / 恢复提醒全部来自推送在线的接入, 清单里出现过的接入都已升级到带推送的 hxoad。

删类步骤 (不可逆, 要主人同意): 去掉 `wrangler.toml` 与 `wrangler.docker.json` 的 `HXOA_WATCH` 绑定, 加迁移 `v3` `deleted_classes = ["HxoaWatcher"]` (删它那一行存储, 断线状态可丢, Hub 侧接入表有全量), `DO_CLASSES` 改成 `["Hub"]`, 删 `hxoa/watcher.ts` 与总线的 `watcher`, 同步本文件与 `docs/deploy/env.md`、`docs/deploy/cf-baseline.md`。

## 守门

CI `DO 总线守门` (`tools/check-do-bus.mjs`, PR 上跑 base 分支的脚本, 改松脚本绕不过), 扫 `server/src`、`plugins`、`services` 的非测试脚本:

- 总线外出现 `idFromName` / `idFromString` / `newUniqueId` / `getByName` / `acceptWebSocket` 直接红;
- 白名单外的 `extends DurableObject`、wrangler 绑定、迁移新类 / 改名 / 搬入直接红, 借别的 Worker 的 DO (`script_name`) 直接红;
- `listen-worker.ts` 以外的 `.accept()` 直接红;
- `hxoa/watcher.ts` 里出现 WS、`fetch` 入口、`sql`, 或从总线引入 `mainHub` 以外的名字, 直接红。
- 总线外对 DO 绑定直接 `.get(` / `.jurisdiction(` 取存根 (`env.HUB.get(mainHubId(env))` 这类, 绑定名取 `HUB` / `HXOA_WATCH` 加各 wrangler 配置里绑定的名字) 直接红; 总线导出的 `mainHubId` / `userHubId` / `watcherId` 只给 `ctx/cf-cover.ts` 拿 `.toString()` 对账, 不能用来取存根 (#1712);
- `import { DurableObject as X }` 改名导入直接红, `extends Hub` / `extends HxoaWatcher` 继承白名单类也算新 DO 类 (#1712);
- 扫仓库里每个 git 跟踪的 `wrangler*.toml` / `wrangler*.json(c)` (不只 `server/wrangler.toml`), 含 `env.<名>` 下的绑定与迁移; toml 只认 `[[...durable_objects.bindings]]` 写法, 内联 `durable_objects = {...}` 直接红 (#1712)。

### 扫过的出入口 (#1712)

| 位置 | 是什么 | 归属 |
| --- | --- | --- |
| `server/src/hub.ts` 主连接 `/ws`, `server/src/ctx/listen.ts`, `server/src/ctx/stream.ts` | DO 内接 WS | 经 `acceptWs` |
| `server/src/ctx/listen-worker.ts` | Worker 侧收 Hub 回的客户端那头 `ws.accept()` | `ACCEPT_OK` 白名单, 不在 DO 里 |
| `server/src/bus/worker-hub.ts` | Worker 入口换存根重试 | 寻址调 `mainStub` |
| `server/src/ctx/cf-cover.ts` | 用 id 的 `.toString()` 对 CF 账单 | 只读 id, 不取存根 |
| `cli/src/stream-link.mjs`, `tools/*.mjs` 的 `new WebSocket` | 客户端, 探针, e2e 连服务端 | 不在 Worker 里, 不归守门 |

`wrangler.docker.json` 由 `tools/gen-docker-config.mjs` 从 `wrangler.toml` 生成, `env-doc` 检查两者同步, 守门也照 json 规则扫它。规则正反例: `node tools/check-do-bus.mjs --self-test`。故意写错的演示 PR: #1690 被拦下 5 条 (run 51929183205) 后关闭; 补漏后的演示与被拦日志记在 #1712。
