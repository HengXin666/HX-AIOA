# 协议 (protocol) Agent 规范

先读根目录 `AGENTS.md`; 协议是客户端与服务端共用的唯一真源, 改协议先改这里再同步各端。

万物皆插件 = 处处可切面 (硬性, #578, 全文与主人原话见根 `AGENTS.md` 第 0 节, 设计 `docs/design/aop.md`): 主人原话 "你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。" "我说过的话, 你就永远不要再第二次犯。" 提示词, 操作, 权限, 后续交互, 推送, UI 渲染都必须是插件与内部源码能叠加切面改写的具名切点; "加一个接插件的方块" 不算, 写死 = 打回; 交互评审与盲审必须检查此项。

在协议层: 内置切点登记表 `src/v1/aop.ts` 的 `AOP_POINTS` (按域拆在 `aop-points-*.ts`, 形状在 `aop-def.ts`, #1168) 是内置切点的唯一真源 (op 的模板管线切点 `op.<id>.<段>` 按段只登记一次, 在 `aop-points-op.ts` 的 `AOP_OP_POINTS`, 键写 `op.*.<段>`), 每个切点带 `input` / `output` 契约, 主体 `subject` / `subjectAt` 与 `reach`; 插件自定义切点按设计写在各自清单的 `provides.points`, 宿主启用时并进同一张表 (设计第 8 节 P5 才开放; 现状清单的 `provides` 只是服务名到版本, 见 `src/v1/plugin-v2.ts`); 像 `AGENT_KINDS` 这样的常量表只是 `core:` 切面的默认值, 改它也要让插件能经切点改, 两端不照抄成写死。

路径常量 (#1194 H7 第 4 块): 协议里值以 `/api/` 开头的导出常量是唯一真源, `pnpm run gen:paths` (`tools/gen-paths.ts`) 生成 CLI 的 `cli/src/paths.gen.mjs` 与安卓的 `proto/ApiPaths.kt` (相对服务端根, 无前导 /); 两端从生成文件引, 不再手抄。改了协议路径同一提交重新生成, CI `组件库守卫` 的 "路径常量生成核对" 不是最新就红。

Agent 能力登记表 (#1042, 设计 `docs/design/agent-ops.md`): `src/v1/ops.ts` (分组, 权限含义, 等待方式, 架构图文字) 与表 `ops-agent.ts` (有 CLI 的) / `ops-people.ts` (人能做, Agent 暂不可用的) 是 Agent 能做什么的唯一真源; 加 CLI 命令同一个提交登记一行 (`server/test/ops.test.ts` 核对), 新的人能做的接口也登记一行, Web 文档页 `#/docs/agent` 只读它。

群聊规则 (#525 #526, 规则全集 `docs/design/chat-rules.md`): 未读, 角标, 提醒判定 (`alertOf`), 撤回权限, @ 判法, 发送超时与重试, 分组, 打开定位与会话列表行只在 `src/v1/chat-rules.ts` 写一份, 服务端与 Web 直接调; 每个函数在 `test-vectors/chat/<函数>.json` 有一组向量 (`server/test/chat-rules.test.ts` 跑, 安卓移植用同一批), 改规则同一提交改向量。
