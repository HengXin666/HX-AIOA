# hxaioa direct: CLI 直连 BotArk (#1348)

<!-- arch-patrol: upstream --> (本文的 `/api/v1/...` 是上游网关的接口, 不是 Hub 路由; 巡检尺子的文档对照跳过本篇)

调度方 (云 Agent, 本地 Agent) 看人员池, 查额度, 给网关 Agent 发任务并等回复, 听终局事件时, 不再经 CF (Worker + Hub DO) 转一手, 由 CLI 带管理密钥直接打 BotArk 网关的 REST v1。目标信息与额度缓存在本机, 过期才回网关刷新, 命中时一个请求都不发。旧 `hxaioa ctx` 命令一行没改, 群里的 @, 桥接转发, 议题仍走 CF 与服务端切点。

主人原话 (2026-12-25): "我们这边的 CLI 直接直连 BotArk，CF 这边最多告诉它你要直连谁，就这样就可以了，而且都不需要每次告诉吧。我认为你可以把 CLI 做成有状态的，它本身就有一个登录态，对吧？登录态之后，再带一些东西缓存在本地不也可以吗？"

## 谁跟谁说话

| 路径 | 打谁 | CF 请求 |
| --- | --- | --- |
| `direct pool` / `direct quota` 缓存新鲜 | 本机文件 | 0 |
| 缓存过期或 `--refresh` | BotArk `GET /api/v1/workspace`, `GET /api/v1/accounts/:id/quota` | 0 |
| `direct send` | BotArk `POST /api/v1/accounts/:id/projects` (没给 `--project` 时), `POST .../projects/:pid/messages` | 0 |
| `direct send --wait`, `direct listen` | BotArk `GET /api/v1/events` (SSE, 先连再发) | 0 |
| 没配密钥 | 不发请求, 报配置指引, 退出码 1 | 0 |

工作区用一次 `GET /api/v1/workspace` (groups, bots, accounts, localLocks 一起给), 不分三次取 `/workspace/groups` `/bots` `/accounts`, 与服务端 `server/src/cloud-agent/service.ts` 的用法一致。CF 不参与: 网关地址由主人配一次, 账号, Agent, 分组的对应关系直接从网关取。

## 命令

```bash
echo "$BOTARK_KEY" | hxaioa direct login https://<网关>   # 或设 HXAIOA_BOTARK_KEY + HXAIOA_BOTARK_BASE, 不用 login
hxaioa direct pool [--group 名或id] [--quota] [--limit 10] [--refresh] [--json]
hxaioa direct quota <账号 id|handle|Agent 名> [--refresh]
hxaioa direct send <账号 id|handle|Agent 名> <文字|-> [--project id] [--wait 秒]
hxaioa direct listen [--account id] [--timeout 秒]
hxaioa direct cache [--clear]
hxaioa direct logout
```

- `pool` 分段: 忙 (在干什么), 空闲可派, 本地锁定 (标 `本地锁定 · 不选`, 不进可派), 离线; 末行是下一个可派的人。`--group` 连子组一起算。
- `pool --quota` 只给当前组里前 `--limit` 个候选 (空闲优先, 再忙, 再离线, 不含本地锁定, 按账号去重) 查额度, 查过的 5 分钟内复用。不整表跑: 全量 quota 会让网关对几百个账号逐个查计费。
- `send` 的目标本地锁定时本地拒发, 不打网关 (网关也会回 403 `account_locked_local_only`)。`--wait` 时先连事件流再发, 连不上就不发; 等到这条 `messageId` (或同一新建会话里的 assistant 回复) 的 `message_delta` `done:true`, 打印正文退出 0, 超时退出 2。同一条 `done` 网关会推两次, 按 `messageId` 去重只打一次。
- `listen` 一行一条 NDJSON (回复落定), 去重跨重连, 断线 1 到 30 秒退避加抖动, 4xx 停止退出 1。

本地锁定口径与服务端同一份协议 `protocol/src/v1/cloud-agent-shape.ts` 的 `isLocalLockedAgent` 相同: Agent 或账号 `localLocked`, 分组链上任一组 `localLocked` 或名为「本地锁定」, 或 handle 在 `localLocks` (不分大小写)。

## 密钥怎么配

