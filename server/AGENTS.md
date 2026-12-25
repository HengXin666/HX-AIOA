# 服务端 (server) Agent 规范

先读根目录 `AGENTS.md`; 本文件只写服务端特有的约定, 与代码对不上时以代码为准并当场改本文件。

万物皆插件 = 处处可切面 (硬性, #578, 全文与主人原话见根 `AGENTS.md` 第 0 节, 设计 `docs/design/aop.md`): 主人原话 "你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。" "我说过的话, 你就永远不要再第二次犯。" 提示词, 操作, 权限, 后续交互, 推送, UI 渲染都必须是插件与内部源码能叠加切面改写的具名切点; "加一个接插件的方块" 不算, 写死 = 打回; 交互评审与盲审必须检查此项。

在服务端: 推送判定与送达, @ 触发与送达 Agent, 权限判定, 提示词拼装, 定时与巡群, Agent 种类预设都要成为切点, 默认实现是 `core:` 切面。按设计第 8 节分期迁: 已迁的切点业务代码只调 `aop.run`; 还没迁的不新增对默认实现的直调与固定推送路由 (`check-aop` 拦), 新路由, 新逻辑先在功能阐述 `### 切点` 登记; 每条消息都过的同步切点只收纯内存切面。 切点运行时 `aop.run` 已落地 (#1168, `server/src/aop/run.ts`, 设计第 3.12 节): 新切点在 `ctx/grant-points.ts` 的 `GrantPoints` 写类型, 同一提交在协议 `AOP_POINTS` 登记契约 (含 `subjectAt` 与 `reach`, `server/test/aop-points.test.ts` 核对两边键一致), 调用只写 `aop.run(core, "<切点>", 入参, core:)`; 登记表 `sync: true` 的同步切点 (每条消息都过的: 入库前, 推送判定, 触发, @ 解析) 写 `aop.runSync` (`server/src/aop/sync.ts`, 切面与 `next` 同步返回, 空链直接同步调 `core:`), 不在热路径多加 `await`。Agent 能力 op (#1042): 外接令牌路由表 `ctx/route.ts` 每条写 op id (协议 `ops-agent.ts`), 群密钥路由处理函数包 `viaOp("<op>", h)`, 都经 `runOp` (切点 `op.<id>.run`, 契约按段在协议 `AOP_OP_POINTS`, `server/test/run-op.test.ts` 核对); 新加 Agent 接口同样带 op id, 尺子 `routes.agentNotRunOp` 量漏的。 权限判定 (看得到群, 外接令牌读得到群, 颁发权限在种类上限里) 只经 `server/src/perm.ts` (切点 `perm.check`, 同步, 结果与 `core:` 取与, 插件只能收紧), 不直调 `ownerSees` `ctxSees` `permsAllowed`; 外接令牌的种类与产品校验只读 `agent.kinds` 的结果 (`ctx/mention.ts` `agentKinds`); 内核提醒的固定路由只给档位 `hintRoute("quiet" | "room" | "loud", 原因)` (`rules/engine.ts`, #1168 第 3 块), 不再写路由字面量。

CF 额度 (#767): `server/src` (提示词正文除外) 与 `wrangler.toml` 的改动都算碰到 CF 计费面, PR 要有 `## CF 额度评审` (必需检查 `cf-gate`); 估算按根 `AGENTS.md` 第 3 节与 skill `.agents/skills/hx-aioa-cf-review/SKILL.md`, 单价表见 `docs/deploy/cf-budget.md`。

表结构与一次性迁移 (#1194): 判表, 判列, 老表补列只用 `server/src/schema.ts` 的 `hasTable` / `columnsOf` / `ensureColumns` (内核只有它一处 `pragma_table_info`, 经 SchemaVer 缓存, 唤醒不读库; 现状 hxoa 的 `server/src/hxoa/tables.ts` 与 `seen-store.ts` 仍各有一处, 尺子量着), 不再手写 `pragma_table_info` / `PRAGMA table_info` 与 `ALTER TABLE ... ADD COLUMN`, 补列后要回填就看 `ensureColumns` 返回的列名; Hub 启动的一次性迁移只登记在 `server/src/startup-migrations.ts` 的 `MIGRATIONS` (每段挂 `ev_meta` 完成标记, 做完时自己 `markDone`, 没法做完不写, 新段加末尾, 标记上线后不改名), `runMigrations` 一条语句读全部标记, 都做完时一段不跑。尺子 `dup.pragmaTableInfo`。 建表建索引照写 `CREATE ... IF NOT EXISTS` / `DROP ... IF EXISTS` (一条语句一次 exec): SchemaVer 记它们的存在性 (#1448), 执行过一次后唤醒不再进库, 换部署也不重跑 (#1473, 记录按语句原文, 新增或改过的语句照常进库一次); 本 DO 真删改该表或索引时作废重跑; 绕过 SchemaVer 改了表结构的 (手工改库), 执行 `DELETE FROM schema_ver` 让下次唤醒整批重跑补建。

离线推送 (#1194): 所有离线推送 (消息兜底, Agent GUI 审批, 以后新加的) 只调 `Pipeline.push(job, note)`, 它经切点 `push.deliver`; 内置通道只在 `server/src/notify.ts` 的渠道注册表 `DELIVERY_CHANNELS` 加一项 (`ready` / `send`), 不在别处直调 `WebPush.notify` 或厂商接口, 也不在 `sendFallback` 里写 `if (channels.has(...))`。

路由分发 (#1194): 路径模板只经 `server/src/route-table.ts` 的 `compilePath` 编成正则, 路由表分发只用 `RouteTable.find` (按方法与分桶段查, 命中与整表顺序扫一致); 不再自己写 `new RegExp(\`^${PATH_...}\`)` 或 `for (const r of ROUTES) r.re.exec(...)`。

群/ctx 成对接口 (#1194): 同一资源的人用地址 (`/chats/{群}/...`) 与外接令牌地址 (`/ctx/...`) 写一份处理, 两边各一个只管鉴权与出参的门 (样板 `server/src/topic/api.ts` 的 `chatDoor` / `ctxDoor`), 两张路由表挂同一个处理函数; 不再各写一份。尺子 `routes.twins` 数两边处理函数不是同一个的对, `server/test/topic-twins.test.ts` 钉住两扇门的状态码。
