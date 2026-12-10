# 处处可切面 (AOP): "万物皆插件" 的 "皆" 怎么落地

> 状态: 设计定稿待主人拍板 (第 10 节), 未开始实现 · 总议题 #578 · 现状盘点见 [aop/inventory.md](aop/inventory.md)

## 0. 主人原话 (2026-12-10)

> 云 Agent 或者所有可选项的提示词, 操作, 权限, 甚至是后续的交互, 都是可以改变的。无论是从插件端还是我们内部的源码, 都能以 AOP (面向切面编程) 模式进行变换。举个例子: 我接入了云 Agent 的 HARK, 希望用户在群里所有 @ 他的操作, 都不会触发 CRI 的消息推送, 而是使用我们自定义的方式推送给他。我指的是这种自由过滤的功能, 相当于这里直接执行了一个 Lambda 表达式, 可以灵活处理。因此, 系统必须具备这种 AOP 面向切面的设计意图。我认为很多地方都应该有这种设计, 才能更方便地为我们的插件提供发挥空间。目前所有的设计和架构, 根本就没有时时刻刻满足我们 "万物皆插件" 的行为。你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。比如, 我这个 UI 渲染是不是也可以 AOP 的? 我给它覆盖一层表皮, 然后别人又可能会在我们覆盖的这层表皮之上再去覆盖一层, 这种就叫 AOP。这叫做插件之间甚至都能被插件联动起来, 我们的自由度是极高的, 你甚至可以去关联到相应的 issue。如果你认为这种意图或者我们的业务需求你总是犯错, 总是被忽略, 你就写清楚, 在 agents.md 文件里面和相应各目录里面的子 agent .md 文件里面。我说过的话, 你就永远不要再第二次犯。

"CRI 的消息推送" 按 "系统自带 (内置) 的推送" 理解。更早的同一意图: #99 目标第 3 条 "插件能改一切: 主题美化, 新增功能, 甚至把某个核心功能整个替换掉", #176 第 4 节 "核心即插件没有落地", 根 `README.md` "万物皆插件"

## 1. 结论

- 每一处可变的行为 (提示词, 操作, 权限, 后续交互, 推送, 定时, UI 渲染) 都是一个**具名切点**; 行为本身是挂在切点上的一串**切面**, 内核写的默认行为也只是其中一个切面 (`core:*`), 没有特权
- 切面只有一种形状: `around(jp, next)`, 拿到上下文与入参, 自己决定调不调 `next`; 这就是主人说的 Lambda。改入参, 改结果, 短路, 整个替换都是它的特例
- 多个切面按层与声明的先后叠成一条链, 外层包内层; 插件能包住内核, 也能包住别的插件 (插件覆盖插件)
- 服务端切点与 UI 切点同一语义; UI 的切面叫 "皮", 一层包一层
- 规则: 新功能不登记切点就是写死, CI 与评审打回 (第 7 节)

和现在的差别: 现在是在 10 个预先挑好的位置 "接插件" (`EXT_POINTS`), 其余写死, 内核自己也绕开扩展点直接调用。现在要求反过来, 默认处处可切, 不可切才要说理由

## 2. 名词

| 词 | 意思 |
| --- | --- |
| 切点 (point) | 一处具名的行为, 形如 `<域>.<动作>` (`push.decide`); 有入参类型, 结果类型, 运行端, 预算, 谁能切 |
| 切面 (aspect) | 挂在某个切点上的一个函数或一份声明, 来源是内核, 官方插件, 私有源插件, 第三方插件或账号自己 |
| 链 (chain) | 某个切点上按顺序排好的切面; 最里面是 `core:` 的默认实现 |
| 皮 (skin) | UI 切点上的切面: 改属性, 包一层, 换掉或藏起 |
| 连接点 (jp) | 一次调用的上下文: 切点 id, 账号, 入参, 只读的环境 (消息, 群, 发起人), 当前切面自己的插件服务 |

## 3. 统一切点模型

### 3.1 切点登记表 (唯一真源)

