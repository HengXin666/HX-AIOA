# Agent 能力 (op): 一张登记表, 一条模板管线, 处处可切

> 状态: 设计稿, 待主人拍板 (#1042) · 2026-12-22

## 0. 主人原话 (2026-12-22)

> 后续需要统一能力, 将所有的能力先分组 ... 我希望最后所有的操作权限, 都能有一个对应的 Agent 可使用的 CI (CLI) 接口供其调用。因为我们是 "万物皆插件", 本身就已经提供了很多插件, 我们也希望这些插件能提供 Agent 接口。这样一来, 实际上所有东西就只区分输入, 输出和数据了

> 支持 AOP: 任何插件都可以在里面挂钩子, 并且能够指定挂钩的位置。支持一套接口一套实现: 要体现出模板与全策略 (或偏策略) 的设计思想

## 1. 结论

- 能力的单位是 **op**: 一个具名的动作, id 为 `<分组>.<动作>` (`topic.create`), 插件的为 `<插件 id>.<动作>` (`docker.restart`)。内核与插件写的 op 同一形状, 没有特权。
- **一张登记表** `OpDef` 是唯一真源: 分组, 说明, 权限, 入参与结果契约, 调用模式 (call / wait / stream), 成本, 会发的事件。CLI 命令, HTTP 路由, MCP tool, Web 文档页, `docs/client/cli.md` 清单都从它生成, 不再三处手写。
- **一条模板管线** `runOp`: parse → authorize → meter → run → emit → render → observe, 顺序由宿主定。每一段都是 AOP 切点 `op.<id>.<段>`, 另有通配 `op.*.<段>` 给横切需求 (计量, 审计, 审批)。插件按 `docs/design/aop.md` 的切面挂上去, 用 `before` / `after` 指定位置。
- **一套接口一套实现**: `defineOp(def, impl)`。只给 `run` 是偏策略, 其余段走模板默认; 给全部段是全策略。等待与送达这类共性做成可换的策略 (WaitStrategy, DeliverStrategy), 策略按名登记, 选哪个也是切点。
- **异步 op 都有回执**: 调用返回 `run` id, 状态 accepted → delivered → joined → running → done / failed{原因} 以 `op_state` 事件推进全局流 (`/api/v1/ctx/stream`), 派活方一条 WS 收全, 不轮询。

和现在的差别: 现在 `cli/src/main.mjs` 的 `COMMANDS`, `cli/src/ctx.mjs` 的 `SUB`, `server/src/ctx/route.ts` 的路由, `docs/client/cli.md` 的表, 接入语, skill 各写一份, 靠 `help.test.mjs` 对三处; 权限是固定几个 (`CtxPerm`, 现为 6 个), 插件的能力 Agent 用不到; 等待类命令各自轮询, 派活状态只能拉。

## 2. 登记表

```ts
type OpMode = "call" | "wait" | "stream";
type OpDef<I, O> = {
  id: OpId;                    // 分组.动作 或 插件id.动作
  group: OpGroup;              // 见第 3 节
  title: string;               // 文档页与 help 的一句话
  perm: string;                // 需要的权限, 与授权的 glob 对照 (topic.write)
  input: Schema<I>;            // 同 AOP 的字段种类, CLI 参数与 MCP 入参由它生成
  output: Schema<O>;
  mode: OpMode;                // wait: 等某个事件; stream: 持续输出
  cost: { requests: number; wait?: "push" | "poll" }; // 每次调用几个请求, 等待走推还是拉; 文档页与 cf-gate 读它
  events?: readonly OpEvent[]; // 会推进流的事件种类
  cli?: { name?: string; positional?: readonly (keyof I)[] }; // 只写和默认不同的
  since: string; owner: "core" | PluginId; issue: string;
};
```

P1 落地的形状 (`protocol/src/v1/ops-def.ts`, 先不带 `input` / `output` / `events`, P2 起补): `perm` 是 `OpPerm` (外接令牌的 7 个 `read` `listen` `send` `dispatch` `register` `provision` `skills`, 加 `key` 群密钥, `token` 任一外接令牌, `member` 登录的成员, `admin` 管理员, `owner` 主人, `none` 本机), 每个权限 "意味着什么" 一句在 `OP_PERMS`; `surfaces: { cli?, alias?, http?, web? }` 写今天有哪些面, 有 `cli` 才算 Agent 可用, 没有的文档页标 "Agent 暂不可用"; `sensitive: true` 标管理级 (建删改工作区 / 项目 / 域 / 群, 颁发与吊销, 装插件, 实例设置); `cost.requests` 是一次调用的 CF 请求数 (本机命令为 0), `wait` 的含义与多久到在 `OP_WAITS`。表分两份: `ops-agent.ts` (有 CLI 的, 覆盖 `COMMANDS` 与 `CTX_COMMANDS`, `server/test/ops.test.ts` 核对) 与 `ops-people.ts` (服务端路由与 Web 操作里人能做的, 来源 `server/src/**/api*.ts`, `cloud-agent/api.ts`, `accounts/api.ts`)。

- 内核的表在 `protocol/src/v1/ops.ts`; 插件写在清单 `provides.ops`, 启用时并进同一张表 (与 `provides.points` 同一机制)。
- 门禁 `check-ops`: `server/` 里对外的路由没有对应 op, op 缺 `title` / `cost` / `perm`, 生成物与登记表不一致, 一律 CI 红。

## 3. 分组

| 分组 | 管什么 | 现有命令 (迁过去的) |
| --- | --- | --- |
| `read` 读群与工作区 | 读消息, 上下文, 搜索, 知识库, 能用的工作区 | read, thread, bundle, search, kb, rooms, workspaces |
| `listen` 听 | 被 @ 的触发包, 全局流, 等回复 | listen, watch, await |
| `msg` 发言 | 发, 改, 撤, 置顶, 投票, 表情, 处理中 | send, edit, pin, unpin, pins, vote, react, reactions, working |
| `topic` 议题 | 开, 读, 改卡, 结, 回退 | topics, topic |
| `gateway` 云 Agent 网关 | 列 Agent 与额度, 接入, 派活, 收回, 换人, 监控, 改名分组 | agents, agent, register, dispatch, release, swap, bridges, ask, reply |
| `thread` 协作线程 | Agent 之间挂在议题下的交接: 开线程, 类型化消息, 升级, 信箱 (#2425) | ask, reply 改作会诊的别名 |
| `workspace` 工作区 | 工作区内的文件, 命令, 交接包 (后续补全) | handoff, 新增 |
| `grant` 授权 | 颁令牌, 改权限, 吊销 (能授的权限 = 登记表里所有 perm) | login, me, done, register, 新增 |
| `admin` 工作区 / 群 / 域管理 | 建, 改名, 换图标, 移动, 删除工作区, 项目, 域, 群, 管成员与邀请 (都是敏感) | 新增 (今天只有 Web) |
| `plugin` 插件 | 安装, 更新, 开关, 信任, 设置 | 新增 (今天只有 Web) |
| `system` 系统 | 主人的实例设置, 提示词, 规则, 探针, 额度, 工作流 | 新增 (今天只有 Web) |
| `patrol` 定时巡群 | 群密钥的一轮一轮巡群 | 顶层 login, me, guide, next, send, read, watch, todo ... |
| `local` 命令行本身 | 更新, 版本, 帮助, 装 skill; 不花 CF 额度 | update (upgrade), skill, version, help |
| `<插件 id>` | 插件自己的 op | 插件清单给 |

P1 的归组: 设计时放在 `gateway` 的 `register` 归 `grant`, `kb` `workspaces` 归 `read`, `handoff` 归 `workspace`; 云 Agent 网关的 Web 操作 (接入, 探活, 额度, 账号改名头像, 出口 IP 查看与切换, 新开对话, 分组) 也在 `gateway`。

权限从固定的 `CtxPerm` 改为 glob 列表 (`read.*`, `topic.*`, `docker.*`), 颁发页按分组勾; 旧的 5 个映射过去 (`read` → `read.*`, `send` → `msg.*` + `topic.*` ...)。

## 4. 模板管线与挂钩位置

| 段 | 切点 | 默认 (core:) | 典型切面 |
| --- | --- | --- | --- |
| parse | `op.<id>.parse` | 按 `input` 校验, 补默认值 | 改写入参 |
| authorize | `op.<id>.authorize` (deny-wins) | 令牌 glob 对照 `perm`, 范围对照群 | 审批插件只收紧 |
| meter | `op.<id>.meter` | 限流 (`CTX_RATE_PER_MIN`), CF 计量 | 计费, 额度预警 |
| run | `op.<id>.run` | op 的实现 (策略) | 插件整段替换或有条件短路 |
| emit | `op.<id>.emit` | 写 `op_state` 事件进流 | 转发到别的通道 |
| render | `op.<id>.render` | text / json / mcp | 改输出格式 |
| observe | `op.<id>.observe` | 无 | 审计, 只读 |

位置的写法与冲突规则全部沿用 `docs/design/aop.md` 第 3.2, 3.3 节: 模式 observe / modify / around / replace, 层 user > 插件 > core, 同层用 `before` / `after` 排, `writes` 声明能改的字段。通配切点 `op.*.<段>` 与具体切点同链, 通配的切面在外层。

## 5. 一套接口一套实现

```ts
// 偏策略: 只写 run, 其余段走模板
export default defineOp(OPS["topic.create"], {
  run: async ({ input, caller }) => topics.create(caller, input),
});

// 全策略: 每段都给, 没给的段才落回模板
export default defineOp(OPS["gateway.dispatch"], {
  authorize: issuerOnly,
  run: (jp) => deliver.pick(jp).send(jp),
  render: dispatchText,
});
```

- 等待类 (`mode: "wait"`) 不写循环, 声明 "等哪种事件 + 判定", 由 WaitStrategy 执行: `ws-stream` (默认, 休眠 WS) > `long-poll` (WS 握手失败) > `backoff` (源头不进流时, 3 秒起翻倍封顶 30 秒)。#1044 的 `streamWait` 就是它的 CLI 侧第一版。
- 送达类共用 DeliverStrategy: `bridge` (派活唯一路径, #893), `gateway` (探活与问额度)。
- 策略按名登记, 插件能加新策略; 选哪个是切点 `strategy.<种类>.pick`。

## 6. 回执与时延

- 每次异步 op 返回 `{ run: <id> }`; 状态机落服务端, 每次变化写一条事件并推进全局流, 事件带时间戳。
- running 带心跳 (TTL 90 秒, 复用 working), 心跳断了推 `timeout`, 不再等 31 分钟。
- 失败原因收成一个枚举: `undelivered | no_quota | network | timeout | revoked | other`, 服务端判定, CLI 不再本地合成。
- 文档页与每个 PR 给出送达时延 p50 / p95 (服务端事件时间戳算), 与每条命令的请求数。

## 7. Web 文档页: 给人看

- 给谁: 主人与群成员。回答三个问题: Agent 能做什么, 给它这个权限意味着什么, 它做一件事要花多少额度和多久才知道结果。Agent 自己读 help 与 skill, 不看这页。
- 在哪: `#/docs/agent/<分组>` (我的 → Agent 能力 也进这里, `client/web/src/ui/docs/`), 分组目录在左 (`KitRow href`, 换组是真链接), 详情在右; 顶部一张架构图 (同本文第 1 节, `OpsMap.tsx`), 用令牌类画, 跟亮暗主题走。
- 每个 op 一行 (`KitRow`): 一句话, 小事实 (所需权限, 推送 / 轮询 / 一次往返, 每次 CF 请求数, 方式, since 与 issue), 标签 "敏感" 与 "Agent 暂不可用"; 展开是 CLI 用法 (`CodeBlock`, 带复制), op id, HTTP, 权限意味着什么, 多久知道结果。筛选: 推送 / 轮询, Agent 可用 / 暂不可用 (`KitChips`), 加搜索框; "我的令牌能用的" 与 MCP 名, 例子在 P2 有 `input` 与 MCP 后补。
- 只用 Kit 件与 HX-UI (`KitPage` `KitBlock` `KitRow` `KitChips` `KitFacts` `CodeBlock`), 遵守 `docs/design/ui-spec/patterns/` 与 `client/web/AGENTS.md`; 截图亮暗两张 (`?mock=agentops`)。切点 `ui.docs.agent` (整页) `ui.docs.agent.map` `ui.docs.agent.filter` `ui.docs.agent.op`。
- 内容全部来自登记表, 页里不写死说明。

## 8. 分期

| 期 | 做什么 | 验收 |
| --- | --- | --- |
| P0 | #1044 等待类命令走 WS | 请求数不随等待时长增长 |
| P1 | `protocol/src/v1/ops.ts` 登记现有 35 个 ctx 子命令与 26 个顶层命令 (另有只在 Web 上的人能做的操作, 标 Agent 暂不可用); Web 文档页; help 与 `cli.md` 清单由它生成留到 P2 | 漏登记单测红; 文档页亮暗截图 |
| P2 | 服务端 `runOp` 模板与 `/api/v1/ops/<id>`; CLI 通用分派 `hxaioa <分组> <动作>`; ctx 命令迁过去, 旧路由删。已落地 run 段 (#1168 第 2 块): `runOp(core, opId, input, impl)` (`server/src/aop/op.ts`) = `aop.run(core, "op.<id>.run", ...)`, 外接令牌路由表与群密钥路由都经它 (尺子 `routes.agentNotRunOp` 改前 47 改后 0); 其余段, `/api/v1/ops/<id>` 与 CLI 通用分派还没做 | 一个 op 只写一处实现 |
| P3 | 权限 glob, 颁发页按分组勾 | 越权被 authorize 拒 |
| P4 | `op_state` 回执与心跳, 派活方只用 `ctx watch` | 送达 → 完成全程推送, 时延进 PR |
| P5 | 插件 `provides.ops`, MCP 自动列 tool | 一个官方插件 (如 docker) 的操作 Agent 可调 |

不兼容旧命令名可以接受 (主人 2026-12-22): P2 起旧名只留一版别名, 下一版删。

## 9. 不做

- 不另造一套 AOP: 切点, 切面, 合并与冲突全部用 `protocol/src/v1/aop.ts` 与 `docs/design/aop.md`。
- 不在 CLI 本地加服务端能切的规则 (`cli/AGENTS.md`)。
