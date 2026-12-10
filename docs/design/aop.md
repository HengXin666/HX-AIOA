# 处处可切面 (AOP): "万物皆插件" 的 "皆" 怎么落地

> 状态: 设计定稿待主人拍板 (第 10 节), 未开始实现 · 总议题 #578 · 现状盘点见 [aop/inventory.md](aop/inventory.md)

## 0. 主人原话 (2026-12-10)

> 云 Agent 或者所有可选项的提示词, 操作, 权限, 甚至是后续的交互, 都是可以改变的。无论是从插件端还是我们内部的源码, 都能以 AOP (面向切面编程) 模式进行变换。举个例子: 我接入了云 Agent 的 HARK, 希望用户在群里所有 @ 他的操作, 都不会触发 CRI 的消息推送, 而是使用我们自定义的方式推送给他。我指的是这种自由过滤的功能, 相当于这里直接执行了一个 Lambda 表达式, 可以灵活处理。因此, 系统必须具备这种 AOP 面向切面的设计意图。我认为很多地方都应该有这种设计, 才能更方便地为我们的插件提供发挥空间。目前所有的设计和架构, 根本就没有时时刻刻满足我们 "万物皆插件" 的行为。你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。比如, 我这个 UI 渲染是不是也可以 AOP 的? 我给它覆盖一层表皮, 然后别人又可能会在我们覆盖的这层表皮之上再去覆盖一层, 这种就叫 AOP。这叫做插件之间甚至都能被插件联动起来, 我们的自由度是极高的, 你甚至可以去关联到相应的 issue。如果你认为这种意图或者我们的业务需求你总是犯错, 总是被忽略, 你就写清楚, 在 agents.md 文件里面和相应各目录里面的子 agent .md 文件里面。我说过的话, 你就永远不要再第二次犯。

"CRI 的消息推送" 按 "系统自带 (内置) 的推送" 理解。更早的同一意图: #99 目标第 3 条 "插件能改一切: 主题美化, 新增功能, 甚至把某个核心功能整个替换掉", #176 第 4 节 "核心即插件没有落地", 根 `README.md` "万物皆插件"

## 1. 结论

- 每一处可变的行为 (提示词, 操作, 权限, 后续交互, 推送, 定时, UI 渲染) 都是一个**具名切点**; 行为本身是挂在切点上的一串**切面**, 内核写的默认行为也只是其中一个切面 (`core:*`), 没有特权
- 切面只有一种形状: `around(jp, next)`, 拿到上下文与入参, 自己决定调不调 `next`; 这就是主人说的 Lambda。改入参, 改结果, 有条件短路, 整个替换都是它的特例
- 多个切面按层与声明的先后叠成一条链, 外层包内层; **有条件短路的切面可以任意叠** (`mine ? 自己处理 : next()`), 只有声明了 "无条件替换" 的切面互斥 (第 3.3 节); 插件能包住内核, 也能包住别的插件 (插件覆盖插件)
- 每个切点写明 "哪些账号启用的切面进链" (第 3.5 节), 所以群主装的插件能切到群成员的推送
- 服务端切点与 UI 切点同一语义; UI 的切面叫 "皮", 一层包一层; 一组操作 (菜单, 左滑) 是列表型切点, 插件能增, 删, 改其中一项 (第 3.6 节)
- 规则: 新功能不登记切点就是写死, CI 与评审打回; 本 PR 起 `ixd-gate` 查 `### 切点`, `check-aop` 棘轮拦新增的直调与未登记的行为文件 (第 7 节)

和现在的差别: 现在是在 10 个预先挑好的位置 "接插件" (`EXT_POINTS`), 其余写死, 内核自己也绕开扩展点直接调用。现在要求反过来, 默认处处可切, 不可切才要说理由

## 2. 名词

| 词 | 意思 |
| --- | --- |
| 切点 (point) | 一处具名的行为, 形如 `<域>.<动作>` (`push.decide`); 有入参类型, 结果类型, 运行端, 主体账号, 预算, 谁能切 |
| 切面 (aspect) | 挂在某个切点上的一个函数或一份声明, 来源是内核, 官方插件, 私有源插件, 第三方插件或账号自己 |
| 链 (chain) | 某次调用时按顺序排好的切面; 最里面是 `core:` 的默认实现 |
| 皮 (skin) | UI 切点上的切面: 改属性, 包一层, 换掉或藏起 |
| 连接点 (jp) | 一次调用的上下文: 切点 id, 主体账号, 入参, 只读的环境 (消息, 群, 发起人), 当前切面自己 (`jp.self`: 插件 id, 它的服务, 绑定给它的 Agent) |
| 主体账号 | 这次调用 "替谁做事": 推送是收件人, 发消息是发送人, @ 送达是 Agent 的颁发者; 链由主体账号与相关账号启用的切面组成 |

## 3. 统一切点模型