新增 `protocol/src/v1/aop.ts` 的 `POINTS` 表, 两端与服务端都从它读。每个切点一行

```ts
type PointDef = {
  run: "server" | "client" | "both";
  sync: boolean;            // 同步点只收纯内存切面 (热路径)
  writes?: readonly string[]; // 非 replace 切面能改的字段; 与现在 pipeline 的 writes 同规则
  tiers: Record<Source, Mode>; // 各来源最多能拿到哪种模式
  budgetMs?: number;        // 异步点的单个切面超时
};
type Source = "core" | "official" | "private" | "third" | "user";
type Mode = "observe" | "modify" | "replace";
```

- `observe`: 只能看, 结果被丢弃 (现在的 `listens`)
- `modify`: 必须调 `next`, 只能改 `writes` 里的字段 (现在的 pipeline)
- `replace`: 可以不调 `next` (短路), 结果整个由它给 (现在的 single)

插件也能登记自己的切点, id 用自己的命名空间 `<插件 id>.<动作>`, 写在清单 `provides.points`; 别的插件就能切它, 这就是 "插件之间被插件联动"。现在 skill 里 "插件不能自定义扩展点" 一句随 P5 删掉

### 3.2 切面的形状

```ts
type Advice<I, O> = (jp: JoinPoint<I>, next: (input?: I) => O | Promise<O>) => O | Promise<O>;
```

before / after 只是写法糖, 内部都转成 around

| 想要 | 写法 |
| --- | --- |
| 改入参 | `next({ ...jp.input, x })` |
| 改结果 | `const r = await next(); return { ...r, y }` |
| 过滤 (丢弃, 静默) | 条件满足时 `return 结果` 不调 `next` (要 `replace`) |
| 整个替换 | 永远不调 `next` (要 `replace`) |
| 旁听 | `observe`, 返回值不算数 |

