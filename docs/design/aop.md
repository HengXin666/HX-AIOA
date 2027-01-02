# 处处可切面 (AOP): "万物皆插件" 的 "皆" 怎么落地

> 状态: 设计已定 (第 10 节五条已按主人规则 "设计取舍按最符合用户意图的最优解直接做" 落定, 2026-12-11); P1 切点运行时 `aop.run` 已落地 (#1168, 见第 3.12 节), 服务端切点全部经它调, 登记表 `AOP_POINTS` 覆盖全部切点; 链缓存, 可观测接口与旧扩展点迁移未做 · 总议题 #578 · 现状盘点见 [aop/inventory.md](aop/inventory.md)

## 0. 主人原话 (2026-12-10)

> 云 Agent 或者所有可选项的提示词, 操作, 权限, 甚至是后续的交互, 都是可以改变的。无论是从插件端还是我们内部的源码, 都能以 AOP (面向切面编程) 模式进行变换。举个例子: 我接入了云 Agent 的 HARK, 希望用户在群里所有 @ 他的操作, 都不会触发 CRI 的消息推送, 而是使用我们自定义的方式推送给他。我指的是这种自由过滤的功能, 相当于这里直接执行了一个 Lambda 表达式, 可以灵活处理。因此, 系统必须具备这种 AOP 面向切面的设计意图。我认为很多地方都应该有这种设计, 才能更方便地为我们的插件提供发挥空间。目前所有的设计和架构, 根本就没有时时刻刻满足我们 "万物皆插件" 的行为。你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。比如, 我这个 UI 渲染是不是也可以 AOP 的? 我给它覆盖一层表皮, 然后别人又可能会在我们覆盖的这层表皮之上再去覆盖一层, 这种就叫 AOP。这叫做插件之间甚至都能被插件联动起来, 我们的自由度是极高的, 你甚至可以去关联到相应的 issue。如果你认为这种意图或者我们的业务需求你总是犯错, 总是被忽略, 你就写清楚, 在 agents.md 文件里面和相应各目录里面的子 agent .md 文件里面。我说过的话, 你就永远不要再第二次犯。

"CRI 的消息推送" 按 "系统自带 (内置) 的推送" 理解。更早的同一意图: #99 目标第 3 条 "插件能改一切: 主题美化, 新增功能, 甚至把某个核心功能整个替换掉", #176 第 4 节 "核心即插件没有落地", 根 `README.md` "万物皆插件"

## 1. 结论

- 每一处可变的行为 (提示词, 操作, 权限, 后续交互, 推送, 定时, UI 渲染) 都是一个**具名切点**; 行为本身是挂在切点上的一串**切面**, 内核写的默认行为也只是其中一个切面 (`core:*`), 没有特权
- 切面只有一种形状: `around(jp, next)`, 拿到上下文与入参, 自己决定调不调 `next`; 这就是主人说的 Lambda。改入参, 改结果, 有条件短路, 整个替换都是它的特例
- 多个切面按层与声明的先后叠成一条链, 外层包内层; **有条件短路的切面可以任意叠** (`mine ? 自己处理 : next()`), 只有声明了 "无条件替换" 的切面互斥 (第 3.3 节); 插件能包住内核, 也能包住别的插件 (插件覆盖插件)
- 每个切点写明 "哪些账号启用的切面进链" (第 3.5 节), 所以群主装的插件能切到群成员的推送
- 服务端切点与 UI 切点同一语义; UI 的切面叫 "皮", 一层包一层; 一组操作 (菜单, 左滑) 是列表型切点, 插件能增, 删, 改其中一项 (第 3.6 节)
- 规则: 新功能不登记切点就是写死, CI 与评审打回; 本 PR 起必需检查 `ixd-gate` 查 `### 切点`, 并用 base 分支的 `check-aop` 对照 base 的棘轮拦新增的直调, 固定路由与未登记的行为文件, 新的 `raise` / `registered` 默认写理由即可合入, PR 打 `需评审` 标签时才要主人发 `## 切面放行` (第 7 节)

和现在的差别: 现在是在 12 个预先挑好的位置 "接插件" (`EXT_POINTS`), 其余写死, 内核自己也绕开扩展点直接调用。现在要求反过来, 默认处处可切, 不可切才要说理由

## 2. 名词

| 词 | 意思 |
| --- | --- |
| 切点 (point) | 一处具名的行为, 形如 `<域>.<动作>` (`push.decide`); 有入参类型, 结果类型, 运行端, 主体账号, 预算, 谁能切 |
| 切面 (aspect) | 挂在某个切点上的一个函数或一份声明, 来源是内核, 官方插件, 私有源插件, 第三方插件或账号自己 |
| 链 (chain) | 某次调用时按顺序排好的切面; 最里面是 `core:` 的默认实现 |
| 皮 (skin) | UI 切点上的切面: 改属性, 包一层, 换掉或藏起 |
| 连接点 (jp) | 一次调用的上下文: 切点 id, 主体账号, 入参 (`jp.input`: 属于主体的跟主体走, 消息上下文所有链一样且只读), 只读的环境 (消息, 群, 发起人), 当前切面自己 (`jp.self`, 跟启用这个切面的账号走: 插件 id, 启用人 `uid`, 它的服务, 启用人名下绑定给它的 Agent); 见第 3.5 节 |
| 主体账号 | 这次调用 "替谁做事": 推送是收件人, 发消息是发送人, @ 送达是 Agent 的颁发者; 链由主体账号与相关账号启用的切面组成 |

## 3. 统一切点模型

### 3.1 切点登记表 (唯一真源)

新增 `protocol/src/v1/aop.ts` 的 `POINTS` 表, 两端与服务端都从它读; 它是**内置**切点的唯一真源, 插件自定义的切点写在各自清单的 `provides.points` (同样带 `input` / `output` 契约), 宿主启用时并进同一张表。每个切点一行

```ts
type PointDef<I, O> = {
  run: "server" | "client" | "both";
  sync: boolean;               // 同步点只收纯内存切面 (热路径)
  shape: "value" | "list";     // list: 结果是一组带 id 的项 (操作菜单), 见第 3.6 节
  subject: Subject;            // 主体账号是谁, 见第 3.5 节
  reach: readonly Reach[];     // 除主体自己外, 还有谁启用的切面能进链
  claim?: (input: I) => readonly PluginId[]; // 入参归属哪些插件 (如被 @ 的 Agent 绑定的插件), 短路只对只归属自己的入参有效
  input: Schema<I>;            // 入参契约: 每个字段的类型与种类 (Field), 宿主在每层 next 前校验
  output: Schema<O>;           // 结果契约: 同上, 每层返回后校验; 第三方声明式 when / set 也只认这里的字段
  monotone?: "deny-wins";      // perm.check 这类: 非 core 切面只能收紧, 宿主强制 (第 3.9 节)
  tiers: Record<Source, Mode>; // 各来源最多能拿到哪种模式
  budgetMs?: number;           // 异步点的单个切面超时, 只算它自己的时间, 不含 next 里的
};
type PointMap = { "push.decide": PointDef<PushIn, PushOut>; /* ... 每个内置切点一行 */ }; // aop.run 与 Advice 按 id 取 I / O, 写错切点或结果形状编不过
type Schema<T> = { [K in keyof T]-?: { type: FieldType; kind: Field } }; // FieldType 沿用 plugin-v2 的 FIELD_TYPES
type Field = "ctx" | "list" | "scalar" | "trail";
// ctx: 只读的上下文, 改了宿主还原; 哪些字段算 ctx 由各切点的 input 定 (push.decide 里正文与 mentioned 是 ctx, message.beforeSave 里正文是可写的 scalar)
// list: 通道, 操作项; scalar: ring, title, delayMs; trail: reason, 每层追加一句
type Source = "core" | "official" | "private" | "third" | "user";
type Mode = "observe" | "modify" | "around" | "replace"; // 能力从小到大
type Subject = "sender" | "recipient" | "issuer" | "viewer" | "resource-owner" | "deploy";
type Reach = "room-owner" | "deploy-owner" | "agent-issuer"; // agent-issuer 见第 10 节第 5 条
type Write = { field: `in.${string}` | `out.${string}`; add?: readonly string[]; remove?: readonly string[]; set?: true }; // 清单里 modify 与 around 都要声明, 入参与结果同一套
```

- `observe`: 不进链, 链跑完后拿到入参与最终结果的只读快照 (`Object.freeze` 的深拷贝), 没有 `next`, 返回值不收; 所以旁听的切面改不了入参, 也短路不了任何人 (现在的 `listens`)
- `modify`: 必须调 `next`, 只能改清单 `writes` 声明的入参与结果字段 (现在的 pipeline)
- `around`: 可以调也可以不调 `next`; 改入参与改结果都按它声明的 `writes` 合并 (第 3.3 节), `ctx` 字段谁也改不了, 不整份覆盖; 这是 Lambda, **可以与任意多个 `around` 叠在同一切点**; 不调 `next` 的短路受 `claim` 约束 (第 3.4 节)
- `replace`: 无条件替换, 宿主根本不给它 `next` (类型上就没有), 它里面的切面永远不跑; 只有它互斥

插件也能登记自己的切点, id 用自己的命名空间 `<插件 id>.<动作>`, 写在清单 `provides.points`; 别的插件就能切它, 这就是 "插件之间被插件联动"。现在 skill 里 "插件不能自定义扩展点" 一句随 P5 删掉

### 3.2 切面的形状

```ts
type Advice<P extends keyof PointMap> = (jp: JoinPoint<In<P>>, next: (input?: In<P>) => Promise<Out<P>>) => Out<P> | Promise<Out<P>>;
type Replace<P extends keyof PointMap> = (jp: JoinPoint<In<P>>) => Out<P> | Promise<Out<P>>; // replace 没有 next
type Observe<P extends keyof PointMap> = (jp: Readonly<JoinPoint<In<P>>>, result: Readonly<Out<P>>) => void; // 链跑完后旁听
```

before / after 只是写法糖, 内部都转成 around

| 想要 | 写法 | 模式 |
| --- | --- | --- |
| 改入参 | `next({ ...jp.input, x })`, `x` 要在 `writes` 写 `in.x` | `modify` 或 `around` |
| 改结果 | `const r = await next(); return { ...r, y }` | 同上 |
| 有条件短路 (过滤, 静默, 认领自己的) | `mine(jp) ? 自己处理 : next()` | `around`, 可叠; 入参同时归属别的插件时不许短路 (第 3.4 节) |
| 整个替换 | 不调 `next` 且对所有入参都如此 | `replace`, 互斥 |
| 旁听 | 返回值不算数 | `observe` |

服务端插件在 `defineServerPlugin` 里写 `aspects: { "<切点>": advice }`, 清单写 `aspects: [{ "point", "id", "mode", "writes"?, "before"?, "after"?, "reach"? }]` (`writes` 是 `Write[]`, `modify` 与改结果的 `around` 必填; `replace` 不许带 `reach`); 运行时只认清单声明过的, 与现在 pipeline 同规则 (#99 D 方案: 清单可信, 冲突上架前可算)

第三方源不能带服务端代码 (#118), 给它声明式切面: `{ "when": <匹配>, "set": <字段>, "drop": true, "call": "<webhook 或 L3 Agent>" }`。`when` 只用登记表 `input` / `output` 给出的字段做等值与包含判断, 由宿主解释执行; 带 `when` 的声明就是有条件短路, 算 `around`; `call` 只能用在异步切点, 把连接点 (按 `data:` 权限裁过) POST 给插件清单声明的 webhook 或交给 L3 Agent, 回来的结果与代码切面一样按 `writes` 合并, 超时 `budgetMs` 或出错按第 3.8 节降级 (第 10 节第 1 条)

### 3.3 叠加顺序与冲突

链从外到内:

1. `user`: 主体账号自己写的切面 (自定义规则, 主人改的提示词正文, 改选), 永远最外层, 能盖过任何插件 (第 10 节第 3 条)。提醒设置 (三态, 免打扰) **不在这一层**: 它是内层 `core:notify-modes` 的输入 (第 3.7 节), 所以任何插件切面从 `next()` 拿到的 `r.ring` 都已含收件人的设置; 插件对 `ring` 默认只许改成不响 (`tiers`), 收件人在放行页对某个插件勾 "允许它让我响" 才放开, 这个勾本身也是 `user` 层的一条切面
2. 插件层, 按第 3.5 节的来源分四段, 从外到内: 主体账号启用的, 群主启用的 (`reach: room-owner`), 被 @ 的 Agent 的颁发者启用的 (`reach: agent-issuer`), 部署主人启用的 (`reach: deploy-owner`); 每段里后装的在外, 同段按清单 `before` / `after` 拓扑排序, 没声明按插件 id
3. `core:*`: 内核默认实现, 最里面

`before` / `after` 的方向 (与 UI 的皮一致): `after: ["A"]` = 我在 A **之后**套上去, 也就是**包在 A 外面**: 我先拿到入参, 我调 `next` 才轮到 A, A 的结果先回到我手里; `before: ["A"]` = 我在 A 里面。

入参与结果字段的合并 (宿主不信切面交给 `next` 的整份入参, 也不信它返回的整份结果, 按登记表 `input` / `output` 的 `kind` 与清单 `writes` 合并; `modify` 与 `around` 同一套):

| 种类 | 例子 | 切面要声明 | 宿主怎么合并 |
| --- | --- | --- | --- |
| `ctx` | `push.decide` 的正文, 发送人, `mentions`, `mentioned` | 不能声明 | 只读; 交给 `next` 的入参里这些字段一律换回原值, 改了记一次出错; 所以外层改不掉 "这条消息 @ 了 Foo", 内层 `y.foo` 永远看得到 |
| `list` | `out.channels`, 操作项 | `{ field, add: [值], remove: [值] }` | 宿主拿它返回的和它从 `next` 拿到的 (入参则是和它收到的) 比: 多出来的项只收在 `add` 里的, 少掉的项只收在 `remove` 里的, 去重; 声明了但这次没动的就不动; 越界的项宿主还原, 记一次出错 (第 3.8 节) |
| `scalar` | `out.ring` `out.title` `out.body` `out.delayMs` | `{ field, set: true }` | 只收声明过的字段; 没声明的改动丢掉, 记出错 |
| `trail` | `out.reason` | 不用 | 每层追加一句 `<插件 id>: <原因>`, 不覆盖; 两端 "为什么" 显示整串 |

所以改同一个列表字段的两个切面各加各的, 谁也抹不掉谁: 外层返回 `channels: [CHANNEL]` 这种整组覆盖, 内层 `core` 给的 `ws` 与别的插件加的通道都会被宿主还原, 并记它出错; 两个 `around` 改同一个标量与两个 `modify` 一样按下面的 `order` 冲突算, 不因为能力更大就不查

冲突 (沿用内核排序与冲突检测, `server/src/plugins/kernel.ts` `contributions`; `modify` 与 `around` 同一套, 按 `writes` 算):

- 成环: `order` 冲突
- 两个切面 `set` 同一个 `scalar` 却没声明先后: `order` 冲突 (结果取决于顺序); 声明了先后就外层赢, 放行页告警 "y.foo 的 title 会被 x.bar 盖掉"
- 一个切面 `remove` 的值正是同链另一个切面 `add` 的值: `order` 冲突, 要声明先后 (外层赢), 放行页告警 "x.bar 会删掉 y.foo 加的通道 y.foo"
- 两个 `replace` 落在同一条链上: `replace` 冲突; `replace` 与它里面的切面同时启用: 放行页提示 "y.foo 被 x.bar 整个替换, 不会运行"
- `add` 与 `add`, 各写各的字段, 只有 `trail`: **不冲突**; 有条件短路的 `around` 每个只处理自己认领的入参, 别的交给 `next`, 先后由层与 `before` / `after` 定, 没声明时按插件 id 排, 结果确定

跨账号的冲突 (链按 (主体账号, 群, 切点) 拼, 群主经 `reach` 带进来的切面与成员自己的切面只在那个群的链里碰上):

- 带 `reach` 的切面不能是 `replace` (清单校验拒), 所以 "成员自己的 `replace`" 与 "群主带进来的 `replace`" 碰不上; 要整个替换别人的推送只能用有条件的 `around`
- 其余冲突 (`set` 同一标量, `remove` 掉对方 `add` 的值) 在启用时双向查: 群主启用带 `reach` 的切面时对照本群成员已启用的, 成员启用时对照本群群主带进来的; 查到列为放行页告警, 不拒; 输赢按层定 (第 3.5 节, 主体自己启用的段在外, 成员赢)

同一账号内的冲突放行时拒, 市场 CI 全量算。排好的链按 (主体账号, 群, 切点) 缓存, 相关账号启用, 停用, 改选, 放行时重算, 每条消息不重排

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

两个插件同时启用, 放行不报冲突, 停掉任何一个另一个照常。登记表的 `claim` (`agent.trigger.deliver`: `(i) => [i.agent.plugin]`; `push.decide`: 本条消息 @ 到的 Agent 归属的插件) 让宿主替插件守住边界, 短路 (不调 `next`) 只在一种情况下合法:

| `claim(入参)` | 不调 `next` | 原因 |
| --- | --- | --- |
| 正好只有它自己 | 合法 | 这份入参只归它, 里面的切面本来就不该管 |
| 含它也含别的插件 ("@Hark @Foo" 的 `push.decide`) | 出错, 按第 3.8 节用原入参调 `next` | 外层一短路, 里面 `y.foo` 那份就没了; 只能调 `next` 再按 `writes` 改结果 |
| 不含它 | 出错, 同上 | `y.foo` 写错了也截不走 Hark 的包 |
| 切点没有 `claim` (`message.beforeSave` 的丢弃) | 合法, 但放行页标出 "它短路时里面的切面不跑", 同链两个这样的切面没声明先后算 `order` 冲突 | 结果取决于顺序 |

调了 `next` 再改的越界, 以及改 `ctx` 入参, 由第 3.3 节的合并守住

### 3.5 链由谁的切面组成

插件按账号启用 (`tenancy` 按账号独享, #200), 所以一条链里有哪些切面取决于 "这次调用和哪些账号有关"。每个切点在登记表写 `subject` 与 `reach`:

| 切点 | 主体账号 (`subject`) | 还有谁的切面能进 (`reach`) |
| --- | --- | --- |
| `message.beforeSave` `agent.mention.parse` | 发送人 | 群主 |
| `push.decide` `push.deliver` | 收件人 | 群主 (只对本群的消息), 部署主人, 被 @ 的 Agent 的颁发者 (`agent-issuer`, 只对 `claim` 归它的消息, 群主可在群设置关, 第 10 节第 5 条) |
| `agent.trigger.fire` `agent.trigger.deliver` `prompt.render` `agent.reply.notify` | Agent 的颁发者 | 群主 |
| `agent.kinds` `ui.*` | 看界面的账号 | 部署主人 |
| `perm.check` | 资源所有者 (群主, 消息作者) | 部署主人 |
| `sched.*` `ingest.adapt` | 部署主人 | 无 |

规则:

- 主体账号自己启用的切面一定进链; 别的账号启用的切面只有清单写了对应 `reach` 才进, 且放行页单独列出 "会影响本群成员的推送" 这类条目; 同一个切面经几种 `reach` 都够得着 (主人既是群主又是 Hark 的颁发者) 也只排一次, 按最外的那段排
- `reach: agent-issuer` 的切面只在 `claim` 含它的连接点进链 (这条消息 @ 了颁发者绑给它的 Agent), 别的消息宿主根本不排它
- `reach: room-owner` 的切面只在该群的连接点进链, 拿到的 `jp` 按插件 `data:` 权限裁剪, 看不到成员的提醒设置与别的群

`jp` 里三样东西各跟谁走 (第 6 节李四那一步靠这条成立):

| 部分 | 跟谁走 | 例子 |
| --- | --- | --- |
| `jp.input` 里属于主体的 | 主体账号, 再按切面的 `data:` 权限裁 | 收件人是谁, 收件人的未读; 提醒设置只以 `next()` 的结果出现 |
| `jp.input` 里属于这次调用本身的 (消息上下文) | 不裁剪, 每条链看到的一样 | 正文, 发送人, 群, `mentions`, 以及 `mentioned: { id, kind, issuer, plugin? }[]` (被 @ 的 Agent, 它的颁发者与归属插件, 由 `agent.mention.parse` 给出) |
| `jp.self` | 启用这个切面的账号 (经 `reach` 进链的就是群主或部署主人) | `jp.self.uid` 是启用人, `jp.self.agents` 是启用人名下绑给本插件的 Agent |
- 群成员在群信息页能看到 "本群生效的插件切面"; 成员自己的 `user` 层仍在最外 (第 10 节第 3, 4 条)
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

- 每个切面单独 try, 宿主给的 `next` 至多跑一次: 第二次调用拿到第一次的同一个 Promise, 不重跑里面的链, 写入与推送不会做两遍
- 切面在调 `next` **之前**抛错或超时: 当它不存在, 宿主用它收到的入参调 `next` 继续; 它之后再调 `next` 拿到的是宿主那一次的结果, 返回值丢弃
- 切面在调 `next` **之后**抛错或超时: 宿主不重跑里面, 直接用 `next` 已给出的结果往外交; 超时按它自己花的时间算 (`budgetMs` 不含 `next` 里的时间), 到点时 `jp.signal` (`AbortSignal`) 触发, 它出网与查库都挂在这个信号上
- 错误计数进可观测
- 入参深拷贝 (现在 pipeline 已这样); 每层交给 `next` 的入参与返回的结果都按登记表 `input` / `output` 契约校验字段与类型, 不只看顶层形状 (现在的 `sameShape`)
- `modify` 没调 `next`, `around` 在不许短路的入参上没调 `next` (第 3.4 节), 改了 `ctx` 或 `writes` 没声明的字段, 结果不合契约, 都视为出错: 宿主还原越界的改动 (第 3.3 节), 没调 `next` 的按上面 "之前出错" 处理
- 同步切点 (每条消息都过的) 只收纯内存切面: 不查库, 不出网, 不跨 DO, 预算见 `.agents/skills/hx-aioa-plugin/references/budget.md`
- 连续出错超过阈值的切面自动跳过并在插件详情页标红, 主人可一键停用

### 3.9 权限: 谁能切哪里

- 清单里声明的每个切面都要过放行, 放行页列出 "它切了哪些点, 什么模式, 影响谁 (`reach`)"
- 登记表 `tiers` 给每个来源的上限; 敏感点 (`perm.check`, `prompt.render` 里带密钥的段, `push.deliver`) 对第三方只给 `observe` 或只许收紧
- `push.decide` 的 `ring` 对非 `core` 切面默认只许从响改成不响: 收件人设成不响的, 插件弄不响它; 收件人对某个插件勾了 "允许它让我响" 才放开 (第 3.3 节第 1 层, 第 10 节第 3 条)
- `perm.check` 登记 `monotone: "deny-wins"`, 由宿主强制而不是靠自觉: 非 `core` 切面每一层的结果都和它从 `next` 拿到的取与 (`allowed = inner.allowed && own.allowed`), 不调 `next` 就按拒绝算; 想放宽只能是主人私有源且在放行页单独确认的高危权限 `perm:loosen`, 宿主只对带这条权限的切面跳过取与。`monotone` 的切点入参 (谁, 动作, 资源) 全是 `ctx`, 清单校验拒带 `in.*` 的 `writes`, 所以切面也不能靠改入参 (把 "撤回" 换成 "看") 让内核判成允许
- 切面拿不到它没权限读的数据: `jp` 里的消息, 群, 账号按插件 `tenancy` 与 `data:` 权限裁剪

### 3.10 可观测: 能查某个切点挂了谁 (接口未做)

- `GET /api/v1/aop/points`: 全部切点, 各自的链长与最近错误
- `GET /api/v1/aop/points/{id}?uid=&room=`: 这个主体账号在这个群的整条链 (顺序, 来源, 插件, 模式, `reach`, 调用 / 短路 / 出错次数, 内存计数, 不落库)
- 结果里带 "谁定的": 推送判定的 `reason` 是 `trail`, 每个改过结果的切面追加一句 (`core:notify-modes: 全部消息; x.hark: Hark 自定义推送`), 两端 "为什么没响" 可以直接显示
- 插件详情页加 "它切了哪些点"; Web 开发模式 `?aop` 在界面上标出每个 UI 切点 id 与它的皮
- CLI `hxaioa aop ls [切点]` 给 Agent 查

### 3.11 Agent 归属与插件加种类

切面要认出 "这个 Agent 是我的", 宿主要能放开 Agent 种类。现在外接令牌 `CtxGrant` (`hxc_`, `protocol/src/v1/ctx.ts`) 与群密钥 (`hxk_`) 都没有归属插件的字段, `AgentKind` 是封闭联合 `"local" | "cloud-user" | "cloud-poll"` (`protocol/src/v1/agent-kinds.ts`, `TOKEN_AGENT_KINDS` `isTokenKind`, 安卓 `proto/AgentKinds.kt` `enum class AgentKind`)。

归属 (P2 落地):

- `CtxGrant` 与群密钥加 `plugin?: string`, 只由宿主写, Agent 与别的插件改不了
- 写入有两条路: (1) 插件经服务端 SDK `svc.agents.issue({ kind, name, scope })` 颁发, 宿主把调用方插件 id 写进 `plugin`; (2) 主人在 "接入 Agent" 窗口或 Agent 详情里选 "交给插件管理", 只列出已启用且切了 `agent.*` 的插件, 改选与取消同样经这里
- 切面里比的是 `jp.self.id` 与 `jp.self.uid` (宿主注入), 不写插件 id 字面量; `jp.self.agents` 是启用这个切面的账号名下绑定给本插件的 Agent (跟启用人走, 不按主体裁剪, 第 3.5 节); 被 @ 的 Agent 归谁看消息上下文里的 `mentioned[].plugin` 与 `issuer`; 登记表 `claim` 让宿主核对短路边界 (第 3.4 节)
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

### 3.12 已落地: 切点运行时 `aop.run` (#1168)

- 入口 `aop.run(core, point, input, inner)` (`server/src/aop/run.ts`), `inner` 是这个切点的 `core:` 默认实现; 原来 `server/src/ctx/grant-points.ts` 里 "任一账号启用就进链, 按插件 id 排" 的最小版 `run` 已删, 所有调用点改成 `aop.run`
- 登记表: `protocol/src/v1/aop.ts` 的 `AOP_POINTS` 由按域拆开的 `aop-points-*.ts` 合并 (形状在 `aop-def.ts`), 键与服务端 `GrantPoints` 加 CLI 的 `POINT_*` 一一对上 (单测 `server/test/aop-points.test.ts`, 类型断言 `AopKeysMatch`); 每个切点多两项: `subjectAt` (主体账号 uid 在入参里的点分路径, 如 `grant.uid` `uid` `by`) 与 `reach`
- 组链 (`server/src/aop/chain.ts`): 主体取得到且是本部署账号时, 链 = 主体启用的切面, 再按 `reach` 加群主 (`room-owner`, 入参有群时) 与部署主人 (`deploy-owner`) 启用的 (这两个都是母号), `agent-issuer` 取 `grant.uid`; 同一插件只排最外那段, 段内按插件 id, 有 `before` / `after` 时拓扑排; 经别的账号进来的切面要在清单声明对得上的 `reach`, 带 `reach` 的 `replace` 不进链。主体取不到 (入参没有 uid, 或不是本部署的账号, 如群密钥的定时巡群) 时退回 "任一账号启用" 的旧行为
- 模式与合并 (模式在 `server/src/aop/run.ts` 与同步版 `sync.ts`, 合并在 `merge.ts`): `observe` / `modify` / `around` / `replace` 与 `ctx` / `scalar` / `list` / `trail` 的合并按第 3.1, 3.3 节; `next` 至多跑一次; 第 3.8 节的降级 (next 前出错当它不存在, next 后出错用 next 的结果, `budgetMs` 只算自己的时间并触发 `jp.signal`) 与第 3.4 节的 `claim` 短路约束都在运行时里
- 插件声明: `defineServerPlugin` 的 `aspectMeta: { "<切点>": { mode, writes, before, after, reach, budgetMs } }`; 没声明的旧切面按 `around`, `writes` 视为入参与结果的全部非 `ctx` 字段, 出错照旧往外抛 (现有插件靠 `ApiFail` 回 403 / 409), 所以现有行为不变; 声明过的切面里明确拦下 (`ApiFail`) 算短路, 同样受 `claim` 约束
- 同步切点 (#1168 第 2 块): 登记表 `sync: true` 的点 (`message.beforeSave` `push.decide` `agent.trigger.fire` `agent.mention.parse`) 经 `aop.runSync` (`server/src/aop/sync.ts`): 组链, 排序, 合并与 `aop.run` 同一套, 切面与 `next` 同步返回, 返回 Promise 的切面当出错降级; 空链与没有插件宿主时直接同步调 `core:`, 不多等一拍
- op 切点 (#1168 第 2 块): `runOp(core, opId, input, impl)` (`server/src/aop/op.ts`) = `aop.run(core, "op.<id>.run", ...)`, 契约按段取 `AOP_OP_POINTS`
- 权限切点 (#1168 第 3 块): `perm.check` 是同步点, 经 `server/src/perm.ts` 的 `permCheck` 跑: 先算 `core:` (`permCore`), 链的最里层直接给它, 链的结果与 `core:` 取与 (deny-wins), 插件只能收紧; 看得到群 (`room.see`), 外接令牌读得到群 (`ctx.see`), 颁发权限上限 (`agent.perms`) 都只经它, 每次只在内存里判, 不读写存储
- 还没做的: 内置切点暂未登记 `claim` (群密钥 `ChatAgent.plugin` 是 "由哪个插件安装", 令牌与群密钥的 `plugin` 归属在 P2), `claim` 取不到时不限短路; 契约类型只粗查基本类型与数组; 链按调用现算, 不缓存; `GET /api/v1/aop/points` 未做

## 4. 服务端切点

第一批登记这些, 覆盖盘点里的 H1 到 H24。"现在" 一列是搬成 `core:` 切面的那段代码

| 切点 | 入参 → 结果 | 同步 | 现在 | 期 |
| --- | --- | --- | --- | --- |
| `message.beforeSave` | 信封 → 信封或丢弃 | 是 | `message.beforeSend` pipeline; 已迁 (#1168 第 2 块): `Pipeline.ingest` 经 `aop.runSync`, 旧 pipeline 是 `core:` 那一段 | P1 |
| `agent.mention.parse` | (发送人, 正文, 引用, `mentions`) → `mentions` + 接力深度 | 是 | 引用回复算不算 @ `bots.ts` `implicitMentionsAllowed`, 深度 `hopAfter`, 机器人不能 @全体 `ctx/send.ts` (H17); 已迁 (#1168 第 2 块): 外接令牌回帖 `sendAs` 经 `aop.runSync`, `core:` 是 `send.ts` `parseCore` | P2 |
| `topic.ref.fix` | (群, 发送人, 正文) → 改后正文 + 改了的号 | 否 | #2104 (替掉 #2063 的事后提示 `topic.ref.lint`): 机器人正文落库前光秃本群议题号改写成 `议题#N`, `core:` 在 `bot-mentions.ts` (协议 `fixBareTopics`), 入库 / 回合卡 / 改消息三路共用 | - |
| `topic.settled` | (议题 `Topic`, 结单状态 `done` / `dropped`, 结单人 `by`, now) → `{ todos }` (跟着改了的待办 id) | 否 | #2149: `core:topic-settled` 什么也不做, 在 `server/src/topic/service.ts` `closeTopic` 落库之后经 `server/src/topic/points.ts` `topicSettled` 调; 插件的失败只记日志不影响结单; 待办插件挂一层转 `todo.topic.follow` | 已登记 |
| `topic.state.transition` | (议题, 原 `state`, 新 `state`, 写的人 `by`, `writer` 种类, 验收列表) → `{ allow, why? }` | 是 | #2423: `core:topic-state-gate` (协议 `stateTransitionCore`): 进 `closed` 要全部验收 `yes` 且写的人是验收路径 (评审, CI, 服务端, 主人); `server/src/topic/track.ts` `trackGate` 在改卡与回退前调 | 已登记 |
| `topic.acceptance.judge` | (议题, 一条验收, 原来那条, `by`, `writer`) → `{ allow, why? }` | 是 | #2423: `core:topic-verify-only` (协议 `acceptanceJudgeCore`): `passes` 只认验收路径, 干活的 Agent 只能附 `evidence` | 已登记 |
| `topic.progress.mark` | (改前议题, 改后议题, `by`) → `{ progress }` | 是 | #2423: `core:topic-progress` (协议 `progressMarkCore`): `delivery`, 验收结果, `state` 变了才算真进展, 真才盖 `lastProgressAt` | 已登记 |
| `topic.owner.lease` | (议题, now) → `{ expired, over, to?, apply }` | 是 | #2423: `core:topic-lease-shadow` (协议 `leaseCheck`, `apply` 恒假): 影子模式, 半小时对账记进送达簿 `topicShadow.lease`, 不改负责人; 时长取 L0 #2420 报告 | 已登记 |
| `topic.wait.of` | (议题) → `{ wait: review / external / null }` | 是 | #2423 (替掉 `idle-watch.ts` 的 `idleWaitOf` 文本解析): `core:topic-wait-state` (协议 `topicWaitCore`) 读 `state`; 对账, 自动换人共用 | 已登记 |
| `todo.topic.follow` | (颁发人 `uid`, 议题 `{ id, room, title }`, 原因 `approved` / `done` / `dropped`, 操作人 `by`, 关联行 `TodoLinked[]`, now) → `{ inputs: TodoTopicWrite[] }` | 否 | #2149: `core:topic-follow` 在 `server/src/plugins/todo-topic.ts`: 挑 `topic` 字段等于议题 id (存量行认标题里 `议题#N`) 的待办与看板行, 结单 done → 未完成改已完成, dropped → 改放弃, 评审件点头 (`todo-review.ts` approve) → 待进行 / 挂起改进行中, 说明前加一行原因; 周期待办与评审件行不动 | 已登记 |
| `todo.ledger.rows` | (主人 `uid`, 原话来源 `LedgerSource[]`: 绑定, 原话全文, 关联议题状态) → `{ items: LedgerLinked[] }` | 否 | #2259: `core:ledger-rows` 在 `server/src/plugins/todo-ledger.ts`: 一条原话绑定读成一条待办 (协议 `todo-ledger.ts` 的 `ledgerTodoOf`), 待办插件的界面与读接口渲染前调一次, 不写库; 插件可改标题, 完成判据或删行 | 已登记 |
| `task.done.guard` | (颁发人 `uid`, 写入人 `TaskWriter` agent / review / ci / server / owner, 那一条 `TaskDoneItem`, 证据 `TaskDoneEvidence?` repo#pr@sha 加评审结论与 check 汇总) → `{ allow, why? }` | 是 | #2422: `core:verify-only` 协议 `todo-board.ts` `taskDoneVerifyOnly`: 本来就是 done 或人 / 服务端写放行, 评审与 CI 要评审通过且 check 全绿, Agent 写看板行一律不放行 (提示写 needs_verify 附 PR 链接); 看板写入 `boardWrite` 与待办改状态经 `server/src/plugins/todos.ts` `taskDoneGuard` 同步调; 插件可按分组短路放行或收紧 | 已登记 |
| `task.verify.settle` | (颁发人 `uid`, 仓库, PR 号, sha, 评审 pass / fix, check green / red / pending, Closes 的 issue 号, now) → `{ done }` (改成已完成的看板行标题) | 否 | #2422: `core:board-done` 在 `server/src/ctx/board.ts` `boardDone`: 评审通过且 check 全绿时把这个 PR 的看板行 (link 是它, 或同仓库 issue 在 Closes 里; 待验收或进行中) 以服务端角色经 `task.done.guard` 写 done, 说明带 repo#pr@sha; 证据不齐不动; 代码评审发结论与收到 CI 跑完时调 | 已登记 |
| `push.decide` | (消息或事件, `mentioned`, 收件账号, 来源 `kind`, 调用方建议的路由 `hint`) → `{ ring, channels, reason, title, body, delayMs, bucket }`; `channels` 是 `list`, `reason` 是 `trail` | 是 | `notifyOf` + 规则引擎 + `push.route` (H4); 固定路由 `pipeline.ts:136` `fixed` (H23); 标题正文 `PUSH_TITLE` `notify.ts` `N 条新消息: ...`, 兜底表 `FALLBACK` 与 `FALLBACK_DELAY_MS`, 聚合窗口 `aggregateWindowSec` (H14); 已迁一半 (#1168 第 2 块): 路由判定 (规则引擎 + `push.route` pipeline) 经 `aop.runSync`, 结果暂为 `RouteInfo` (`action` `channels` `rule` `merged` `reason`); 带 `fixed` 的照旧不进链, `hint`, `notifyOf`, 标题正文时机留在下一块; 路由档位 (#1168 第 3 块): 调用方不再写路由字面量, 只给档位 `quiet` / `room` / `loud` 与原因, 落成路由只在 core:rules `rules/engine.ts` `hintRoute`, 下一块档位就是入参 `hint` 的取值 | P2 |
| `push.deliver` | 推送任务 (通道, 收件人, 标题, 正文) → 送达与否 | 否 | `core.push.transport` + 内置通道 (mipush, wxpusher, webpush, ws); 已迁 (#1168 第 2 块): 兜底推送 `runFallback` 经 `aop.run`, 结果 `via` 是实际发了的通道; #1194 起唯一出口是 `Pipeline.push`, Agent GUI 审批推送也经它 (不再直调 Web Push), 内置通道按 `notify.ts` 的渠道注册表 `DELIVERY_CHANNELS` 发; ws 实时帧不经它; 入参 `title` 交给小米推送当标题 (#1168 第 3 块, 原来写死 `PUSH_TITLE`) | P1 |
| `agent.trigger.fire` | (消息, Agent 凭据) → 触发与否 + 触发包 | 是 | `ctx/service.ts` `firesCore` `packetOf`; 触发包正文怎么排 `protocol/src/v1/ctx-render.ts` 经 `prompt.render` (H6); 已迁触发与否 (#1168 第 2 块): `ctx/trigger-fire.ts` `triggerFires` 经 `aop.runSync`, `core:` 是 `service.ts` `firesCore`; 触发包前文已在 `agent.context.compose` | P2 |
| `agent.trigger.deliver` | (触发包, Agent 含 `plugin`) → 已送达 | 否 | 外接令牌: 长轮询 / WS 推包 (H7); 定时巡群已登记 (#752, `server/src/ctx/grant-points.ts`): 入参 (Agent, 群, seq, 发消息的人, 正文, 任务标题, 渲染好的提示词 `agent-patrol-mention`) → `{ handled }`, `core:` 不接 (等下一轮 `next`), 云 Agent 插件对有账号与对话的投进任务对话 | P2 |
| `codereview.verdict` | (run, 轮, 台账, 是否到顶, 作者会话) → `{ verdict: pass / changes, route: done / rollback / final }` | 否 | 代码评审 (#2273, 取代 `agent.workflow.*`): `core:` 协议 `crVerdictOf`; rollback 经 `agent.session.send` 把总评发回作者会话 (提示词 `codereview-rollback`) | 已登记 |
| `workflow.run.start` | (工作流 `Flow`, 触发 `FlowTriggerInfo`, now) → `{ run?, error? }` | 否 | 用户工作流 (#819, `server/src/workflow/flow-run.ts`): `core:` 同一工作流同时只跑一次, 写运行 `flow_run`, 从触发往下推进到第一个要等的地方 (Agent 回合或等我确认); 入口手动运行接口与群消息关键词 | 已登记 |
| `workflow.step.dispatch` | (运行, 工作流, 节点, 令牌 id, 渲染好的提示词, 对话 resume / fresh) → `{ seq?, error? }` | 否 | `core:` 以 "工作流 <名字>" 的身份在群里发 `@<Agent> <提示词>` (带 `data.flow` 标记), 运行记下等这条之后交给桥接转发 (`agent.mention.forward`, fresh 时只给账号新开对话) | 已登记 |
| `workflow.step.done` | (运行, 节点, 回合 done / error, 最后一段回复) → `{ ok, output }` | 否 | `core:` 回合正常落定且有回复才算做完, 输出截到 `FLOW_OUTPUT_MAX`; 由 `CtxService` 回合定稿, 出错, 转发失败时按 seq 认领后调 | 已登记 |
| `workflow.trigger.match` | (工作流, 群, seq, 发消息的人, 正文) → `{ hit }` | 否 | 用户工作流 (#819, 契约在协议 `AOP_POINTS`, `core:` 在 `server/src/workflow/flow-points.ts`): `core:` 触发是关键词模式且正文含关键词 (协议 `flowKeywordHit`); 人发的每条群消息对本群开着的关键词工作流各问一次 | 已登记 |
| `workflow.judge.exit` | (运行, 节点, 判断参数, 上一步输出) → `{ exit }` | 否 | `core:` 协议 `judgeExit` (通过 / 需改都出现取最后出现的, 都没有走 other); 认不出的出口按 other | 已登记 |
| `workflow.confirm.card` | (运行, 工作流, 节点, 卡 `FlowConfirm`: 等确认 / 已继续 / 已停止, 能点的人, 提示, 点的人) → `{ seq? }` | 否 | `core:` 以 "工作流 <名字>" 在群里发卡 (`data.flow.confirm`), 去重键 `flow-confirm:<运行>:<节点>`, 放行或停止后同 id 重发换状态; Web 画成带 继续 / 停止 的卡 (界面部位 `ui.chat.card.flow-confirm`) | 已登记 |
| `workflow.confirm.answer` | (运行, 工作流, 操作人, continue / stop) → `{ allowed, reason? }` | 否 | `core:` 只有创建者能点; 群里卡上的按钮与运行记录抽屉都走它 | 已登记 |
| `workflow.post.send` | (运行, 工作流, 节点, 渲染好的文字) → `{ seq? }` | 否 | `core:` 以 "工作流 <名字>" 的身份把文字发进群 (带 `data.flow` 标记) | 已登记 |
| `workflow.node.kinds` | (账号, 群, 种类表 `FlowKindInfo[]`) → `{ kinds }` | 否 | `core:` 协议 `flowPalette` (除触发外每种一项); 随 `GET /flows/{id}` 下发, 编排器节点库只画它; 插件可删减, 改名, 换说明, 排序 (加新种类要先有节点执行切点, 不在本期) | 已登记 |
| `vcs.pr.comment` | (uid, 仓库, PR 号, 正文) → `{ posted, url? }` | 否 | `core:` 不发; GitHub 授权插件 `hengxin666.gh` 一层以 uid 的授权发 issue 评论, 没授权 `next()` | 已登记 |
| `vcs.pr.event` | (users, 仓库, 动作 opened / synced / reopened / merged / closed, PR 号, 地址, 标题, 正文, head 分支, head / base sha, 目标分支, draft, 作者) → `{ cards }` | 否 | `core:` 什么也不改; GitHub 插件收 `pull_request` webhook 后发 (#612, synced / reopened 与 sha 等字段 #2273), hxoa 插件一层改进度卡 | 已登记 |
| `vcs.pr.thread` | (users, 仓库, PR 号, 动作 created / edited / resolved / unresolved, 串 id, 根评论 id, 评论 id, 回复谁, 文件, 行, 侧, 正文, 作者, 已解决, sender, PR 作者) → `{ handled }` | 否 | #2273: `core:` 没人接; GitHub 插件收 `pull_request_review_comment` 与 `pull_request_review_thread` webhook 后发, 不进消息流 | 已登记 |
| `vcs.pr.read` | (uid, 仓库, PR 号, head, 可选 base) → `{ meta, files, truncated }` | 否 | #2273: `core:` 读不到 (空); GitHub 授权插件 `hengxin666.gh` 一层以 uid 的授权读 PR 标题正文与文件补丁, 给了 base 按 base...head 比; 代码评审动作 show / diff 用 | 已登记 |
| `vcs.pr.threads.read` | (uid, 仓库, PR 号) → `{ threads }` | 否 | #2273: `core:` 读不到 (空); `hengxin666.gh` 一层用 GraphQL 读每串的根评论, 行, 已解决与最近 30 条评论; 代码评审跟进轮与答复轮据它给讨论与认新回复 | 已登记 |
| `vcs.pr.file.read` | (uid, 仓库, ref, 路径) → `{ text? }` | 否 | #2273: `core:` 读不到; `hengxin666.gh` 一层以 uid 的授权读某提交的一个文件, 太大或读不到为空; 代码评审动作 file 用 | 已登记 |
| `vcs.checks.read` | (uid, 仓库, sha) → `{ checks }` (green / red / pending / unknown) | 否 | #2422: `core:` 读不到 (unknown, `server/src/vcs/pr-read.ts` `checksRead`); `hengxin666.gh` 一层以 uid 的授权读这个提交的 check-runs 汇总; 代码评审通过后判能不能写完成用 | 已登记 |
| `vcs.checks.event` | (users, 仓库, sha, 挂着它的 PR 号, conclusion, at) → `{ handled }` | 否 | #2422: `core:` 没人接 (`server/src/github/vcs-points.ts` `emitChecks`); GitHub 插件收 `workflow_run` completed webhook 后发, 不轮询; 代码评审插件一层在这个 PR 评审通过且审的就是这个提交时读 check 汇总, 过 `task.verify.settle` | 已登记 |
| `codereview.finding.gate` | (评审轮, Agent 交的结果, 台账) → `{ rejected, ops }` | 否 | #2273: `core:` 整份放行不写台账 (`server/src/codereview/points.ts`); 有拒收整份退回并占重交次数, 锚点 / 证据 / 预算核对在后续切片 | 已登记 |
| `codereview.run.schedule` | (PR 事件, 仓库配置, 现有评审记录, now) → `{ due?, skip?, reopen?, close? }` | 否 | #2273: `core:` 关掉与合入记 close, 重开把 closed 拉回 idle, 草稿, 已停, 到顶, head 没变的跳过, 其余排 `due = 现在 + 2 分钟` (`server/src/codereview/schedule.ts`); 插件挂在 `vcs.pr.event` 外面, 只对启用了这个仓库的账号排, 配置在内存里 | 已登记 |
| `codereview.reviewer.pick` | (uid, 仓库, PR 号, 轮号, 模式, 选人范围, 排除的账号) → `{ grant?, token?, name?, mode, why? }` | 否 | #2273: `core:` 铸本轮令牌 (只读, 插件群范围, `actions` 只放 submit), 经 `ctx.dispatch.agents` + `ctx.dispatch.pick` 选可派的第一个并绑目标, 要工作区没接上降为 diff, 没人可派收回令牌 (`server/src/codereview/pick.ts`); 不发会话, 开轮记下令牌后再经 `agent.session.send` 发 | 已登记 |
| `codereview.pool.options` | (uid) → `{ options: {value, label}[], errors? }` | 否 | #2273 r8: 插件页仓库配置 "派给哪个云 Agent 分组" 下拉的候选, 值存 `cr_repo.pool` 并作 `ctx.dispatch.agents` 的 `group`; `core:` 账号每个网关的全部分组, 名字带网关与上级路径 (`server/src/codereview/pool.ts`); 插件可增删或改名 | 已登记 |
| `github.trend.sync` | (uid, `syncedAt`, `errors`, now, 看的人的时区) → `{ state: ok / stale / partial / none, at, behindHours, failed, label }` | 否 | #2074: `core:` 协议 `githubTrendSync` + `githubTrendSyncLabel` (超过 `GITHUB_TREND_STALE_MS` 算落后, 有失败部分算部分失败); 服务端插件界面 (每日动态卡, 单仓库) 经 `aop.run` 调 (`server/src/github/vcs-points.ts`), 两端没有切点运行时时直接调协议 core 实现 (安卓 `GithubTrendSync.kt` 照抄并单测核对) | 已登记 |
| `agent.kinds` | 账号 → `AgentKindInfo[]` (每种带可选的产品清单: 名字, 图标, 网页指引) | 是 | `AGENT_KINDS` (H1), 放开见第 3.11 节; 接入窗口的产品清单与品牌图标 `CTX_PRODUCTS` `CLOUD_PRODUCTS` `BRANDS` `productBrand` (H24) 成为它的默认值, 插件追加产品是对列表字段 `add`; 已迁 (#1168 第 2 块): `GET /chats/{channel}/ctx` 的 `featured` 与在读名单的种类经 `aop.run`, 结果暂为 `{ kinds, featured }` 两个 scalar; 颁发校验已收口 (#1168 第 3 块): `server/src/ctx/mention.ts` `agentKinds` 是唯一的 `core:`, 颁发时拿外接令牌的种类按结果里凭据为 `token` 的认, 产品按结果里种类的 `family` 认; 两端常量表还没收口 | P2 |
| `agent.reply.notify` | (云 Agent 回复或超时, hxoa Agent 动态) → 提醒 (正文, 时机, 路由) | 否 | `cloud-agent/notify.ts` `notifyPluginGroup` 的文案与 `cloud-agent/watch.ts` 的 30 分钟超时, `CLOUD_AGENT_ROUTE` (H8 H13); `hxoa/watch.ts` 的提醒标题与 `WATCH_EVERY_MS` (H13) | P3 |
| `notice.emit` | (收件账号 `uid`, 原来源 `via`, 种类 `kind`, 档位 `level`, 正文, 所属群 `room`, 去重键 `key`, `retract`) → `{ posted }` | 否 | 所有服务发给人的系统提醒 (#1743): `core:notice-levels` (`server/src/notice/emit.ts`) 按档 `need_me` 进收件箱 (主人 `system` 群, 子号 `self:<uid>:system`) 并全通道推送, `result` 静默进所属群, `log` 是执行日志, 不生成消息; 发送者只有 `system:notice` ("通知"), 原来源只作标题前标签; `retract` 撤掉同 key 那条。插件 `ctx.notify` (`notifyPlugin`), `systemNotice`, hxoa 断线, 共享邀请, 项目审批, GitHub 同步都经它; 新的直发点由 `check-aop` 的 `systemNotice` / `notifyPlugin` / `coreEmit` 棘轮拦 | 已登记 |
| `prompt.render` | (提示词 id, 变量) → 正文 | 是 | 提示词书与拼装, 接入语 (H2 H3); 触发包与巡群给 Agent 读的聊天记录正文 `ctx-render.ts` (`[bot]` 标记, `CTX_TZ_OFFSET_MIN`, "聊天记录", H6) 的 id 是 `ctx.render`; 核心 skill `skills/hx-aioa` 的文件也是它的 id (`skill:hx-aioa/<文件>`), CLI 装 skill 时经它取 (H18) | P3 |
| `prompt.model` | (提示词 id, 特化模型) → 生效正文 | 是 | 已落地 (#1780): 设置里选的特化模型 (内置预设或继承父模型只存 diff 的 B 模型) 按模型链取正文, `core:` 是 `server/src/prompts/store.ts` `PromptStore.resolved` (协议 `spec-model.ts` `resolveSpec`), `PromptStore.textIn` 经 `aop.runSync`; `prompt.render` 在它之后代入变量 | 已做 |
| `perm.check` | (谁 `uid`, 动作 `room.see` / `ctx.see` / `agent.perms`, 资源: 群 `channel`, 范围 `scope`, 种类 `kind`, 权限 `perms`) → `{ allowed, reason }`; `reason` 是 `trail` | 是 | `ownerSees` `ctxSees` `permsAllowed` 门控 (H10); 已迁 (#1168 第 3 块): 业务代码只经 `server/src/perm.ts` 的 `permCheck` (`seesRoom` `ownerSeesRoom` `ctxCanSee` `kindPermsOk`), `core:` 是 `permCore`; 单调收紧 (deny-wins): 结果与 `core:` 取与, 只有明确 `allowed: false` 算数, 插件只能收紧不能放宽; 撤回删除 `mayRecall` `mayAdmin` `RECALL_WINDOW_MS`, 信息流写入 `feedGuard` (H16), 操作人账号 `authorOf` 还没迁 | P3 |
| `msg.recall` | (消息, 操作人, 撤回或删除) → 墓碑 | 否 | `recall.ts` 墓碑文案 `TEXT_RECALLED` 与静默路由 (H16); 已迁文案 (#1168 第 2 块): `removeMessage` 判权之后经 `aop.run`, 结果 `title`, 路由固定不响铃 | P3 |
| `review.register.match` | (群, seq, 主人 uid, 是不是主人本人, 原文, @ 到的 Agent) → `{ hit, kw?, lv?, owner?, issue? }` | 否 | 评审件登记 (#2025, `server/src/plugins/todo-review.ts`): `core:` `matchCore` 只认主人本人的话, 按协议 `reviewHit` (关键词表, L1-L3, 没写按 L2) | 已登记 |
| `review.gate.check` | (uid, 标题, 合并后的 review) → `{ missing }` | 否 | `core:` 协议 `reviewMissing` (图, 实截 / 示意标注, 直接链接, 负责人, 决策选项), 缺项原样列出, 空壳不进待评审 | 已登记 |
| `review.transition` | (谁, 是不是主人, 动作, review, 缺的项, 理由 / diff / 原话) → `{ review?, deny? }` | 否 | `core:` 协议 `reviewStep` 按状态表 `REVIEW_MOVES` 走一步 (点头驳回只主人本人, 驳回要理由, 重提要 diff); 规则见 `docs/features/review-item.md` | 已登记 |
| `topic.child.write` | (议题, 谁, 现有子项, 要写的子项) → `{ children, deny? }` | 是 | 议题子项 (#2426 L7, 开发类待办与看板行并进议题 `children[]`): `core:` 协议 `topicChildWriteCore` 按 id 合并, `after` 只许指向本议题子项且不成环 (`server/src/converge/points.ts`); 看板各写入方写完经 `converge/write.ts` `boardWritten` 调 (#2495) | 已登记 |
| `topic.gate.set` | (议题, 谁, 是不是主人本人, now, 现在的关卡, 要走到的状态) → `{ gate?, deny? }` | 是 | 议题关卡 (#2426, 评审件并成 `gate`): `core:` 协议 `topicGateSetCore`, 点头与要改只归主人本人, 只有待评审能走; 存量评审件回填按 `gateOfReview` 保留点头人与时间; 评审件登记与流转后经 `converge/write.ts` `reviewToGate` 调 (#2495) | 已登记 |
| `need_me.collect` | (uid, now, 分诊表, 条目) → `{ items }` | 是 | "需要我" 唯一入口 (#2426): `core:` 协议 `needMeCollectCore` 五类 (关卡, 任务, 提问, 事件, @我) 同 id 留最新, 去掉分诊 (设置键 `needMeTriage`, 服务端存) 藏起来的, 按类排序; `GET /api/v1/need-me` 经它, 两端用同一个 core (安卓照抄) | 已登记 |
| `turn.attach` | (群, 谁, 带的议题?, 本群未归类议题?) → `{ topic?, open? }` | 是 | 回合挂议题 (#2426): `core:` 协议 `turnAttachCore`, 没带议题的挂本群 "未归类", 没有就回 `open` 让服务端新开; 只对新回合; 现接在 `bridgeCore` 带议题的派活 (#2495), 没带议题的自动挂未归类待主人定 | 已登记 |
| `topic.unsorted.list` | (群, 看的人, now, 令牌表) → `{ items }` | 是 | 未归类视图 (#2426 遗留): `core:` 协议 `unsortedListCore`, 本群接了网关账号, 整群范围 (没挂议题), 没过期的派活, 新的在前, 最多 50; 人读群议题列表 (`GET /chats/{channel}/topics`) 时带 `unsorted`, 两端议题页 "未归类" 一组; 只读, 不开议题 (`server/src/converge/unsorted.ts`) | 已登记 |
| `topic.unsorted.attach` | (令牌, 操作人, 议题?, 是否派活人, 是否群主, now) → `{ deny? }` | 是 | 未归类挂到议题 (#2594): `core:` 协议 `unsortedAttachCore`, 令牌须仍在未归类, 议题在本群且进行中, 只放行派活人或群主; 放行后 `POST /ctx-grants/{id}/attach` 经 `moveBridge` 把范围收进议题, 两端未归类行尾 挂到议题 (`server/src/converge/attach.ts`) | 已登记 |
| `migrate.domain` | (uid, 迁移方式 project / tag, 域, 群位置) → `{ moves }` | 是 | 域并入项目 (#2426): `core:` 协议 `migrateDomainCore` 只出计划不写库; `GET /api/v1/converge/inventory?mode=` 只读出清单与计划, 主人在 issue 上选了方式才写库 | 已登记 |
| `migrate.domain.apply` | (uid, 要写的步骤) → `{ steps, deny? }` | 是 | 域迁成项目写库前最后一关 (#2541): `core:` 协议 `migrateApplyCore` 原样放行; 插件可删步 (某些域先留着) 或回 deny 拦下; `POST /api/v1/converge/migrate` 调 (`server/src/converge/migrate.ts`) | 已登记 |
| `ingest.mail` | (解析好的信 `MailInput`, 入口 `via`, 去重键, 主人) → `{ id, delivered, channel?, fresh, same? }` | 否 | 收信 (#1408): `core:` 是 `server/src/mail/ingest.ts` 的 `writeMail` (精简正文, 验证码, 冒充, 级别, R2 原文, 写邮件群 `ev`, 原样重投一行不写时 `same`); 邮件插件 `hengxin666.mail` 包一层: 转发过的去重键短路, 之后记 D1 索引, 新信按规则转发; 入口 CF 邮件路由, `POST /mail`, HX-Email Webhook | 已登记 |
| `mail.rule.match` | (信 `MailInfo`, 标题, 规则表) → `{ hits }` | 否 | 邮件规则匹配 (#2284): `core:` 是协议 `rulesHit` (按顺序, 命中带 `stop` 的截断); 插件可加命中或去掉; Worker 收信时转邮箱 (`server/src/mail/edge.ts`) 在 Hub 之前没有 core, 用同一个 `rulesHit` 但切不到 | 已登记 |
| `mail.forward` | (信, 目标 `{chat}` / `{email}`, 操作人) → `{ ok, id? }` | 否 | 邮件转发 (#2284): 手动转与规则命中都经过; `core:` 转进群用 `server/src/mail/rules.ts` 的 `forwardMail`, 手动转邮箱用 `server/src/mail/send.ts` 的 `sendMailOut` (send_email, 纯文本不带附件); 规则命中的邮箱目标由 Worker 收信时 `forward()`, 不进这个切点 | 已登记 |
| `msg.forward` | (消息们, 目标) → 新消息 | 否 | 服务端补 "转发自", Web `msg-actions.ts` `forwardText` (H15) | P4 |
| `agent.patrol.next` | (群, 群密钥) → 这一轮的消息 | 否 | `api-agent-next.ts` | P3 |
| `sched.tick` | (节拍) → 要跑的任务列表 | 否 | `cron.ts` (H9) | P3 |
| `sched.alarm` | (闹钟名) → 处理 | 否 | `timer-jobs.ts` `runTimer` 的分派: 兜底, 聚合, 确认超时, 迁移, 插件闹钟 (H19) | P3 |
| `cloud-agent.forbidden.retry` | (颁发人, 网关, 账号, 第几次换, 上游原话) → 换 IP 重试与否, 换完等多久 (`waitMs`, #1053) | 否 | `cloud-agent/rotate.ts` `rotateCore` (#861, 表见 `docs/design/workspace-mapping.md` 切点段) | #861 |
| `ctx.dispatch.pick` | (外接令牌, 带额度的列表, 本地行 `locals?`) → 排好的可派列表 `pick` 与统计 `stats`, 可派的本地行 `local?` (#2492 影子, 不进 `pick`) | 否 | 协议 `agent-pick.ts` 的 `dispatchPickCore`, 本地一侧 `agent-local.ts` 的 `localPickCore` (在线, 未阻塞, 能力够; 没在干活, 额度多的在前) (已接入空闲有额度 > 已接入额度未知 > 未使用有额度 > 未使用额度未知, 忙与额度用完的不进, 同档剩得多的在前, 名字不参与); `GET /ctx/agents?pick=1` 与 CLI `ctx agents --pick` / `ctx dispatch auto` 用 (#1158) | #1158 |
| `agent.adapter.resolve` | (产品 id) → `AgentAdapter` | 否 | 协议 `agent-adapters.ts` 的 `agentAdapterOf` (内置登记表: `HarkAgentAdapter`, 没登记的用 `BaseAgentAdapter`); 产品间不同的行为 (会话走法 `manualSession` / `sessionVia`, 颁发收紧 `grantScope`, 指南 `guide`, 接入窗口 `connectDrop` / `connectNote`, `bareMessageId`, `ipRefused`, 进度卡 `cardOrigin` / `cardFacts`) 只在适配器里; 插件 around 认领自己的产品 (`p === mine ? 我的 : next()`) 或包住已有实现改一项。服务端 `adapterFor`; 两端与协议纯函数读内置表, 插件改不到 (#1167) | #1167 |
| `ctx.dispatch.recycle` | (外接令牌, 网关, 标了额度用完的 agentId) → 移了的 `moved` | 否 | `ctx/quota-out.ts` 的 `recycleCore` (不忙, 没有有效桥接令牌指着, 在 `AIOA使用中` 或 `未使用` 下的移到 `未使用/<平台>/额度用完`, 名字不动, 一个网关一次写; 没有要移的不发写请求); 带额度查列表看到读数剩 0, 派活收到 402 时触发, 插件可改成只标不移 (#1158 P3) | #1158 |
| `ctx.idle.scan` | (主人 uid, 此刻) → 卡点 `items` 与整站无人干活 `idleAll` | 否 | `ctx/idle-run.ts` 的 `scanCore` 收事实 (主人的桥接, 有桥接或调度令牌的群里的进行中议题, 派活失败记录, 看板, 议题关联 GitHub 状态), 判定是 `ctx/idle-watch.ts` 的 `idleJudge`: 无人干活或待报到超过 30 分钟, 看板进行中但负责人空闲, 关联 issue/PR 全关可结单; 半小时 cron 触发, 插件可加减条目或改去重键 (#1783) | #1783 |
| `ctx.idle.alert` | (主人 uid, 群, 要 @ 的调度方, 卡点, 正文) → `sent` | 否 | `ctx/idle-run.ts` 的 `alertCore`: 以 "调度提醒" 身份在群里发静音消息, 只 @ 调度方 (议题发起的 Agent, 看板派活方, 群里的调度令牌), 不 @ 主人不推送; 插件可改正文, 改送达方式或静默 (#1783) | #1783 |
| `ctx.advance.plan` | (主人 uid, 此刻) → 可派 `ready[]` 与挂着的 `held[]` | 否 | `ctx/advance.ts` 的 `planCore`, 判定 `advanceReady`: 派活方看板行待开工, 有前置且都 `done`, 议题没有有效负责人租约 (`owner.lease`, #2423), 不在等主人, 预算没熔断; 半小时对账前跑, 插件可加减条目 (#2424) | #2424 |
| `ctx.advance.pick` | (主人 uid, 一条可派, 人员池, 这一轮已派过的, 本地行 `locals?`) → 候选顺序 `order`, 本地候选 `local?` | 否 | `ctx/advance.ts` 的 `pickCore`: 复用 `ctx.dispatch.pick` 的排序 `rankDispatch` (空闲有额度 > 未使用), 已派过的不再选; 本地行按 `localPickCore` 排, 结果行只记 `local` 不真派 (#2492); 插件可按能力过滤 (#2424) | #2424 |
| `ctx.advance.send` | (主人 uid, 可派, 候选, 开关 `ctx.advance.mode`, 派活方令牌) → `CtxAdvanced` | 否 | `ctx/advance.ts` 的 `advSendCore`: 影子只记第一个候选; `on` 先过 `ctx.dispatch.gate`, 按顺序经 `ctx.dispatch.send` 发, 成了回写看板行 `who` / `doing` 并以 "推进器" 在群里说明 (#2424) | #2424 |
| `ctx.stall.judge` | (主人 uid, 令牌, 最近指纹, 阈值?) → `{stalled, candidate, same}` | 否 | 协议 `stallJudgeCore`: diff 哈希 + 测试通过数 + 工具调用序列末尾连续不变算候选, 主人设置 `ctx.stall.after` 配了且够数才算停滞; 指纹只在内存 (`ctx/stall.ts`), 没指纹不判 (#2424) | #2424 |
| `ctx.budget.check` | (主人 uid, 议题, 预算, 已花费, 此刻) → `ok` 或 `over` | 否 | 协议 `budgetCheckCore`: 议题卡写了的 `turns` / `tokens` / 截止各比一次; 回合落定时 `ctx/budget.ts` 记一回合, 超了议题转 `failed:budget`, 群里响铃说一条 (#2424) | #2424 |
| `ctx.dispatch.gate` | (主人 uid, 出口, 发起方, 群?, 议题?, 目标?) → 放行或 `{paused, reason}` | 否 | `ctx/dispatch-gate.ts` 的 `gateCore`: 主人设置 `dispatch.paused` 为真一律拦, 议题预算熔断拦这个议题的; 出口 (`ctx dispatch`, 开桥接, 群里 @ 转发, 对账换人, 取消重开, 推进器) 调 `passGate`, 被拦的在群里留 "已暂停, 未投递"; `tools/check-dispatch-gate.mjs` 拦没先过它的发送调用 (#2424) | #2424 |
| `hub.detect` | (主人 uid, 线程与账本快照, 此刻) → 命中 `hits` (`{kind, key, room, topic?, thread?, parties, evidence, measure?}`) | 否 | `ctx/hub-detect.ts` 的 `hubDetect`: 乒乓, 等待环, 超轮, 超 `reply_by`, 租约过期, hop 超限; 由 `ctx.idle.scan` 的 core 同一轮调, 插件可补快照 (`snap` 可写), 加减命中 (#2421) | #2421 |
| `hub.shadow` | (主人 uid, 命中) → 只记的 `shadow` 与放行的 `pass` | 否 | `ctx/escalate.ts` 的 `shadowCore`: 阈值报告 `HUB_LIMITS_REPORT` 为 null (L0 报告前) 全部只记进送达簿, 不升级 (#2421) | #2421 |
| `hub.escalate` | (主人 uid, 命中, 级别, 快照, 调度方) → 收件人, 正文, 双方立场, 推荐选项 | 否 | `ctx/escalate.ts` 的 `escalateCore`: 第一级 @ 总调度, 第一级送出过了 `escalateAfter` 进第二级 "需要你看" (不 @ 调度方); 出口仍是 `ctx.idle.alert` (#2421) | #2421 |
| `ctx.dispatch.agents` `ctx.dispatch.send` `ctx.dispatch.reply` `ctx.dispatch.patch` | (外接令牌, 请求) → 可调度的网关 Agent (带分组, 额度, 按分组 / 额度满过滤, #877) / 发出的 messageId / 回复 / 改名移组后的 Agent | 否 | `ctx/dispatch.ts` 的 core (#861 #877, 表见 `docs/design/workspace-mapping.md` 切点段) | #861 |
| `agent.grant.reconfigure` `agent.workspace.provision` `agent.workspace.grant` `agent.grant.handover` `agent.workspace.check` | (令牌, 操作人, 新范围 / 权限) → 放不放行; (令牌, 开通请求) → 逐项核验 | 否 | `ctx/grant-points.ts` 的 core; 开通由 hxoa 与 gh 切面各补自己的项 (表见 `docs/design/workspace-mapping.md` 切点段); 换令牌 (自动换人, 取消重开) 时 hxoa 把旧令牌的直授搬给新令牌; 自检回报 (core 写调用者令牌 wsCheck, 能不能干活只看 wsBlockOf) | #1212 #1726 #1899 #2024 |
| `agent.grant.delegate` | (调用令牌, 子接入, 新范围 / 权限) → 放不放行 | 否 | `ctx/children.ts` 的 `delegateCore`: 只认调用令牌接进来的子接入, 不改自己, 权限子集, 范围在内 | #1241 |
| `agent.quota.low` `agent.quota.switch` | (外接令牌, 群, 用得最多的一项, 已用百分比, 预警线) → 群里那一行或静默 / (用完的令牌, 群, 原因 (读数到 100% 或回合失败的上游原话), 卡点, 同组同群候选与剩余百分比) → 接手的令牌 id, 那一行, 或静默 | 否 | `ctx/quota-watch.ts` 的 `lowCore` / `switchCore` (#894, 文案与选人在协议 `agent-quota.ts`) | #894 |
| `agent.local.status` `agent.local.pool` `agent.local.ctl` `agent.local.swap` | (本地令牌, 上报 working / blocked / caps / quota, 上次状态) → 新状态 / (颁发人, 名下令牌) → 人员池本地行 / (发令令牌, 目标令牌, cancel 或 resume) → 信箱帧或拒绝 / (令牌, 状态, 最早没 ack 的指令, 在线, 心跳超时 `lost?` 与最近心跳 `beat?`) → 影子换人记录 | 否 | `ctx/local-status.ts` `local-pool.ts` `local-ctl.ts` `local-swap.ts` (协议 `agent-local.ts`, CLI 侧 `cli/src/ctx-local.mjs`); 影子期只记不换 | #2419 |
| `thread.open.allow` | (发起方令牌, 接收方令牌, 议题, 模式, 议题负责人?) → `{allow, why?}` | 否 | `ctx/thread-points.ts` 的 `openAllowCore`: 接收方看得到议题, 收 @, 允许发起方的颁发人 @ 它; 移交要发起方是议题负责人 (协议登记在 `aop-points-thread.ts`) | #2425 |
| `thread.deliver` | (线程, 这条消息, 发送方, 接收方?, 要 @ 的 id, 多收件人升级要 @ 的全部 `mentions?`, 群, 正文) → `{via: listen / bridge / none, ev?}` | 否 | `deliverCore`: 落成议题里 @ 接收方 (多收件人升级 @ 全部, #2545) 的一条消息, 本地 Agent 经 listen 触发包, 接了网关的云 Agent 经桥接转进对话 | #2425 |
| `thread.ack.check` | (线程, 复述方令牌, 交接包, 复述) → `{ok, why?}` | 否 | 影子: 只记不拦, ok 恒真; 复述与交接包是否对得上的判定等 #2420 的样本 | #2425 |
| `thread.escalate.route` | (颁发人 uid, 线程, 原因, 父线程?, 议题负责人的上级?) → 升级给谁 `to`, 多个收件人时 `rcpts?` | 否 | `escalateRouteCore`: 父线程的发起方, 再议题 `owner.parent`, 到顶是颁发人 (主人) 本人; 插件给 `rcpts` 就发给全部 (#2545) | #2425 #2545 |
| `thread.escalate.claim` | (线程, 这次升级, 接手人令牌, 接手人名字) → `{allow, why?, notice?, mentions}` | 否 | `ctx/thread-points.ts` 的 `claimCore` (#2545): 没人接手就放行 (先到先得), 别人接过给原因 (409); 提示 "<名字> 接手了升级 (<原因>, 线程 <id>)" @ 其余收件人, `ctx/thread.ts` `claimThread` 以线程系统身份静音发 | #2545 |
| `thread.result.writeback` | (颁发人 uid, 线程, 被接受的结果?, 那条 accept, 议题) → 议题卡改动 `{story?, delivery?, acceptance?}` | 否 | 协议 `threadWriteback` (#2501): 委派 / 移交 / 会诊的结果证据并进 `delivery`, 交接包验收落到 `acceptance` 只附证据, 来龙去脉加一行; 评审的 accept 写 `acceptance[].passes`; `ctx/thread.ts` 经 `patchTopic` 写卡 (评审以 writer=review 走验收路径) | #2425 #2501 |
| `thread.transfer.owner` | (颁发人 uid, 线程, 议题, 现负责人?, 发起方, 接收方, 接收方名字, 此刻) → 新负责人或 `why` | 否 | 协议 `threadTransferOwner` (#2501): 移交线程接收方 ack 后负责人换成接收方, `parent` 记发起方, 租约按原时长顺延; 负责人已不是发起方就不改 | #2501 |
| `ctx.hop.overflow` | (令牌, 消息, 接力深度, 上限, 所属线程?) → `{escalate, notice?, mentions}` | 否 | 影子: `ctx/thread.ts` 的 `hopOverflow`, firesCore 因 hop 超限没触发时调; 断链照旧, 账本记一条 escalate hop, 议题里留 "接力超过 N 层已停, 请改用协作线程"; 阈值等 #2420 的分布 | #2425 |
| `cloud-agent.run.fail` | (颁发人, 网关, replyTo, 网关原因 `upstream_unreachable` / `quota_limit` / `auth` / `other`, 原话, 额度) → 派活状态的 `reason` 与回合卡那一行 | 否 | 协议 `cloudRunFailOf` (#1055: `upstream_unreachable` → `network`, 原话带 `hark_forbidden` / 403 → `ip`; `quota_limit` → `no_quota`; `auth` → `auth`; 其余 `send_fail`; 见 `docs/features/cloud-agent-webhook.md` 第 16 节) | #1055 |
| `cloud-agent.bridge.watch` | (颁发人, 盯梢 id, BotArk 会话消息地址与令牌, 盯到何时, 回调地址 / id / 密钥, 回调体) → 接手的连接 `by` | 否 | 不接 (CF 照旧轮询); hxoa 插件交给推送开着且在线的 hxoad (`PUT /v1/admin/watch`), 接手后 CF 只留 31 分钟兜底 (#1407), 兜底从 hxoad 最后一次回音算, DO 回收后的冷行重建后再交一次 (#1974) | #1407 |
| `cloud-agent.runs.store` | (颁发人, op: put 整行覆盖写 / get 取一条 / list 按接入取近期 / drop 删这些接入的, 行或键) → 存下的连接 `by`, 读到的行 | 否 | Hub 发送表 (同表同口径); hxoa 插件交给推送开着且在线的 hxoad (`/v1/admin/pstore/cloud-agent.runs`, 7 天过期), 不行交给下一层; 第一次经 hxoad 存成功时搬走 Hub 表近 7 天的存量 (#1439) | #1439 |
| `store.vps.call` | (主人, 命名空间, 一次 get / put / list / delete) → 记录 / rev / 还有没有 / 条数 | 否 | 回 503 "没有可用的 VPS 存储"; hxoa 插件转主人固定一台推送已登记的 hxoad 的 pstore 永久命名空间 (`/v1/admin/pstore/{ns}`, #1441), 信息流已读信号 `aioa.feed_signal` 与标签 `aioa.feed_tags` 用它 |
| `store.vps.reach` | (主人) → Worker 直连主人 VPS 存储的地址 `base` 与加密过的管理令牌 `token` | 否 | 回空 (Worker 不直连, 照原路进 Hub); hxoa 插件给存插件数据那台 hxoad 的地址与库里那份密文 (同 TOKEN_SECRET 加密, Worker 解开), 只在 Hub 回给 Worker 的内部头里走; 交接包 (`aioa.handoff`) 在 Worker 直接存取用它 (#23241) |
| `agent.replace.apply` | (原授权, 操作人, `{action, target?, product?, wait?}`) → `CtxReplaced` (当前步与状态) | 否 | `ctx/replace.ts` 的 core: 七步 (预检, 影子颁发, 送达接入语与续接摘要, 等报到, 原子切换, 宽限 10 分钟可撤回, 收尾吊销) 与每步失败回滚; 插件可收紧预检, 改结果或整个替换 | #2153 |
| `agent.turn.load` | (颁发人令牌, 群, 来源 id, `bridge:<seq>`) → 这一回合还在的卡 `TurnSlot[]` (每张带消息, 在 ev 里 (插件路径: 首段插过) 的 seq > 0, 还只在插件后端的 seq 为 0, `lost` 休眠前开的) | 否 | `core:turn-load-ev`: 按去重键从 ev 读 (`ctx/send.ts` `turnSlots`); 云 Agent 插件: DO 内存 (醒来先从插件后端拉回) 里有这一回合就给它, 没有交给 core (`cloud-agent/turn-live.ts`) | #22166 |
| `agent.turn.store` | (颁发人令牌, 群, 去重键, 来源, 这一步改了的卡 `TurnWrite[]`, 引用 seq, `durable`, `settle`) → 写了几张 | 否 | `core:turn-store-ev`: 经 pipeline 按去重键写 ev (开张插, 首段删旧插新, 中间版只发实时帧, 落定原地写记 rev, #1350 #1463; `ctx/send.ts` `writeTurn`); 云 Agent 插件: 进行中的存主人 VPS (`store.vps.call` 命名空间 `cloud-agent.turns`) + DO 内存 + 临时帧 `turn`; 第一张首段那一刻插一行 ev 把位置定住 (只插, 不发 DELETE, 同 id 同去重键), 之后只改 VPS 与临时帧; 落定经 pipeline `settle` 原地写那一行 (记 rev, 回执的 @ 带在它上面 `data.rcpt`), 拆出的 `#2..` 落定时各插一行, 再删 VPS 副本发 `turn_gone`; VPS 写不进时这一回合整份退回 core (首段那一行原地写, `durable`) | #22166 |
| `agent.turn.steps` | (颁发人, 网关, 那次转发, 盯梢游标, 此刻的会话 `CloudMessage[]`) → 步骤 `MsgCardStep[]`, 计划, 等批准 | 否 | `core:turn-steps`: 本回合带 id 的工具调用成步骤 (按 id 原地改), 最后一次待办类工具输入成计划, 游标后还在生成那条的 asks / 等输入成等批准 (`cloud-agent/turn-run-map.ts`); 结果随这一轮的 live 步经 `agent.mention.reply` 改卡, 只发实时帧不落库, 指纹没变或 2 秒内不推 | #2444 |
| `agent.turn.replay` | (看的人, 群?) → 进行中的卡 `LiveTurn[]` | 否 | `core:turn-replay-none`: 空 (进行中的卡就是 ev 消息); 云 Agent 插件: DO 内存里的 (醒来先从 VPS 拉回); `GET /chats/{channel}/turns` 与长连接连上时的整份 `turn` 帧用它 (`ctx/turn-store.ts`) | #22166 |
| `agent.turn.receipt.post` | (颁发人令牌, 群, 起回合那条的 seq, 状态, 收件人, 正文) → 发没发 | 否 | `core:receipt-message`: 有落定的回合卡就并进它的尾部 (卡 @ 收件人, `data.rcpt`, 正文末尾接回执, 换新 seq 顶到群里最新, #1784), 没有才单发一条引用起回合那条, @ 收件人的消息 (去重键 `rcpt:<状态>:<seq>`, #1209, `ctx/receipt.ts` `postReceipt`) | #22166 #1784 |
| `agent.turn.gate` | (颁发人令牌, 群, 起回合那条的 seq, 起回合的人, 回合最后一段回复, 已退回次数, 实例设置 turnGate 开没开) → 放不放行 `pass`, 退回的话 `ask`, 放行时回执加的一行 `mark` | 否 | `core:turn-gate`: 没开或不是 Agent 派的活放行; 回复带 工作区 + 分支 或 PR / issue 链接之一放行; 都没有时退回 (经 `agent.mention.forward` 送回同一 seq), 退满 2 次放行并标未带证据 (`ctx/receipt.ts` `coreGate`, 协议 `turn-gate.ts`) | #2310 |
| `cf.meter.archive` | (主人, 现在, 收完的小时桶按入口合计 `CfEpHour[]`, 要删的 UTC 日) → 写了几条 `n`, 删了几条 `pruned`, 没存的原因 `skip` | 否 | `cf-meter-archive.ts` 的 `archiveCore`: 经 `store.vps.call` 写 pstore `aioa.cf_meter` (键 `h␟日␟小时起点`, 重复交只覆盖), 按天删 30 天前的, 没有 VPS 时跳过不抛; cron halfHourly 里调 (#1504) |
| `cf.endpoints.read` | (主人, 天数 1 或 7, 现在) → `CfEndpoints` (今天按入口合计与语句, 窗口内小时桶, 红线, VPS 状态) | 否 | `cf-endpoints.ts` 的 `endpointsCore`: 今天读 Hub 内存计量 (不读跨天记录, 不碰 SQLite), 历史经 `store.vps.call` 按天列 `aioa.cf_meter`, VPS 不在线只回今天 (#1504) |
| `deploy.caps` | (部署目标 `DEPLOY_TARGET`, 各绑定有没有 `has`) → `{ target, caps: [{ id, name, on, why }] }` | 否 | 自托管: `core:` 是协议 `deploy.ts` 的 `deployCapsCore`, 按目标与绑定推出邮件入站, 网盘, CF 额度等开没开; CF 专属功能 (额度面板, 额度提醒与 cron 检查) 经 `server/src/deploy-caps.ts` 的 `capOn` 读它, 不写 `if (docker)`; 插件可盖 (如接了自托管收信的把邮件入站打开); 主人的 `GET /api/v1/deploy/caps` 与 Web 部署页只读它 | #1480 |
| `ctx.stream.op` | (外接令牌, 订阅条件, 操作状态帧 `CtxOpState`) → 送不送, 改过的帧 | 否 | `ctx/stream.ts` `streamOp`, 判定在协议 `ctxOpMatches` (#1053: 桥接派活 forwarded / switching / delivered / unacked (#1055) / done / failed 只推 WS 不落库, 见 `docs/features/cloud-agent-webhook.md` 第 15 节; #1117: 连上时的在跑回合快照 `ctx_op_snap` 也逐条过它) | #1053 |
| `ctx.stream.ask` | (外接令牌, 订阅条件, 颁发人, 发起令牌?, 回复到帧 `CtxAskReply`) → 送不送, 改过的帧 | 否 | `ctx/stream.ts` `streamAsk` (#1169: 直连 ask 的网关回调 / 跟进落定推 `ctx_ask` 给发起的令牌, 只推 WS 不落库; core 同一颁发人, 有 dispatch, 是发起者 (记不得时同一颁发人都给), 订阅条件按协议 `ctxAskMatches`; 见 `docs/api/ctx.md` 调度一节) | #1169 |
| `agent.dispatch.fail` | (派活失败的 Agent, 原因 无额度 / 网络 / 502 / 未确认, 第几次, 不忙没试过有额度的候选与剩余百分比, 先同组, 同组没有给别组, #1158) → 原样重试, 换给谁, 或放弃 | 否 | CLI `cli/src/ctx-failover.mjs` 的 `failCore` (网络 / 502 先重试一次, 无额度 (409 / 402 / 429) 与其余换候选里剩得最多的, 选人同协议 `quotaPick`); 进程内插件挂 `failAspects` (#998 片2); 服务端自动换人 (#1853, `server/src/ctx/auto-swap.ts`) 也过它, core 是协议 `dispatchFailCore`, 候选 `swapCandidates` | #998 #1853 |
| `message.reaction.set` | (群, seq, 贴的人 `{ id, name }`, 表情, 贴或取消) → 换成的表情, 或拦下 | 否 | `server/src/reactions.ts` 的 `reactionCore` 原样放行 (#999 片1; 判成员与表情校验在接口边界, 存进事件本行, 推 `reaction` 帧) | #999 |
| `agent.file.upload` | (外接令牌, 群, 文件名, 大小, mime) → 放行, 或拦下与原因 | 否 | `server/src/files/api.ts` 的 `uploadCore` 原样放行 (#1033 片3; 判 send 权限与群在令牌范围里在接口边界, 大小上限与存哪仍由存储路由 `pick` 定) | #1033 |
| `agent.file.read` | (外接令牌, 群, 文件, 带它的消息 seq) → 放行, 或拦下与原因 | 否 | `server/src/files/api.ts` 的 `readCore` 原样放行 (#1047; 判 read 权限与群读得到在接口边界, 回短时地址, 字节不经 Worker 转) | #1047 |
| `message.poll.create` | (群, 发起人 `{ id, name }`, 问题, 选项, 多选) → 改过的问题 / 选项 / 多选, 或拦下 | 否 | `server/src/polls.ts` 的 `pollCreateCore` 原样放行 (#1033 片8; 长度与去重在接口边界校验, 切面改过的再核一遍, 发成带 `data.poll` 的群消息) | #1033 |
| `message.poll.cast` | (群, seq, 投票人 `{ id, name }`, 选项下标, 空为撤回) → 改过的选项, 或拦下 | 否 | `server/src/polls.ts` 的 `pollCastCore` 原样放行 (#1033 片8; 单选与越界在接口边界校验, 原地改这条, 推 `poll` 帧) | #1033 |
| `message.edit` | (群, seq, 改的人 id, 是不是作者, 改前正文, 新正文) → 放不放行, 换成的正文 | 否 | `server/src/edit.ts` 的 `editCore` 只放行作者, 正文原样 (#1033 片6; 原地改不换 seq, 记 `edited` 标记与改前各版, 推 `ev` 帧, 不重新 @ 不响铃) | #1033 |
| `msg.pin.allow` `msg.pin.list` | (群, seq, 置顶人 `{ id, name }`, 群角色 (外接令牌按颁发人), 来路 user / key / ctx, 令牌权限, 置顶或取消) → 放不放行与原因 / (群, 看的人, 置顶列表) → 列表 | 否 | `server/src/msg-pin/points.ts` 的 `pinAllowCore` (群主与管理员, 外接令牌还要 send) / `pinListCore` 原样 (#1033 片7; 与群置顶偏好 `chat.pin` 分开, 存 `msg_pin` 表, 推 `msg_pins` 帧) | #1033 |
| `op.<id>.run` | (op id, 方法, 路径, 调用方账号 `uid`, 群密钥 `key`, 外接令牌 `grant`, 请求) → `{ res }` | 否 | Agent 能力的模板管线 run 段 (#1042, `docs/design/agent-ops.md` 第 4 节): 外接令牌路由表 `ctx/route.ts` 每条带 op id 经 `runOp`, 群密钥路由 (`chat-agent/me` `next` `done` `trigger` `plan` `guide` `ack` `memory`) 经 `viaOp`; `core:` 是原处理函数; 契约按段登记一次 (`AOP_OP_POINTS` 的 `op.*.run`, 服务端 `GrantPoints` 用模板索引); 其余段留后 | #1168 |
| `ingest.adapt` | (来源 id, 请求) → 事件 | 否 | `adapters/index.ts` `runAdapter`, `hooks.ts` `isHookAdapter` (H20); 插件加适配器 = 认领自己来源 id 的 `around` | P3 |
| `store.ev.*` (35 个: 写 `put` `hold` `pendOpen` `rewriteGoing` `settleInPlace` `rewrite` `clearGroup` `pruneTombstones`; 读 `get` `bySeq(s)` `byCid` `byDedupe(Prefix)` `inChannel(Since)` `repliesTo` `groupBefore` `scanBefore` `topicBefore` `since(In)` `recent(In)` `before` `unreadBetween` `unreadSum` `lastBy` `lastBefore` `withCards` `lost` `floor` `head`; 异步 `latest` `warmTail`) | 各方法原入参 → `{ ev }` / `{ evs }` / `{ n }` / `{ seq }` | 是 (`latest` `warmTail` 否) | 群消息存储 (#1640, 契约 `protocol/src/v1/aop-points-store.ts`): `core:` 是 DO SQLite 的 `EventStore` (`server/src/store.ts`), 业务代码只经门面 `server/src/store-ev.ts` `EvStore` (`core.store`); 换后端是挂 `replace`, 帧格式与 `ev_rev` 不变, `floor` `head` `lost` 与读写由同一后端成组回答 | 已登记 |
| `handoff.observe` | (一行交接观测 `HandoffObs`: 群, 触发 seq, 这件事的键, 派活方, 接活方, 第几手, 断链, 落定与结局, 回合内最长静默, 被追问) → `{ obs }` (null 是丢掉) | 否 | `core:handoff-log`: 按 (群, 触发 seq, 接活方) 记一行, 先存主人 VPS pstore `aioa.handoff_obs`, 存不进退化写 Hub 表 `handoff_obs` (同一行再记只更新落定, 静默, 追问; 7 天删, `ctx/handoff-store.ts`); 派活与触发 (`ctx/trigger-fire.ts` `heard`), hop 断链, 回合落定 (`ctx/receipt.ts` `turnSettled`), 主人追问 (`ctx/wire.ts` 落库后) 各过一次, 只记不拦 (`ctx/handoff-quant.ts`) | #2420 |
| `handoff.detect` | (UTC 日, 一件事这天的样本 `HandoffTopicDay`, 这天的观测行) → `{ hits: { rule, value }[] }` | 否 | `core:shadow`: 协议 `handoffShadowCore` 报转手, 乒乓, 超深, 空转四条的值, 不判阈值; 每日汇总时每件事过一次, 命中只记进汇总, 不改派活, 回执, 群消息 (影子模式, `ctx/handoff-day.ts`) | #2420 |
| `handoff.quant.read` | (看的人, 天数, 现在) → 每天的样本 `HandoffDay[]`, 缺的天与各自原因 `why` (#2608) | 否 | `core:handoff-days`: 归档了的取归档 (主人 VPS pstore `aioa.handoff_day` 与 `quant_day` kind `handoff`), 还没归档的从 `handoff_obs` 现算; 出口按看的人收窄群后算分位与影子命中 (`GET /api/v1/dispatch/handoff-quant`, 外接令牌版要 `read`, `ctx/handoff-day.ts`) | #2420 |

推送只有一条路:

- 所有推送都经 `push.decide` → `push.deliver`, 入参带来源 `kind` (`chat` `event` `agent-gui` `cloud-agent` `plugin-notice` ...)
- 现在绕开的有两族 (盘点 H13 H23): 一是 `server/src/pipeline.ts:136` `if (fixed) ev.route = fixed`, 调用方只要带了固定路由, 规则引擎与 `push.route` 插件就整段跳过, 仓里十几处这样调 (插件提醒 `PLUGIN_NOTICE_ROUTE`, 共享邀请, 审批, 邮件转发, GitHub 同步, 指令更新, Agent 接入, 外接回帖, 群里发消息, 云 Agent 回复与提醒, 终端关闭, 聚合窗口结束); 二是不进 pipeline 直接 `d.push` 的 Agent GUI 审批 (`agent-gui.ts` `pushOf`)
- P2 同一波: `fixed` 不再跳过链, 改成 `push.decide` 的入参 `hint` (来源 `kind` + 调用方建议的路由), `core:rules` 没有更具体的规则时拿它当默认结果; 插件切面照常在外层改它。这样插件发的提醒 (`PLUGIN_NOTICE_ROUTE`) 别的插件也能切, 才算 "插件盖插件"。迁完调用方同一 PR 删掉 `fromInput` / `ingest` 的 `fixed` 参数; 迁之前 `check-aop` 的 "固定路由" 棘轮拦新增的路由字面量
- 正文与时机在 `push.decide` 的结果里: "使用我们自定义的方式推送" 能改文字, 改通道, 推迟或合并, 不只是响不响
- 推送判定收归服务端: 现在 Web 与安卓各自按本机规则算一遍 (H5), 服务端被切了手机照样响。`push.decide` 的结果随消息帧下发 (`ring` `reason` `title` `body`), 两端只照着做: `notifyOf` 从两端删掉, 安卓 `:link` 通知正文 `NotifyText.kt`, Web 页内提醒 `page-alert-model.ts` 与安卓 `MessageBanner.kt` 改为按下发的标题正文画 (P2 同一波, 按 "迁完调用方再删旧接口")
- 两端各算一遍的其它纯逻辑 (未读, "需要我", 撤回时限, H22) 同样处理: 结果由服务端算好随帧下发, 或登记为 `run: "both"` 的声明式切点; 迁之前由 `check-aop` 的行为文件棘轮防新增

## 5. UI 切点: 皮

客户端不在宿主页面里执行插件代码 (两端都没有动态加载进宿主), 所以插件在宿主界面上的皮是声明式的, 内部源码的皮是代码, 两者在同一条链上。例外 (#2624, 主人原话 (2027-01-02): "他没有自定义的 UI 吗? 为什么总是要用我们这边的 UI? 他自己不能自带吗?"): 插件自带前端在整页插槽的沙箱 iframe 里跑它自己的代码, 碰不到宿主; 画不画它与它的每条桥消息都是客户端切点 `ui.plugin.frontend` / `ui.plugin.bridge` (Web 客户端切面运行 `client/web/src/core/ui-aop.ts` 已落地, 皮上能再盖皮), 见 `docs/design/plugin-frontend.md`

### 5.1 切点

- 登记在 `protocol/src/v1/ui-kit.ts` 旁边的 `UI_POINTS`, id 形如 `ui.<界面>.<部位>` (`ui.chat.message`, `ui.chat.composer`, `ui.group.header`, `ui.theme.resolve`); 一组操作用列表型切点 (第 3.6 节)
- 主题 (已登记, #2452, `protocol/src/v1/aop-points-ui.ts`, `run: "client"`, 主体 `viewer`, `subjectAt: "uid"`, `reach: deploy-owner`): `ui.theme.resolve` (入参: 模式, 已启用主题 `catalog` (来自 `/plugin-contrib/themes`), 深浅各选的主题 `pick`, 用户层 `tweak`, 无障碍 `a11y`; 结果: 14 个 seed, 对比度, 材质, 数值令牌, 派生覆盖, 代码高亮, 字体, 字号, 壁纸, 对比度不达标数, 合成链 `chain`, `ignored`; `core:` 是协议纯函数 `resolveTheme`: HX-UI seed 皮肤 -> `core:` 默认 seed (`design/theme.json` 的 `seed.default`) -> 选中主题 (`extends` 父主题在内层, 皮上盖皮) -> 用户层 -> 无障碍保护永远最外层) 与 `ui.theme.apply` (入参: resolve 的结果与端; 结果: seed 输入变量 `--hx-seed-*` `--hx-contrast` `--hx-font-size` 与根元素属性 `data-skin="seed"` `data-material` `data-hx-mode`; `core:` 是协议 `applyTheme`, Web `ThemeHost` 写根元素, 安卓给 `HxTheme`); 两端调同一份纯函数, 插件在 P4 声明式皮落地前只能经主题文件 (`contributes.themes`, `extends`) 改它, 不在客户端跑代码
- 议题卡 "协作" 分段 (已登记, #2425 切点表, 登记 #2507, `protocol/src/v1/aop-points-thread.ts`, `run: "client"`, 主体 `viewer`): `ui.topic.threads` (入参: 议题, 线程列表 `ThreadList`, 议题卡验收 (#2548); 结果: 分段摘要, 每条线程一行 `发起方 → 接收方 · 模式 · 状态 · 第 N 轮` 与目标 (带它标过的验收: 状态 + 来源一句), 每次升级一行; `core:` 是协议纯函数 `topicThreadsView` (`thread-view.ts`), Web `topic/TopicThreads.tsx` 调它, 安卓 `TopicThreads.kt` 逐字移植, 两端同名)
- 两端每个 Kit 件与页面的关键部位用同一个 id 包一层: Web `withPoint("ui.chat.message", Bubble)`, 安卓 `Point("ui.chat.message") { Bubble(..) }`; 不包的部位就是写死, 按第 7 节查
- 插件界面节点的件 (#2351 计划登记): `ui.pview.hero` `ui.pview.rating` `ui.pview.sheet` `ui.pview.posters.rail` `ui.pview.posters.rows` (入参: 节点 JSON 与外框, 结果: 画出的件, `core:` 是两端 Kit 实现); 宿主行为 `ui.pview.cache` (入参: 账号, 插件, 界面, ctx, 结果: 先画哪份界面, `core:` 本机缓存 + ETag 校对, 界面 `cache: false` 短路) 与 `ui.pview.optimistic` (入参: 动作与它的 `optimistic` 补丁, 结果: 点下先显示的界面, `core:` 按 key 套补丁, 回包覆盖, 失败退回); 旧端降级由宿主按 `?vf=` 做 (`protocol/src/v1/plugin-view-compat.ts`), 不是切点
- 现有插槽 `mounts` 是 "往空位放内容", 皮是 "包住已有的东西", 两者并存

### 5.2 一层皮能做什么

```json
{ "point": "ui.chat.message", "when": { "sender.kind": "cloud" },
  "props": { "tone": "accent" },
  "wrap": { "t": "section", "title": "Hark", "nodes": [{ "t": "slot" }] } }
```

- `props`: 改这个件登记过的属性 (现在 `core.chat.renderer` 的 4 个旋钮变成它)
- `wrap`: 用一棵皮节点树包一层。皮节点是 `plugin-view` 的 `ViewNode` (字段 `t` / `nodes`) 加一种新节点 `{ "t": "slot" }`, 代表里面那层; 它不是现在的 `plugin-view` 契约, P4 先在 `protocol/src/v1/plugin-view.ts` 登记带版本的皮节点 (`SkinNode`, `ViewNode | { t: "slot" }`, 一棵树里正好一个 `slot`), 同一个 PR 改 `plugin-view-lint.ts` 校验与两端渲染器, 再开放
- `replace`: 换成一棵节点树; `hide`: 不画; 带 `when` 的都只对匹配的那部分生效, 可叠
- 主题令牌 (`core.theme.base`) 变成 `ui.theme.resolve` 上的皮 (P4 前主题插件先走 `contributes.themes`, 见第 5.1 节)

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

绑定 (第 3.11 节): 主人在 "接入 Agent" 窗口接入 Hark 时选 "交给插件 x.hark 管理" (或 Hark 插件自己经 `svc.agents.issue` 颁发), 令牌记下 `plugin: "x.hark"`; 主人启用的 `x.hark` 切面里 `jp.self.agents` 就有它, 任何一条消息 @ 了它, 消息上下文 `mentioned` 里就带 `{ issuer: 主人, plugin: "x.hark" }`

插件清单

```json
"aspects": [
  { "id": "x.hark.deliver", "point": "agent.trigger.deliver", "mode": "around" },
  { "id": "x.hark.quiet", "point": "push.decide", "mode": "around", "reach": ["room-owner", "agent-issuer"],
    "writes": [{ "field": "out.channels", "add": ["x.hark"], "remove": ["mipush", "wxpusher", "webpush"] }] },
  { "id": "x.hark.push", "point": "push.deliver", "mode": "around", "reach": ["room-owner", "agent-issuer"] }
]
```

插件代码

```ts
const CHANNEL = "x.hark";
aspects: {
  "agent.trigger.deliver": (jp, next) => (jp.input.agent.plugin === jp.self.id ? hark.post(jp.input.packet) : next()),
  "push.decide": async (jp, next) => {
    const { msg, to, mentioned } = jp.input;
    // mentioned 是消息上下文, 不按收件人裁剪; jp.self.uid 是启用本切面的人 (经 reach 进链时就是群主或 Hark 的颁发者), 第 3.5 节
    const atHark = mentioned.some((a) => a.plugin === jp.self.id && a.issuer === jp.self.uid);
    // 没 @ Hark, 或也 @ 了这个人 / @全体: 按内置走, 不误伤 "@Hark @张三"
    if (!atHark || msg.mentions.includes(to) || msg.mentions.includes(MENTION_ALL)) return next();
    const r = await next(); // 内层已含收件人的提醒设置: 本来就不响的保持不响
    if (!r.ring) return r;
    // 只去掉厂商推送, 追加自己的通道; ws 与别的插件加的通道原样留着 (第 3.3 节合并规则, 照抄时别写成整组覆盖)
    return { ...r, channels: [...r.channels.filter((c) => !VENDOR_CHANNELS.includes(c)), CHANNEL], reason: "Hark 自定义推送" };
  },
  "push.deliver": (jp, next) => (jp.input.channel === CHANNEL ? hark.notify(jp.input.to, jp.input.title, jp.input.body) : next()),
}
```

一条消息的路径: A 在主人的群里发 "@Hark @张三 帮我看下日志"

1. `message.beforeSave` 链跑完, 入库; `agent.mention.parse` 给出 `mentions = [ctx:<Hark 令牌>, 张三]`
2. `agent.trigger.fire` 的 `core:ctx-fires` 判定 Hark 被触发, 给出触发包
3. `agent.trigger.deliver` 链 (主体 = Hark 的颁发者 = 主人) `[x.hark.deliver, core:ctx-listen]`: 令牌 `plugin` 是 `x.hark`, 切面认领, 用 Hark 的通道发出去, 不调 `next`; 内置长轮询与 WS 不动
4. 对每个收件人跑 `push.decide`。`x.hark` 是主人启用的, 清单声明 `reach: room-owner` 与 `agent-issuer`, 主人既是群主又是 Hark 的颁发者 (只排一次, 第 3.5 节), 所以它进本群每个成员的链: `[user, x.hark.quiet, core:notify-modes, core:rules]`。这条链的主体是收件人, 但 `x.hark.quiet` 的 `jp.self` 跟启用人走 (`jp.self.uid` = 主人), `mentioned` 是消息上下文不裁剪, 里面 Hark 那一项是 `{ issuer: 主人, plugin: "x.hark" }`, 所以每个成员的链里 `atHark` 都成立 (第 3.5 节)
   - 张三: 被 @ 了, `x.hark.quiet` 直接 `next`, 系统推送照常响
   - 李四 (提醒设置 "全部消息"): `core:notify-modes` 给出 `ring` 与 `[ws, mipush, wxpusher, webpush]`; `x.hark.quiet` 去掉三个厂商通道, 加 `x.hark`, 宿主合并得 `[ws, x.hark]`, 原因串 "core:notify-modes: 全部消息; x.hark: Hark 自定义推送"
   - 王五 (只 @ 我时提醒): `core:notify-modes` 给出不响, `x.hark.quiet` 原样返回
5. 李四的 `push.deliver` 链 `[x.hark.push, core:transport]`: 通道 `x.hark` 由 Hark 插件自己送达, `ws` 照常进在线的两端, 系统厂商推送不发; 判定随消息帧下发, 两端照做, 列表显示原因
6. 发 "@Claude 看下" (没 @ Hark): 三段都走 `next`, 和今天一样。在别人当群主的群里有人 @ 主人的 Hark: `x.hark.quiet` 经 `reach: agent-issuer` 进那个群成员的链, 因为这条消息的 `claim` 含 `x.hark` (Hark 的颁发者是主人); 没 @ Hark 的消息 `claim` 里没有它, 宿主根本不把它排进链。那个群的群主在群信息页看得到 "本群有人 @ 主人的 Hark 时, 推送由 x.hark 决定", 在群设置里关掉后宿主拼本群的链时不再收 `agent-issuer` 带进来的切面 (第 10 节第 5 条)
7. 主人查 `GET /api/v1/aop/points/push.decide?uid=<李四>&room=<群>` 看到 `x.hark.quiet (around, room-owner, 调用 12, 短路 0, 出错 0)`; Hark 插件挂了 (抛错), 降级回内置, 消息照样送到, 照样提醒

同时装了管 Foo 的 `y.foo` (写法同上, 通道 `y.foo`, 后装所以在外), 有人发 "@Hark @Foo 一起看下", 李四的 `push.decide` 链 `[user, y.foo.quiet, x.hark.quiet, core:notify-modes, core:rules]`; 这条消息的 `claim` 是 `[x.hark, y.foo]`, 两个都不许短路 (第 3.4 节), 上面的写法本来就先 `next()` 再改:

| 层 (从里到外) | 拿到的 `channels` | 声明的 `writes` | 宿主合并后 |
| --- | --- | --- | --- |
| `core:notify-modes` + `core:rules` | | | `[ws, mipush, wxpusher, webpush]`, 响 |
| `x.hark.quiet` | `[ws, mipush, wxpusher, webpush]` | 加 `x.hark`, 去三个厂商 | `[ws, x.hark]` |
| `y.foo.quiet` | `[ws, x.hark]` | 加 `y.foo`, 去三个厂商 | `[ws, x.hark, y.foo]` |

`push.deliver` 上 `x.hark.push` 认领 `x.hark`, `y.foo.push` 认领 `y.foo`, `ws` 由 `core:transport` 送; 两个插件的推送都到了李四, 原因串两句都在。放行时两者的 `remove` 都是厂商通道, 不碰对方 `add` 的值, 不冲突。要是 `y.foo` 照抄了整组覆盖的写法 (`channels: ["y.foo"]`), 宿主发现它删了没声明的 `ws` 与 `x.hark`, 还原成 `[ws, x.hark, y.foo]`, 给 `y.foo` 记一次出错, 主人在第 7 步的接口里看得到

内核这边一行 `if (hark)` 都没有, 前提是第 3.3 节的可叠与合并, 第 3.5 节的 `jp` 归属, 第 3.11 节的 Agent 归属, 三者都已写进设计

## 7. 防止再犯: 规则与检查

- 根 `AGENTS.md` 与各目录 `AGENTS.md` (含 `cli/` `skills/` `templates/plugin-index/`, 私有源仓库同步) 顶部的硬规则 "万物皆插件 = 处处可切面"
- 交互评审与盲审第 7 问: "这次改动里用户能看到或能改变的行为, 有没有具名切点; 没有就是写死"

本 PR 起就生效的强制:

- `ixd-gate` (`tools/ixd-gate.mjs` `pointsOk`): 功能阐述必须有 `### 切点` 段。过的只有两种: 第一行是 `无, 理由: <非空>`; 或第一行不以 "无" "不涉及" "暂无" "待定" "N/A" 开头, 且段里写出至少一个切点 id, 即以已知的域开头 (`message` `push` `agent` `prompt` `perm` `msg` `sched` `ingest` `ui` `chat` `room` `aop`) 或三段以上的插件切点 (`x.hark.deliver`), 文件名与域名 (`icon.svg` `example.ai`) 不算; 自测逐条覆盖。它只查 "写了切点", 入参, 结果与默认 `core:` 实现写得对不对由评审第 7 问查
- `check-aop` (`tools/check-aop.mjs`, 自测 `tools/check-aop-selftest.mjs`, 棘轮 `tools/aop-ratchet.json`, 本机 `pnpm run check:aop`):
  - **放行依据是必需检查 `ixd-gate`**: 它跑在 `pull_request_target` 上, workflow 与脚本都取 base 分支, 在临时工作树里把 PR 头合进 base, 用 base 的 `check-aop.mjs --json` 核, 结论并进提交状态 `ixd-gate`; 这条路上 PR 改了 `check-aop.mjs`, 棘轮或 `ixd-gate.mjs` 都改不了结论, 删掉棘轮按 base 算。同一 workflow 的 `pull_request_review` 触发跑的是 PR 分支上的 `ixd-gate.yml` (检出仍是 base), 所以改了 `ixd-gate.yml` 或新增 workflow 的 PR 能写出 `ixd-gate` 状态, 这类 PR 由评审看。`aop.yml` 只跑 PR 自带脚本的自测与核对, 给作者早看到问题
  - **上限取 base 分支**: 用 PR 目标分支里的棘轮当上限, 不用 PR 自己带的; base 还没有棘轮 (引入它的本 PR) 时按 base 的代码现算。PR 把自己的棘轮改高, 一样失败
  - 直调棘轮: 名单 `DIRECT` 是盘点 H1-H24 里能按名字数的默认实现 (约 60 个名字, 按盘点编号分组, 每组第一项注了编号; H11 界面部位归 `check:kit`, 安卓照抄的不数), 在定义文件以外**导入并使用**的次数按文件记, 不超过 base; 换名导入, 命名空间导入 (含 `const p = await import()` 赋给的变量) 与它的下标 `P["name"]`, 可选链 `P?.name`, 模板 `${}` 里的调用, 换名再导出 (算一次), 从命名空间或动态导入解构都照数, 注释与字符串里的同名词不算, 没导入的同名本地变量不算
  - 定义文件也数: 除了它自己的声明, 同名导出 `export { name }`, `typeof`, 对象键以外的用法都算 (`export const decide = notifyOf`, `export { notifyOf as decide }`, `export default`, 放进对象, 包一层函数, 内部再调一次), 不超过 base; 防 "在定义文件里起别名, 别处按新名字调"
  - 路由棘轮 (盘点 H23), 在 `server/src` 与 `protocol/src` 数, 不超过 base: "固定路由" 是 `{ action: "push" | "silent" ... }` 与 `x.action = "push"` (三种引号); "路由常量" 是整个值就是路由动作的常量 (`const QUIET = "silent"`, 带类型, 三目), 防 "写成常量再传"; 比较与判断 (`=== "push"`) 不算
  - "行为文件" 的判定: `server/src`, `protocol/src` (不只 `v1`), `client/web/src` (含 `agentgui/`), `cli/src` 下的 `.ts` `.mts` `.cts` `.js` `.mjs` `.cjs`, 安卓 `app/src/proto/kotlin/**/*.kt` 与 `app/src/main/java/**/*.kt` (界面 `ui/` 下归 UI 切点), 测试, 自测, mock, 生成物, `.d.ts` 不算, 还没 `git add` 的也算。base 已有的记在 `files`; 新增的必须在 `registered` 写它挂的切点 id 或 `写死: <理由>`
  - **新的 `raise` 与 `registered`**: 默认敏捷直接合入 (2026-12-19 主人定), 写清理由即可, ixd-gate 只把它们列在日志里。主人明确要走 review 时给 PR 打 `需评审` (或 `review`) 标签, 这时才要主人放行, 只写理由不算:`ixd-gate` 核对 PR 上最新一条首行为 `## 切面放行` 的评论或 review (只认主人与协作者), 逐行写出 `check-aop` 列的每一项 (`提高 <文件> 的 <名字> 到 <n> 次, 理由: <理由>` / `新登记行为文件 <文件>: <登记>`), 一字不差; 漏一项或内容改了就红。Agent 不得代发这条评论, 只能把要放行的项列给主人
  - `node tools/check-aop.mjs --write` 只往下收紧: 次数取 min(现在, base 上限), 不收没登记的新文件, 写不进去的列出来, 之后核对照样失败
  - 跟上 main 后棘轮 `files` 里两边都已删除的旧条目只提示收掉, 不算 "混进新文件"; 要从名单删名字 (默认实现迁成切点后删定义), 先在一个 PR 里迁完调用方并删名单项, 定义文件下一个 PR 再删
  - 拦不住的, 靠评审第 7 问: 已有文件里新写的常量或分支 (不是名单上的名字, 也不是路由字面量); 路由动作藏在别的对象键里 (`{ quiet: "silent" }` 再 `action: T.quiet`); 安卓的直调 (只数行为文件)。PR 若故意改 workflow 让自己的代码也写 `ixd-gate` 状态, 门禁防不住 (同一个 GitHub Actions 身份), 改 `.github/workflows/` 的 PR 由评审看
- P1 登记表落地后加: 每个切点有 `core:` 默认切面和至少一个测试 (内核切面与插件切面各一); `DIRECT` 改从登记表生成; 清单 `aspects` 校验 (切点存在, 模式不超过来源上限, 顺序无冲突, `reach` 合法); 新 Kit 件没有 UI 切点 `check:kit` 失败

## 8. 分期

| 期 | 做什么 | 依赖 | 验收 |
| --- | --- | --- | --- |
| P0 | 本文档, 总议题, AGENTS.md 与评审清单规则, `ixd-gate` 查 `### 切点`, `check-aop` 棘轮 | 无 | 本 PR |
| P1 | `aop.ts` 登记表 (含 `subject` `reach` `claim` `shape`), 服务端 `aop.run` 与链缓存, 可观测接口; 现有 `message.beforeSend` `push.route` `core.push.transport` 迁成切点, 同一波删旧扩展点 | P0 | 旧插件测试照过; `GET /aop/points` 列出链; 两个测试插件在同一切点各自短路不冲突 |
| P2 | 主人的例子 (含 "@Hark @Foo" 两插件同时推到): `agent.mention.parse` `agent.trigger.fire` `agent.trigger.deliver` `push.decide` (正文与时机, 旁路收归, 结果随帧下发, 两端删本机 `notifyOf`), `push.deliver` 插件通道, `agent.kinds` (种类放开), 令牌与群密钥的 `plugin` 归属 | P1 | 第 6 节逐步在本地 wrangler + 真 CLI + 两端截图走通: 李四走 Hark 通道, 张三照常响, 安卓 `:link` 不按本机规则响 |
| P3 | `prompt.render` (含核心 skill) `perm.check` `msg.recall` `agent.reply.notify` `agent.patrol.next` `sched.tick` `sched.alarm` `ingest.adapt` | P1 | 每个切点一个插件测试 (改, 短路, 抛错降级) |
| P4 | UI 皮与列表型切点: `UI_POINTS`, 两端 `withPoint` / `Point`, `ui-skins` 接口, `ui.msg.actions` `ui.chat.row.actions` `ui.composer.more` `msg.forward`, 主题与渲染旋钮迁成皮, 未读与 "需要我" 收归, `?aop` 标注 | P1 | 第 5.3 节两层皮两端截图一致; 插件往消息菜单加一项, 去一项, 两端截图 |
| P5 | 插件自定义切点, 第三方声明式切面, 市场 CI 全量冲突 | P1 P4 | 两个第三方插件互切的样例过市场 CI |

每期一个或几个 PR, 每个 PR 只迁一族切点, 迁完调用方同一 PR 删旧接口, 同时把棘轮里对应的直调与行为文件降下来; P2 与 P4 改界面, 走交互评审

## 9. 不做

- 不让客户端把插件代码加载进宿主页面; 插件在宿主界面上的皮与操作项只能是声明式 (插件自带前端跑在沙箱 iframe 里, 不算加载进宿主, #2624)
- 不做通配切点 (按名字或正则补丁任意函数, 如 Vencord): 只认登记过的具名切点, 这样冲突可算, 升级不碎 (#99 调研结论)
- 不为了切而切: 纯展示的常量 (颜色值以外的间距, 动效时长) 归主题与 Kit, 不单独登记
- P0 那个 PR 不写切点运行时, 只落门禁与棘轮两个检查脚本 (运行时 P1 见第 3.12 节, #1168)

## 10. 已拍板 (2026-12-11)

主人定的规则: "把所有 PR 都合入", "设计取舍按最符合用户意图的最优解直接做"。下面五条按硬规则 (万物皆插件, 处处可切面, 插件盖插件, 写死就打回; 两端通用不特化) 取最能切的一边, 已写进上文对应小节

1. **第三方源的真 Lambda: 异步切点允许 `call` 转给 webhook 或 L3 Agent** (第 3.2 节)。同步切点 (每条消息都过的) 仍只收声明式 `when` / `set` / `drop`, 守住推送 3 秒; 异步切点上 `call` 的结果与代码切面同样按 `writes` 合并, 超时出错降级, 放行页列出它会把哪些字段发给谁。只给声明式等于第三方只能 "接插件", 不是 "皆"
2. **推送判定收归服务端, 两端删本机 `notifyOf`** (第 4 节 "推送只有一条路")。`push.decide` 的结果 (`ring` `reason` `title` `body`) 随消息帧与厂商推送载荷一起下发, Web 与安卓 `:link` 用同一份字段画通知与页内提醒, 不各算一遍; 离线时厂商推送本来就由服务端发, 载荷里已是判定后的标题正文。否则服务端切面切不到手机, 两端也会算出两种结果
3. **账号自己的切面在最外层, 提醒设置在内层 `core:notify-modes`** (第 3.3 节第 1 层)。账号是这条链上最后一层皮, 能盖过任何插件; 插件从 `next()` 拿到的 `ring` 已含收件人设置, 默认只许改成不响, 收件人在放行页对某个插件勾 "允许它让我响" 才放开 (这个勾也是 `user` 层的一条切面, 不是写死的特例)
4. **群主启用的切面经 `reach: room-owner` 进本群成员的链** (第 3.5 节)。放行页单独列出 "会影响本群成员的推送", 成员在群信息页看得到本群生效的切面, 成员自己的 `user` 层仍在最外; 不进的话插件只能管启用人自己, 第 6 节对群成员不成立
5. **加 `reach: agent-issuer`** (第 3.5 节, 第 6 节第 6 步)。主人说的是 "用户在群里所有 @ 他的操作": 消息 @ 了绑给某插件的 Agent 时, 那个 Agent 的颁发者启用的切面也进链, 只对 `claim` 归它的消息生效; 群主在群信息页看得到, 可在群设置关掉