- 来源只有两处, 按字段取, 前者优先: 环境变量 `HXAIOA_BOTARK_BASE` / `HXAIOA_BOTARK_KEY`; `hxaioa direct login` 写的 `~/.hxaioa/direct.json` (`{ base, key }`, 目录随 `HXAIOA_HOME`, 目录 700 文件 600)。
- `direct login` 只从标准输入或 `HXAIOA_BOTARK_KEY` 读密钥, 命令行参数里的密钥拒收 (会进 shell 历史); 写完试取一次工作区, 网关回 401 / 403 就删掉文件。
- 网关地址只收 https, 本机调试可用 `http://localhost` / `http://127.0.0.1`, 同服务端 `parseCloudAgentGateway`; 明文 http 会把管理密钥送出去。
- 密钥不进分发包, 代码, 测试夹具 (测试只用 `test-not-a-real-key`); 报错里出现密钥一律换成 `***`, `direct login` 回显只打码显示末 4 位。
- CF 不下发管理密钥: 服务端 `GET /api/v1/cloud-agent/gateways/:id/direct` 只给账号本人, 不给 Agent 的外接令牌 (密钥等于网关控制权), 这条保持。没配时任何 direct 命令打一行指引, 不回退去打 CF。

## 缓存放哪, 怎么失效

`~/.hxaioa/direct-cache.json` (600), 形状 `{ base, workspace: { at, data }, quota: { <账号 id>: { at, data } } }`, 存解析后的数据。

| 项 | 新鲜多久 | 什么时候丢 |
| --- | --- | --- |
| 工作区 (分组, Agent, 账号, 本地锁定) | 10 分钟 | 过期; `--refresh`; 网关对缓存里的目标回 404 或 403 `account_locked_local_only`; 按名字在缓存里找不到人 (当 404 重取一次); 额度回 404 |
| 额度 (每账号一槽) | 5 分钟 | 过期; `--refresh` |
| 整份 | — | `base` 变了整份作废; `direct cache --clear`; `direct logout` |

写回前先重读文件, 并行查几个账号的额度不会互相覆盖。TTL 是常量 (`cli/src/direct-cache.mjs` 的 `KINDS`), 要改在那一张表里改。

## 省下多少 CF

口径: 直连路径本身每次 0 个 Worker 请求, 0 个 DO 请求, 0 行读写, 0 DO 时长 (单测 `cli/test/direct.test.mjs` 断言假 CF 服务端收到 0 个请求, 实测本机)。省多少取决于调度方把多少次旧调用换成直连, 这个次数还没核实 (CF 额度重置前不跑 `ctx cf`), 下面是估算:

- 旧路径每次调用的单价 (估, 按代码): `ctx pool` / `ctx agents --pick` 1 W + 1 DO, Hub 要等网关额度 (最多 8 秒, `quotaOpts`), DO 时长按 0.125 GB 算每次最多约 1 GB-s; `ctx ask --wait` 一次派活约 4 个请求 (列 Agent, 发, 连全局流, 取回复); Hub 休眠时多一次唤醒 `init`, 估 200 到 500 行读 (`docs/deploy/cf-baseline.md` "I 的组成")。
- 基线 (`docs/deploy/cf-baseline.md` 25 连接预算模型, 2026-12-24, 估算口径): "API/巡检读与唤醒 init" 约 580,000 行读/天, 约 6,000 请求/天, 平均每个请求约 97 行读。
- 估算: 按基线的 100 个桥接回合/天, 每回合调度方看一次池加一次 ask (约 5 个请求), 换成直连省约 500 W + 500 DO 请求/天 (各约 0.5% 免费额度), 按平均单价约 4.8 万行读/天 (约占 580k 大头的 8%, 全账号免费额度的 1%), DO 时长最多约 100 到 500 GB-s/天 (等网关的那部分)。10 分钟内重复看池再省网关侧请求, 不影响 CF。
- 上限: 580k 里属于看板, `bridges`, 议题列表与群里 @ / 桥接的部分仍走 CF, 直连不覆盖; 直连只拿走调度方 "看人, 查额度, 私聊派活, 等回复" 这几条。
- 怎么核实: CF 重置后跑一次 `hxaioa ctx cf --prev`, 看入口 `gateway.agents` 与 `ctx.dispatch.*` 的次数与读行, 乘上换走的比例就是实省; 换用直连一天后再跑一次对比。

## 和旧命令怎么共存

- `ctx pool` / `ctx agents` / `ctx ask` 保留, 需要派进群或议题 (`ctx dispatch`, 桥接) 仍用它们; 只是看人, 查额度, 私聊派活等回复时有直连就用 `direct`。
- 直连不经服务端切点 (`agent.connect.deliver`, `ctx.dispatch.*`): 是持管理密钥的调度方自己的通道, 服务端能切的规则 (派活去重 cid, 拒接记录, 回执) 在直连上不生效。要这些行为时用 `ctx`。

代码: `cli/src/direct.mjs` (命令与用法), `direct-config.mjs` (凭证), `direct-http.mjs` (REST 与 SSE), `direct-cache.mjs` (缓存表), `direct-ws.mjs` (工作区, 额度解析, 锁定判定, 人员池)。测试: `cli/test/direct.test.mjs`, `cli/test/direct-stream.test.mjs`, 假网关 `cli/test/direct-fake.mjs`。