服务端插件在 `defineServerPlugin` 里写 `aspects: { "<切点>": advice }`, 清单写 `aspects: [{ "point", "id", "mode", "writes"?, "before"?, "after"? }]`; 运行时只认清单声明过的, 与现在 pipeline 同规则 (#99 D 方案: 清单可信, 冲突上架前可算)

第三方源不能带服务端代码 (#118), 给它声明式切面: `{ "when": <匹配>, "set": <字段>, "drop": true, "call": "<webhook 或 L3 Agent>" }`。`when` 只用登记表给出的字段做等值与包含判断, 由宿主解释执行; `call` 只能用在异步切点。第三方能不能用 `call` 待拍板 (第 10 节)

### 3.3 叠加顺序

链从外到内:

1. `user`: 账号自己的选择 (提醒设置, 主人改的提示词正文, 改选), 永远最外层
2. `third`, `private`, `official`: 插件, 后装的层在外; 同层按清单 `before` / `after` 拓扑排序, 没声明按插件 id
3. `core:*`: 内核默认实现, 最里面

沿用内核现有排序与冲突规则 (`kernel.ts` `contributions`): 成环, 或两个 `modify` 写同一字段却没声明先后, 是 `order` 冲突; 同一切点两个 `replace` 没指定先后也是冲突; 放行时拒, 市场 CI 全量算。排好的链按 (账号, 切点) 缓存, 启用, 停用, 改选, 放行时重算, 每条消息不重排

### 3.4 内部源码也走切点 (自己吃自己的狗粮)

- 现在写死的行为整体搬成 `core:<名字>` 切面, 用同一个 `aop.register` 挂上; 业务代码只调 `aop.run("<切点>", jp)`, 不直接调默认实现
- 关掉内置行为 = 外层一个 `replace` 切面不调 `next`; 内核不为任何插件写 `if`
- 内部之间也能叠: 比如项目提醒 (`core:notify-modes`) 包在规则引擎 (`core:rules`) 外面, 两段都是切面, 顺序写在登记里

### 3.5 隔离与降级

- 每个切面单独 try: 抛错或超时就当它不存在, 用它收到的入参调 `next` 继续, 错误计数进可观测
- 入参深拷贝 (现在 pipeline 已这样); `modify` 的返回值只留 `writes` 字段且类型不变 (`sameShape`)
- `modify` 切面没调 `next` 视为出错, 按上一条降级; 只有拿到 `replace` 的切面能短路
- 同步切点 (每条消息都过的) 只收纯内存切面: 不查库, 不出网, 不跨 DO, 预算见 `.agents/skills/hx-aioa-plugin/references/budget.md`
- 连续出错超过阈值的切面自动跳过并在插件详情页标红, 主人可一键停用

### 3.6 权限: 谁能切哪里

- 清单里声明的每个切面都要过放行, 放行页列出 "它切了哪些点, 什么模式"
- 登记表 `tiers` 给每个来源的上限; 敏感点 (`perm.check`, `prompt.render` 里带密钥的段, `push.deliver`) 对第三方只给 `observe` 或只许收紧
- `perm.check` 上非 `core` 的切面只能把允许改成拒绝; 放宽只给主人私有源, 且算高危权限, 放行时单独确认
- 切面拿不到它没权限读的数据: `jp` 里的消息, 群, 账号按插件 `tenancy` 与 `data:` 权限裁剪

### 3.7 可观测: 能查某个切点挂了谁

- `GET /api/v1/aop/points`: 全部切点, 各自的链长与最近错误
- `GET /api/v1/aop/points/{id}?uid=`: 这个账号在这个切点的整条链 (顺序, 来源, 插件, 模式, 调用 / 短路 / 出错次数, 内存计数, 不落库)
- 结果里带 "谁定的": 推送判定的 `reason` 写成最后一个改它的切面 (`x.hark: 自定义推送`), 两端 "为什么没响" 可以直接显示
- 插件详情页加 "它切了哪些点"; Web 开发模式 `?aop` 在界面上标出每个 UI 切点 id 与它的皮
- CLI `hxaioa aop ls [切点]` 给 Agent 查

## 4. 服务端切点

第一批登记这些, 覆盖盘点里的 H1 到 H10。"现在" 一列是搬成 `core:` 切面的那段代码

| 切点 | 入参 → 结果 | 同步 | 现在 | 第一批 |
| --- | --- | --- | --- | --- |
| `message.beforeSave` | 信封 → 信封或丢弃 | 是 | `message.beforeSend` pipeline | P1 |
| `push.decide` | (消息, 收件账号, 提醒设置) → `{ ring, channels, reason }` | 是 | `notifyOf` + 规则引擎 + `push.route` (H4) | P2 |
| `push.deliver` | 推送任务 → 送达与否 | 否 | `core.push.transport` + 内置通道 | P1 |
| `agent.trigger.fire` | (消息, Agent 凭据) → 触发与否 + 触发包 | 是 | `ctx/service.ts` `fires` `packetOf` (H6) | P2 |
| `agent.trigger.deliver` | (触发包, Agent) → 已送达 | 否 | 长轮询 / WS 推包, 巡群等 `next` (H7) | P2 |
| `agent.kinds` | 账号 → Agent 种类表 | 是 | `AGENT_KINDS` (H1) | P2 |
| `agent.reply.notify` | 云 Agent 回复 → 提醒 | 否 | `CLOUD_AGENT_ROUTE` (H8) | P3 |
| `prompt.render` | (提示词 id, 变量) → 正文 | 是 | 提示词书与拼装, 接入语 (H2 H3) | P3 |
| `perm.check` | (谁, 动作, 资源) → 允许 / 拒绝 + 原因 | 是 | `ownerSees` `ctxSees` `permsAllowed` 门控 (H10) | P3 |
| `agent.patrol.next` | (群, 群密钥) → 这一轮的消息 | 否 | `api-agent-next.ts` | P3 |
| `sched.tick` | (节拍) → 要跑的任务列表 | 否 | `cron.ts` (H9) | P3 |

推送判定收归服务端: 现在 Web 与安卓各自按本机规则算一遍 (H5), 服务端被切了手机照样响。`push.decide` 的结果随消息帧下发 (`ring` 与 `reason`), 两端只照着做, `notifyOf` 从两端删掉 (P2 同一波, 按 "迁完调用方再删旧接口")

## 5. UI 切点: 皮

客户端不执行插件代码 (两端都没有动态加载, 这条不变), 所以插件的皮是声明式的, 内部源码的皮是代码; 两者在同一条链上

### 5.1 切点

- 登记在 `protocol/src/v1/ui-kit.ts` 旁边的 `UI_POINTS`, id 形如 `ui.<界面>.<部位>` (`ui.chat.message`, `ui.chat.composer`, `ui.group.header`, `ui.theme`)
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
- `replace`: 换成一棵节点树; `hide`: 不画
- 主题令牌 (`core.theme.base`) 变成 `ui.theme` 上的皮

服务端按账号把每个切点的皮排好 (同第 3.3 节), 随 `plugin-contrib` 一起下发 (`GET /api/v1/ui-skins?client=`, 带 ETag); 客户端从里往外套: 先画 Kit 件, 再套第一层, 再套第二层

### 5.3 两层皮走一遍

1. 插件 A (`x.hark-skin`) 在 `ui.chat.message` 上给云 Agent 的消息包一层: 上方加 "Hark" 标题
2. 插件 B (`y.frame`) 在同一切点声明 `after: ["x.hark-skin"]`, 给整条消息加一圈强调色边框
3. 服务端排出链 `[y.frame, x.hark-skin, core:bubble]`, 下发
4. 两端画 `core:bubble` → 套 A → 套 B, 看到的是 "带边框的, 带 Hark 标题的气泡"; B 包住的是 A 的结果, 这就是皮上再盖一层
5. `?aop` 下悬停气泡, 显示 `ui.chat.message: y.frame > x.hark-skin > core:bubble`
6. A 被停用, 链变成 `[y.frame, core:bubble]`, 边框还在, 标题没了; B 不用改

## 6. 主人的例子走一遍: @ Hark 不走内置推送

场景: 主人接入了云 Agent "Hark" (插件 `x.hark`), 群里任何人 @ Hark, 都不走系统自带的推送, 改由 Hark 插件自己的方式送达。这里 "推送" 有两段, 两段都可切

| 段 | 内置做法 | 切点 |
| --- | --- | --- |
| 把 @ 送到 Agent 手上 | 长轮询 / WS 推触发包, 或等巡群下一轮 | `agent.trigger.deliver` |
| 提醒群里的人 (响不响) | `notifyOf` 三态 + 厂商推送 | `push.decide` |

插件清单

```json
"aspects": [
  { "id": "x.hark.deliver", "point": "agent.trigger.deliver", "mode": "replace" },
  { "id": "x.hark.quiet", "point": "push.decide", "mode": "replace" }
]
```

插件代码

```ts
aspects: {
  "agent.trigger.deliver": async (jp, next) => (jp.input.agent.plugin === "x.hark" ? hark.post(jp.input.packet) : next()),
  "push.decide": (jp, next) => (mentionsHark(jp.input.msg) ? { ring: false, channels: [], reason: "Hark 自定义推送" } : next()),
}
```

一条消息的路径

1. 用户发 "@Hark 帮我看下日志"; `message.beforeSave` 链跑完, 入库
2. `agent.trigger.fire` 的 `core:ctx-fires` 判定 Hark 被触发, 给出触发包
3. `agent.trigger.deliver` 链 `[x.hark.deliver, core:ctx-listen]`: Hark 的切面认出是自己, 用自己的通道发出去, 不调 `next`, 内置长轮询与 WS 不动
4. 对每个收件人跑 `push.decide` 链 `[user, x.hark.quiet, core:notify-modes, core:rules]`: 消息 @ 了 Hark, 返回 `ring: false`; 结果随消息帧下发, 两端照做不响, 列表里显示原因 "Hark 自定义推送"
5. 其它消息两段都走 `next`, 和今天一样
6. 主人查 `GET /api/v1/aop/points/agent.trigger.deliver` 看到 `x.hark.deliver (replace, 调用 12, 出错 0)`; Hark 插件挂了 (抛错), 降级回 `core:ctx-listen`, 消息照样送到

内核这边一行 `if (hark)` 都没有

## 7. 防止再犯: 规则与检查

- 根 `AGENTS.md` 与各目录 `AGENTS.md` 顶部的硬规则 "万物皆插件 = 处处可切面" (本 PR 加)
- 交互评审与盲审加一问: "这次改动里用户能看到或能改变的行为, 有没有具名切点; 没有就是写死"; 功能阐述建议加 `### 切点` 段 (本 PR 加进 skill `hx-aioa-ixd-review`)
- P1 起 `tools/check-aop.ts` 并进 `check:plugins`:
  - 登记表里每个切点都有 `core:` 默认切面和至少一个测试 (内核切面与插件切面各一)
  - 默认实现只能被它的 `core:` 切面调用; 别处直接调 (`notifyOf(` `fires(` `AGENT_KINDS[` 等, 名单在登记表) 就失败
  - 棘轮 `tools/aop-ratchet.json` 记下盘点里还没迁的写死点, 只减不增; 新增服务端行为文件或新 Kit 件没登记切点也失败
  - 清单里的 `aspects`: 切点存在, 模式不超过来源上限, 顺序无冲突
- `ixd-gate` 之后可以要求功能阐述的 `### 切点` 段不空 (P1 一起改脚本)

## 8. 分期

| 期 | 做什么 | 依赖 | 验收 |
| --- | --- | --- | --- |
| P0 | 本文档, 总议题, AGENTS.md 与评审清单规则 | 无 | 本 PR |
| P1 | `aop.ts` 登记表, 服务端 `aop.run` 与链缓存, 可观测接口, `check-aop` 与棘轮; 现有 `message.beforeSend` `push.route` `core.push.transport` 迁成切点, 同一波删旧扩展点 | P0 | 旧插件测试照过; `GET /aop/points` 列出链; 一个测试插件短路 `push.deliver` |
| P2 | 主人的例子: `agent.trigger.fire` `agent.trigger.deliver` `push.decide` (结果随帧下发, 两端删本机 `notifyOf`), `agent.kinds` | P1 | 第 6 节逐步在本地 wrangler + 真 CLI + 两端截图走通, 安卓 `:link` 不响 |
| P3 | `prompt.render` `perm.check` `agent.reply.notify` `agent.patrol.next` `sched.tick` | P1 | 每个切点一个插件测试 (改, 短路, 抛错降级) |
| P4 | UI 皮: `UI_POINTS`, 两端 `withPoint` / `Point`, `ui-skins` 接口, 主题与渲染旋钮迁成皮, `?aop` 标注 | P1 | 第 5.3 节两层皮两端截图一致 |
| P5 | 插件自定义切点, 第三方声明式切面, 市场 CI 全量冲突 | P1 P4 | 两个第三方插件互切的样例过市场 CI |

每期一个或几个 PR, 每个 PR 只迁一族切点, 迁完调用方同一 PR 删旧接口; P2 与 P4 改界面, 走交互评审

## 9. 不做

- 不让客户端加载插件代码; 插件的皮只能是声明式节点树
- 不做通配切点 (按名字或正则补丁任意函数, 如 Vencord): 只认登记过的具名切点, 这样冲突可算, 升级不碎 (#99 调研结论)
- 不为了切而切: 纯展示的常量 (颜色值以外的间距, 动效时长) 归主题与 Kit, 不单独登记
- 本 PR 不写实现代码

## 10. 待主人拍板

1. 第三方源 (不能带服务端代码) 能切多深: 只给声明式 (匹配, 改字段, 丢弃, 换皮), 还是异步切点允许 `call` 转给 webhook 或 L3 Agent 当真 Lambda? 推荐后者, 只限异步点
2. 推送判定收归服务端, 结果随帧下发, 两端删掉本机 `notifyOf`: 离线时安卓 `:link` 只能照服务端说的响。推荐收归, 否则切面切不到手机
3. 账号自己的设置 (提醒三态, 改的提示词) 永远在最外层, 能盖过任何插件? 推荐是