### 3.1 切点登记表 (唯一真源)

新增 `protocol/src/v1/aop.ts` 的 `POINTS` 表, 两端与服务端都从它读。每个切点一行

```ts
type PointDef = {
  run: "server" | "client" | "both";
  sync: boolean;               // 同步点只收纯内存切面 (热路径)
  shape: "value" | "list";     // list: 结果是一组带 id 的项 (操作菜单), 见第 3.6 节
  subject: Subject;            // 主体账号是谁, 见第 3.5 节
  reach: readonly Reach[];     // 除主体自己外, 还有谁启用的切面能进链
  claim?: (input) => string | undefined; // 入参归属哪个插件 (如 Agent 绑定), 短路只对归属自己的入参有效
  writes?: readonly string[];  // modify 切面能改的字段; 与现在 pipeline 的 writes 同规则
  tiers: Record<Source, Mode>; // 各来源最多能拿到哪种模式
  budgetMs?: number;           // 异步点的单个切面超时
};
type Source = "core" | "official" | "private" | "third" | "user";
type Mode = "observe" | "modify" | "around" | "replace"; // 能力从小到大
type Subject = "sender" | "recipient" | "issuer" | "viewer" | "resource-owner" | "deploy";
type Reach = "room-owner" | "deploy-owner";
```

- `observe`: 只能看, 结果被丢弃 (现在的 `listens`)
- `modify`: 必须调 `next`, 只能改 `writes` 里的字段 (现在的 pipeline)
- `around`: 可以调也可以不调 `next`, 能改入参与整个结果; 这是 Lambda, **可以与任意多个 `around` 叠在同一切点**
- `replace`: 无条件替换, 宿主根本不给它 `next` (类型上就没有), 它里面的切面永远不跑; 只有它互斥

插件也能登记自己的切点, id 用自己的命名空间 `<插件 id>.<动作>`, 写在清单 `provides.points`; 别的插件就能切它, 这就是 "插件之间被插件联动"。现在 skill 里 "插件不能自定义扩展点" 一句随 P5 删掉

### 3.2 切面的形状

```ts
type Advice<I, O> = (jp: JoinPoint<I>, next: (input?: I) => Promise<O>) => O | Promise<O>;
type Replace<I, O> = (jp: JoinPoint<I>) => O | Promise<O>; // replace 没有 next
```

before / after 只是写法糖, 内部都转成 around

| 想要 | 写法 | 模式 |
| --- | --- | --- |
| 改入参 | `next({ ...jp.input, x })` | `modify` (只改 `writes`) 或 `around` |
| 改结果 | `const r = await next(); return { ...r, y }` | 同上 |
| 有条件短路 (过滤, 静默, 认领自己的) | `mine(jp) ? 自己处理 : next()` | `around`, 可叠 |
| 整个替换 | 不调 `next` 且对所有入参都如此 | `replace`, 互斥 |
| 旁听 | 返回值不算数 | `observe` |

服务端插件在 `defineServerPlugin` 里写 `aspects: { "<切点>": advice }`, 清单写 `aspects: [{ "point", "id", "mode", "writes"?, "before"?, "after"?, "reach"? }]`; 运行时只认清单声明过的, 与现在 pipeline 同规则 (#99 D 方案: 清单可信, 冲突上架前可算)

第三方源不能带服务端代码 (#118), 给它声明式切面: `{ "when": <匹配>, "set": <字段>, "drop": true, "call": "<webhook 或 L3 Agent>" }`。`when` 只用登记表给出的字段做等值与包含判断, 由宿主解释执行; 带 `when` 的声明就是有条件短路, 算 `around`; `call` 只能用在异步切点。第三方能不能用 `call` 待拍板 (第 10 节)

### 3.3 叠加顺序与冲突

链从外到内:

1. `user`: 主体账号自己的选择 (提醒设置, 主人改的提示词正文, 改选), 永远最外层
2. 插件层, 按第 3.5 节的来源分三段, 从外到内: 主体账号启用的, 群主启用的 (`reach: room-owner`), 部署主人启用的 (`reach: deploy-owner`); 每段里后装的在外, 同段按清单 `before` / `after` 拓扑排序, 没声明按插件 id
3. `core:*`: 内核默认实现, 最里面

`before` / `after` 的方向 (与 UI 的皮一致): `after: ["A"]` = 我在 A **之后**套上去, 也就是**包在 A 外面**: 我先拿到入参, 我调 `next` 才轮到 A, A 的结果先回到我手里; `before: ["A"]` = 我在 A 里面。

冲突 (沿用内核排序与冲突检测, `server/src/plugins/kernel.ts` `contributions`):

- 成环: `order` 冲突
- 两个 `modify` 写同一字段却没声明先后: `order` 冲突 (结果取决于顺序)
- 两个 `replace` 落在同一条链上: `replace` 冲突; `replace` 与它里面的切面同时启用: 放行页提示 "y.foo 被 x.bar 整个替换, 不会运行"
- `around` 与 `around` **不冲突**: 每个只处理自己认领的入参, 别的交给 `next`, 先后由层与 `before` / `after` 定, 没声明时按插件 id 排, 结果确定

放行时拒冲突, 市场 CI 全量算。排好的链按 (主体账号, 群, 切点) 缓存, 相关账号启用, 停用, 改选, 放行时重算, 每条消息不重排

### 3.4 两个插件在同一切点各自短路

`x.hark` 管云 Agent Hark, `y.foo` 管另一个云 Agent Foo, 两个都在 `agent.trigger.deliver` 上挂 `around`:

```ts
// x.hark
"agent.trigger.deliver": (jp, next) => (jp.input.agent.plugin === jp.self.id ? hark.post(jp.input.packet) : next()),
// y.foo
"agent.trigger.deliver": (jp, next) => (jp.input.agent.plugin === jp.self.id ? foo.send(jp.input.packet) : next()),
```

链 `[y.foo, x.hark, core:ctx-listen]` (`y.foo` 后装):

| 消息 | `y.foo` | `x.hark` | `core:ctx-listen` |
| --- | --- | --- | --- |
| @Foo | 认领, 自己送, 不调 `next` | 不跑 | 不跑 |
| @Hark | 不是我的, `next` | 认领, 自己送 | 不跑 |
| @Claude (本地 Agent) | `next` | `next` | 长轮询 / WS 照旧 |

两个插件同时启用, 放行不报冲突, 停掉任何一个另一个照常。登记表的 `claim` 让宿主替插件守住边界: 切面对 `claim` 不归它的入参不调 `next` 视为出错, 按第 3.8 节降级, 所以 `y.foo` 写错了也截不走 Hark 的包

### 3.5 链由谁的切面组成

插件按账号启用 (`tenancy` 按账号独享, #200), 所以一条链里有哪些切面取决于 "这次调用和哪些账号有关"。每个切点在登记表写 `subject` 与 `reach`:

| 切点 | 主体账号 (`subject`) | 还有谁的切面能进 (`reach`) |
| --- | --- | --- |
| `message.beforeSave` `agent.mention.parse` | 发送人 | 群主 |
| `push.decide` `push.deliver` | 收件人 | 群主 (只对本群的消息), 部署主人 |
| `agent.trigger.fire` `agent.trigger.deliver` `prompt.render` `agent.reply.notify` | Agent 的颁发者 | 群主 |
| `agent.kinds` `ui.*` | 看界面的账号 | 部署主人 |
| `perm.check` | 资源所有者 (群主, 消息作者) | 部署主人 |
| `sched.*` `ingest.adapt` | 部署主人 | 无 |

规则:

- 主体账号自己启用的切面一定进链; 别的账号启用的切面只有清单写了对应 `reach` 才进, 且放行页单独列出 "会影响本群成员的推送" 这类条目
- `reach: room-owner` 的切面只在该群的连接点进链, 拿到的 `jp` 按插件 `data:` 权限裁剪, 看不到成员的提醒设置与别的群
- 群成员在群信息页能看到 "本群生效的插件切面"; 成员自己的 `user` 层仍在最外 (第 10 节第 3 问)
- 这把现在 pipeline "只按主人的启用执行, 子账号的推送切不了" (盘点第 1 节) 换成按切点声明, 并接到 `tenancy`: 数据仍按账号独享, `reach` 只决定切面挂到谁的调用上

### 3.6 列表型切点: 一组操作

"操作" 是主人原话里的第一类。消息长按 / 右键菜单, 会话行左滑与长按, 输入卡 + 菜单都是一组操作, 皮只能包住或换掉整块, 插件要的是往组里加一项, 去一项, 改一项。

- 登记 `shape: "list"`: 结果是 `{ id, label, icon, danger?, when?, run }[]`, `run` 是一个动作切点 id (`msg.forward`) 或插件命令
- 切面拿到 `next()` 的列表后增删改: `[...await next(), { id: "x.hark.ask", label: "问 Hark", run: "x.hark.ask" }]`, `(await next()).filter((a) => a.id !== "core:recall")`
- 每一项的行为本身也是切点: `msg.forward` (正文 `转发自 ...`), `msg.recall`, `chat.pin`; 改一项的行为切它的动作切点, 不改列表
- 第一批: `ui.msg.actions` (消息菜单, 现在 `client/web/src/core/msg-actions.ts` 与两端菜单), `ui.chat.row.actions` (会话行, 安卓 `RowActions.kt` `enum RowAct`, Web `ChatRow.tsx` 的 `quick` / `menu`), `ui.composer.more` (输入卡 +, #565); 客户端不跑插件代码, 插件的项是声明式, 由服务端排好随 `ui-skins` 下发

### 3.7 内部源码也走切点 (自己吃自己的狗粮)

- 现在写死的行为整体搬成 `core:<名字>` 切面, 用同一个 `aop.register` 挂上; 业务代码只调 `aop.run("<切点>", jp)`, 不直接调默认实现
- 关掉内置行为 = 外层一个 `replace` 或一个对相关入参不调 `next` 的 `around`; 内核不为任何插件写 `if`
- 内部之间也能叠: 项目提醒 (`core:notify-modes`) 包在规则引擎 (`core:rules`, 就是 `server/src/rules/builtin.ts` `BUILTIN_RULES` 加用户规则) 外面, 两段都是切面, 顺序写在登记里

### 3.8 隔离与降级

- 每个切面单独 try: 抛错或超时就当它不存在, 用它收到的入参调 `next` 继续, 错误计数进可观测
- 入参深拷贝 (现在 pipeline 已这样); `modify` 的返回值只留 `writes` 字段且类型不变 (`sameShape`)
- `modify` 没调 `next`, 或 `around` 对 `claim` 不归自己的入参没调 `next`, 视为出错, 按上一条降级
- 同步切点 (每条消息都过的) 只收纯内存切面: 不查库, 不出网, 不跨 DO, 预算见 `.agents/skills/hx-aioa-plugin/references/budget.md`
- 连续出错超过阈值的切面自动跳过并在插件详情页标红, 主人可一键停用

### 3.9 权限: 谁能切哪里

- 清单里声明的每个切面都要过放行, 放行页列出 "它切了哪些点, 什么模式, 影响谁 (`reach`)"
- 登记表 `tiers` 给每个来源的上限; 敏感点 (`perm.check`, `prompt.render` 里带密钥的段, `push.deliver`) 对第三方只给 `observe` 或只许收紧
- `perm.check` 上非 `core` 的切面只能把允许改成拒绝; 放宽只给主人私有源, 且算高危权限, 放行时单独确认
- 切面拿不到它没权限读的数据: `jp` 里的消息, 群, 账号按插件 `tenancy` 与 `data:` 权限裁剪

### 3.10 可观测: 能查某个切点挂了谁

- `GET /api/v1/aop/points`: 全部切点, 各自的链长与最近错误
- `GET /api/v1/aop/points/{id}?uid=&room=`: 这个主体账号在这个群的整条链 (顺序, 来源, 插件, 模式, `reach`, 调用 / 短路 / 出错次数, 内存计数, 不落库)
- 结果里带 "谁定的": 推送判定的 `reason` 写成最后一个改它的切面 (`x.hark: 自定义推送`), 两端 "为什么没响" 可以直接显示
- 插件详情页加 "它切了哪些点"; Web 开发模式 `?aop` 在界面上标出每个 UI 切点 id 与它的皮
- CLI `hxaioa aop ls [切点]` 给 Agent 查

### 3.11 Agent 归属与插件加种类

切面要认出 "这个 Agent 是我的", 宿主要能放开 Agent 种类。现在外接令牌 `CtxGrant` (`hxc_`, `protocol/src/v1/ctx.ts`) 与群密钥 (`hxk_`) 都没有归属插件的字段, `AgentKind` 是封闭联合 `"local" | "cloud-user" | "cloud-poll"` (`protocol/src/v1/agent-kinds.ts`, `TOKEN_AGENT_KINDS` `isTokenKind`, 安卓 `proto/AgentKinds.kt` `enum class AgentKind`)。

归属 (P2 落地):

- `CtxGrant` 与群密钥加 `plugin?: string`, 只由宿主写, Agent 与别的插件改不了
- 写入有两条路: (1) 插件经服务端 SDK `svc.agents.issue({ kind, name, scope })` 颁发, 宿主把调用方插件 id 写进 `plugin`; (2) 主人在 "接入 Agent" 窗口或 Agent 详情里选 "交给插件管理", 只列出已启用且切了 `agent.*` 的插件, 改选与取消同样经这里
- 切面里比的是 `jp.self.id` (宿主注入), 不写插件 id 字面量; `jp.self.agents` 是绑定给本插件的 Agent 列表 (按主体账号裁剪); 登记表 `claim: (i) => i.agent.plugin` 让宿主核对短路边界 (第 3.4 节)
- 插件停用或卸载: `plugin` 保留, 链里没了它的切面, Agent 退回内置送达; 重新启用即恢复

插件加种类:

- 类型放开成内置加插件两族, 插件种类带命名空间, 撞不了内置 (`PluginId` 是新加的品牌类型, 由清单校验产出):

```ts
type CoreAgentKind = "local" | "cloud-user" | "cloud-poll";
type PluginAgentKind = `${PluginId}:${string}`;
type AgentKind = CoreAgentKind | PluginAgentKind;
```

- 插件种类在清单 `provides.agentKinds: [{ id: "x.hark:hark", base: "cloud-user", label, line, permsMax }]` 声明; `base` 必须是内置种类, 凭据 (`hxc_` / `hxk_`), 路由与权限上限按 `base` 走, `permsMax` 只能比 `base` 窄
- `agent.kinds` 切点的结果是 `AgentKindInfo[]`, 插件种类经它出现在两端接入窗口; `TOKEN_AGENT_KINDS` `isTokenKind` 改成按 `base` 判
- 两端解析: 未知的 `x:y` 种类按服务端下发的 `AgentKindInfo` 画 (名字, 说明, 图标), 行为按 `base`; 安卓 `AgentKind` 从 `enum` 改成 `sealed` (`Core(enum)` + `Plugin(id, base)`), Web 同理

## 4. 服务端切点

第一批登记这些, 覆盖盘点里的 H1 到 H22。"现在" 一列是搬成 `core:` 切面的那段代码

| 切点 | 入参 → 结果 | 同步 | 现在 | 期 |
| --- | --- | --- | --- | --- |
| `message.beforeSave` | 信封 → 信封或丢弃 | 是 | `message.beforeSend` pipeline | P1 |
| `agent.mention.parse` | (发送人, 正文, 引用, `mentions`) → `mentions` + 接力深度 | 是 | 引用回复算不算 @ `bots.ts` `implicitMentionsAllowed`, 深度 `hopAfter`, 机器人不能 @全体 `ctx/send.ts` (H17) | P2 |
| `push.decide` | (消息或事件, 收件账号, 提醒设置, 来源 `kind`) → `{ ring, channels, reason, title, body, delayMs, bucket }` | 是 | `notifyOf` + 规则引擎 + `push.route` (H4); 标题正文 `PUSH_TITLE` `notify.ts` `N 条新消息: ...`, 兜底表 `FALLBACK` 与 `FALLBACK_DELAY_MS`, 聚合窗口 `aggregateWindowSec` (H14) | P2 |
| `push.deliver` | 推送任务 (通道, 收件人, 标题, 正文) → 送达与否 | 否 | `core.push.transport` + 内置通道 (mipush, wxpusher, webpush, ws) | P1 |
| `agent.trigger.fire` | (消息, Agent 凭据) → 触发与否 + 触发包 | 是 | `ctx/service.ts` `fires` `packetOf` (H6) | P2 |
| `agent.trigger.deliver` | (触发包, Agent 含 `plugin`) → 已送达 | 否 | 长轮询 / WS 推包, 巡群等 `next` (H7) | P2 |
| `agent.kinds` | 账号 → `AgentKindInfo[]` | 是 | `AGENT_KINDS` (H1), 放开见第 3.11 节 | P2 |
| `agent.reply.notify` | (云 Agent 回复或超时) → 提醒 (正文, 时机, 路由) | 否 | `cloud-agent/watch.ts` `notifyPluginGroup` 的文案与 30 分钟超时, `CLOUD_AGENT_ROUTE` (H8 H13) | P3 |
| `prompt.render` | (提示词 id, 变量) → 正文 | 是 | 提示词书与拼装, 接入语 (H2 H3); 核心 skill `skills/hx-aioa` 的文件也是它的 id (`skill:hx-aioa/<文件>`), CLI 装 skill 时经它取 (H18) | P3 |
| `perm.check` | (谁, 动作, 资源) → 允许 / 拒绝 + 原因 | 是 | `ownerSees` `ctxSees` `permsAllowed` 门控 (H10); 撤回删除 `mayRecall` `mayAdmin` `RECALL_WINDOW_MS`, 信息流写入 `feedGuard` (H16) | P3 |
| `msg.recall` | (消息, 操作人, 撤回或删除) → 墓碑 | 否 | `recall.ts` 墓碑文案 `TEXT_RECALLED` 与静默路由 (H16) | P3 |
| `msg.forward` | (消息们, 目标) → 新消息 | 否 | 服务端补 "转发自", Web `msg-actions.ts` `forwardText` (H15) | P4 |
| `agent.patrol.next` | (群, 群密钥) → 这一轮的消息 | 否 | `api-agent-next.ts` | P3 |
| `sched.tick` | (节拍) → 要跑的任务列表 | 否 | `cron.ts` (H9) | P3 |
| `sched.alarm` | (闹钟名) → 处理 | 否 | `timer-jobs.ts` `runTimer` 的分派: 兜底, 聚合, 确认超时, 迁移, 插件闹钟 (H19) | P3 |
| `ingest.adapt` | (来源 id, 请求) → 事件 | 否 | `adapters/index.ts` `runAdapter`, `hooks.ts` `isHookAdapter` (H20); 插件加适配器 = 认领自己来源 id 的 `around` | P3 |

推送只有一条路:

- 所有推送都经 `push.decide` → `push.deliver`, 入参带来源 `kind` (`chat` `event` `agent-gui` `cloud-agent`); 现在绕开的两条 (Agent GUI 审批 `agent-gui.ts` `pushOf` 直接 `d.push`, 云 Agent 回复提醒 `watch.ts`) 在 P2 同一波改走切点 (H13)
- 正文与时机在 `push.decide` 的结果里: "使用我们自定义的方式推送" 能改文字, 改通道, 推迟或合并, 不只是响不响
- 推送判定收归服务端: 现在 Web 与安卓各自按本机规则算一遍 (H5), 服务端被切了手机照样响。`push.decide` 的结果随消息帧下发 (`ring` `reason` `title` `body`), 两端只照着做: `notifyOf` 从两端删掉, 安卓 `:link` 通知正文 `NotifyText.kt`, Web 页内提醒 `page-alert-model.ts` 与安卓 `MessageBanner.kt` 改为按下发的标题正文画 (P2 同一波, 按 "迁完调用方再删旧接口")
- 两端各算一遍的其它纯逻辑 (未读, "需要我", 撤回时限, H22) 同样处理: 结果由服务端算好随帧下发, 或登记为 `run: "both"` 的声明式切点; 迁之前由 `check-aop` 的行为文件棘轮防新增

## 5. UI 切点: 皮

客户端不执行插件代码 (两端都没有动态加载, 这条不变), 所以插件的皮是声明式的, 内部源码的皮是代码; 两者在同一条链上

### 5.1 切点

- 登记在 `protocol/src/v1/ui-kit.ts` 旁边的 `UI_POINTS`, id 形如 `ui.<界面>.<部位>` (`ui.chat.message`, `ui.chat.composer`, `ui.group.header`, `ui.theme`); 一组操作用列表型切点 (第 3.6 节)
- 两端每个 Kit 件与页面的关键部位用同一个 id 包一层: Web `withPoint("ui.chat.message", Bubble)`, 安卓 `Point("ui.chat.message") { Bubble(..) }`; 不包的部位就是写死, 按第 7 节查
- 现有插槽 `mounts` 是 "往空位放内容", 皮是 "包住已有的东西", 两者并存

### 5.2 一层皮能做什么

```json
{ "point": "ui.chat.message", "when": { "sender.kind": "cloud" },
  "props": { "tone": "accent" },
  "wrap": { "type": "section", "title": "Hark", "children": [{ "type": "slot" }] } }
```

- `props`: 改这个件登记过的属性 (现在 `core.chat.renderer` 的 4 个旋钮变成它)
- `wrap`: 用 `plugin-view` 节点树包一层, 新增节点 `{ "type": "slot" }` 代表里面那层
- `replace`: 换成一棵节点树; `hide`: 不画; 带 `when` 的都只对匹配的那部分生效, 可叠
- 主题令牌 (`core.theme.base`) 变成 `ui.theme` 上的皮

服务端按看界面的账号把每个切点的皮排好 (同第 3.3 节), 随 `plugin-contrib` 一起下发 (`GET /api/v1/ui-skins?client=`, 带 ETag); 客户端从里往外套: 先画 Kit 件, 再套第一层, 再套第二层

### 5.3 两层皮走一遍

1. 插件 A (`x.hark-skin`) 在 `ui.chat.message` 上给云 Agent 的消息包一层: 上方加 "Hark" 标题
2. 插件 B (`y.frame`) 在同一切点声明 `after: ["x.hark-skin"]`, 即 "在 A 之后套上去, 包在 A 外面" (第 3.3 节), 给整条消息加一圈强调色边框
3. 服务端排出链 `[y.frame, x.hark-skin, core:bubble]` (从外到内), 下发
4. 两端画 `core:bubble` → 套 A → 套 B, 看到的是 "带边框的, 带 Hark 标题的气泡"; B 包住的是 A 的结果, 这就是皮上再盖一层
5. `?aop` 下悬停气泡, 显示 `ui.chat.message: y.frame > x.hark-skin > core:bubble`
6. A 被停用, 链变成 `[y.frame, core:bubble]`, 边框还在, 标题没了; B 不用改

## 6. 主人的例子走一遍: @ Hark 不走内置推送

场景: 主人接入了云 Agent "Hark" (插件 `x.hark`), 群里任何人 @ Hark, 都不走系统自带的推送, 改由 Hark 插件自己的方式送达。"推送" 有三段, 都可切

| 段 | 内置做法 | 切点 |
| --- | --- | --- |
| 把 @ 送到 Hark 手上 | 长轮询 / WS 推触发包, 或等巡群下一轮 | `agent.trigger.deliver` |
| 群里的人响不响, 走哪条通道, 什么文字 | `notifyOf` 三态 + 规则引擎 | `push.decide` |
| 用 Hark 自己的方式送到人 | mipush, wxpusher, webpush | `push.deliver` |

绑定 (第 3.11 节): 主人在 "接入 Agent" 窗口接入 Hark 时选 "交给插件 x.hark 管理" (或 Hark 插件自己经 `svc.agents.issue` 颁发), 令牌记下 `plugin: "x.hark"`, `jp.self.agents` 里就有它

插件清单

```json
"aspects": [
  { "id": "x.hark.deliver", "point": "agent.trigger.deliver", "mode": "around" },
  { "id": "x.hark.quiet", "point": "push.decide", "mode": "around", "reach": ["room-owner"] },
  { "id": "x.hark.push", "point": "push.deliver", "mode": "around", "reach": ["room-owner"] }
]
```

插件代码

```ts
const CHANNEL = "x.hark";
aspects: {
  "agent.trigger.deliver": (jp, next) => (jp.input.agent.plugin === jp.self.id ? hark.post(jp.input.packet) : next()),
  "push.decide": async (jp, next) => {
    const { msg, to } = jp.input;
    const ats = msg.mentions ?? [];
    const atHark = jp.self.agents.some((a) => ats.includes(a.mention));
    // 没 @ Hark, 或也 @ 了这个人 / @全体: 按内置走, 不误伤 "@Hark @张三"
    if (!atHark || ats.includes(to) || ats.includes(MENTION_ALL)) return next();
    const r = await next(); // 先听内置与收件人设置的: 本来就不响的保持不响
    return r.ring ? { ...r, channels: [CHANNEL], reason: "Hark 自定义推送" } : r;
  },
  "push.deliver": (jp, next) => (jp.input.channel === CHANNEL ? hark.notify(jp.input.to, jp.input.title, jp.input.body) : next()),
}
```

一条消息的路径: A 在主人的群里发 "@Hark @张三 帮我看下日志"

1. `message.beforeSave` 链跑完, 入库; `agent.mention.parse` 给出 `mentions = [ctx:<Hark 令牌>, 张三]`
2. `agent.trigger.fire` 的 `core:ctx-fires` 判定 Hark 被触发, 给出触发包
3. `agent.trigger.deliver` 链 (主体 = Hark 的颁发者 = 主人) `[x.hark.deliver, core:ctx-listen]`: 令牌 `plugin` 是 `x.hark`, 切面认领, 用 Hark 的通道发出去, 不调 `next`; 内置长轮询与 WS 不动
4. 对每个收件人跑 `push.decide`。`x.hark` 是主人启用的, 清单声明 `reach: room-owner`, 主人是群主, 所以它进本群每个成员的链: `[user, x.hark.quiet, core:notify-modes, core:rules]`
   - 张三: 被 @ 了, `x.hark.quiet` 直接 `next`, 系统推送照常响
   - 李四 (提醒设置 "全部消息"): 内置本来要响, 改成通道 `x.hark`, 原因 "Hark 自定义推送"
   - 王五 (只 @ 我时提醒): 内置不响, 原样不响
5. 李四的 `push.deliver` 链 `[x.hark.push, core:transport]`: 通道是 `x.hark`, 由 Hark 插件自己送达, 系统厂商推送不发; 判定随消息帧下发, 两端照做, 列表显示原因
6. 发 "@Claude 看下" (没 @ Hark): 三段都走 `next`, 和今天一样; 在别人当群主的群里, `x.hark` 只进主人自己的链
7. 主人查 `GET /api/v1/aop/points/push.decide?uid=<李四>&room=<群>` 看到 `x.hark.quiet (around, room-owner, 调用 12, 短路 0, 出错 0)`; Hark 插件挂了 (抛错), 降级回内置, 消息照样送到, 照样提醒

同时装了管 Foo 的 `y.foo`: 两个 `around` 各认领各的 (第 3.4 节), 不冲突。内核这边一行 `if (hark)` 都没有, 前提是第 3.3 节的可叠与第 3.11 节的归属, 两者都已写进设计

## 7. 防止再犯: 规则与检查

- 根 `AGENTS.md` 与各目录 `AGENTS.md` (含 `cli/` `skills/` `templates/plugin-index/`, 私有源仓库同步) 顶部的硬规则 "万物皆插件 = 处处可切面"
- 交互评审与盲审第 7 问: "这次改动里用户能看到或能改变的行为, 有没有具名切点; 没有就是写死"

本 PR 起就生效的强制:

- `ixd-gate` (`tools/ixd-gate.mjs` `SPEC_SECTIONS`): 功能阐述必须有 `### 切点` 段且不空; 确实不挂切点写 `无, 理由: ...`, 只写 "无" 拦下; 自测覆盖缺段, 空段, 无带理由, 无不带理由
- `check-aop` (`tools/check-aop.mjs`, 棘轮 `tools/aop-ratchet.json`, CI `.github/workflows/aop.yml`, 本机 `pnpm run check:aop`):
  - 直调棘轮: 名单 `DIRECT` 里的默认实现 (`AGENT_KINDS` `notifyOf` `notifies` `fires` `implicitMentionsAllowed` `CLOUD_AGENT_ROUTE` `PUSH_TITLE` `sendFallback` `BUILTIN_RULES` `runAdapter` `feedGuard` `RECALL_WINDOW_MS`) 在定义文件以外被引用的次数按文件记, 只减不增; 新文件里出现一次就失败
  - "行为文件" 的判定: `server/src/**/*.ts`, `protocol/src/v1/*.ts`, `client/web/src/core/*.ts`, 安卓 `app/src/proto/kotlin/**/*.kt` (两端各算一遍的纯逻辑) 中不是测试, 自测, mock, 生成物的文件。已有的记在棘轮 `files`; 新增的必须在 `registered` 写它挂的切点 id 或 `写死: <理由>`, 由评审在 PR 里放行, 否则失败
  - 变少或删掉只提示, `node tools/check-aop.mjs --write` 重写棘轮, diff 由评审看
- P1 登记表落地后加: 每个切点有 `core:` 默认切面和至少一个测试 (内核切面与插件切面各一); `DIRECT` 改从登记表生成; 清单 `aspects` 校验 (切点存在, 模式不超过来源上限, 顺序无冲突, `reach` 合法); 新 Kit 件没有 UI 切点 `check:kit` 失败

## 8. 分期

| 期 | 做什么 | 依赖 | 验收 |
| --- | --- | --- | --- |
| P0 | 本文档, 总议题, AGENTS.md 与评审清单规则, `ixd-gate` 查 `### 切点`, `check-aop` 棘轮 | 无 | 本 PR |
| P1 | `aop.ts` 登记表 (含 `subject` `reach` `claim` `shape`), 服务端 `aop.run` 与链缓存, 可观测接口; 现有 `message.beforeSend` `push.route` `core.push.transport` 迁成切点, 同一波删旧扩展点 | P0 | 旧插件测试照过; `GET /aop/points` 列出链; 两个测试插件在同一切点各自短路不冲突 |
| P2 | 主人的例子: `agent.mention.parse` `agent.trigger.fire` `agent.trigger.deliver` `push.decide` (正文与时机, 旁路收归, 结果随帧下发, 两端删本机 `notifyOf`), `push.deliver` 插件通道, `agent.kinds` (种类放开), 令牌与群密钥的 `plugin` 归属 | P1 | 第 6 节逐步在本地 wrangler + 真 CLI + 两端截图走通: 李四走 Hark 通道, 张三照常响, 安卓 `:link` 不按本机规则响 |
| P3 | `prompt.render` (含核心 skill) `perm.check` `msg.recall` `agent.reply.notify` `agent.patrol.next` `sched.tick` `sched.alarm` `ingest.adapt` | P1 | 每个切点一个插件测试 (改, 短路, 抛错降级) |
| P4 | UI 皮与列表型切点: `UI_POINTS`, 两端 `withPoint` / `Point`, `ui-skins` 接口, `ui.msg.actions` `ui.chat.row.actions` `ui.composer.more` `msg.forward`, 主题与渲染旋钮迁成皮, 未读与 "需要我" 收归, `?aop` 标注 | P1 | 第 5.3 节两层皮两端截图一致; 插件往消息菜单加一项, 去一项, 两端截图 |
| P5 | 插件自定义切点, 第三方声明式切面, 市场 CI 全量冲突 | P1 P4 | 两个第三方插件互切的样例过市场 CI |

每期一个或几个 PR, 每个 PR 只迁一族切点, 迁完调用方同一 PR 删旧接口, 同时把棘轮里对应的直调与行为文件降下来; P2 与 P4 改界面, 走交互评审

## 9. 不做

- 不让客户端加载插件代码; 插件的皮与操作项只能是声明式
- 不做通配切点 (按名字或正则补丁任意函数, 如 Vencord): 只认登记过的具名切点, 这样冲突可算, 升级不碎 (#99 调研结论)
- 不为了切而切: 纯展示的常量 (颜色值以外的间距, 动效时长) 归主题与 Kit, 不单独登记
- 本 PR 不写切点运行时; 只落门禁与棘轮两个检查脚本

## 10. 待主人拍板

1. 第三方源 (不能带服务端代码) 能切多深: 只给声明式 (匹配, 改字段, 丢弃, 换皮), 还是异步切点允许 `call` 转给 webhook 或 L3 Agent 当真 Lambda? 推荐后者, 只限异步点
2. 推送判定收归服务端, 结果随帧下发, 两端删掉本机 `notifyOf`: 离线时安卓 `:link` 只能照服务端说的响。推荐收归, 否则切面切不到手机
3. 账号自己的设置 (提醒三态, 改的提示词) 永远在最外层, 能盖过任何插件? 推荐是
4. 群主启用的切面 (`reach: room-owner`) 能切本群成员的推送与 @ 送达? 推荐能: 放行页单独列出, 成员在群信息页看得到, 成员自己的设置仍在最外层; 否则第 6 节对群成员不成立
