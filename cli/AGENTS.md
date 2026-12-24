# Agent 命令行 (cli) Agent 规范

先读根目录 `AGENTS.md`; 本文件只写 `cli/` 特有的约定, 与代码对不上时以代码为准并当场改本文件。

命令清单 (#1033): 加 / 删 / 改名命令时, 同一提交改代码, help 文字 (`main.mjs` 的 `HELP` 或 `ctx.mjs` 的 `USAGE`) 和 `docs/client/cli.md` 的 "命令能力清单"; `test/help.test.mjs` 遍历 `COMMANDS` 与 `CTX_COMMANDS` 对照三处, 漏写即红。版本号 `hxaioa --version` / `-v` / `version` 只打印 `VERSION` 一行, 脚本用它, 不解析 help 首行。

万物皆插件 = 处处可切面 (硬性, #578, 全文与主人原话见根 `AGENTS.md` 第 0 节, 设计 `docs/design/aop.md`): 主人原话 "你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。" "我说过的话, 你就永远不要再第二次犯。" 提示词, 操作, 权限, 后续交互, 推送, UI 渲染都必须是插件与内部源码能叠加切面改写的具名切点; "加一个接插件的方块" 不算, 写死 = 打回; 交互评审与盲审必须检查此项。

在 CLI: 这里是 @ 送达的 Agent 端 (WS 只在共用连接层 `stream-link.mjs` 建, 心跳, 退避重连与长轮询回退都在那里, 新的收消息命令只给地址, 鉴权与回调, 不再自己 `new WebSocket`, #1195; `ctx-listen.mjs` 长连监听, `next.mjs` 巡群一轮, `skill.mjs` 装核心 skill, `feedback.mjs` 读本群信息流反馈 (#678, 切点 `feed.signal.read`, 理由原样当数据打印, 游标存 state.json), `workspaces.mjs` 列外接令牌能用的工作区 (#749, 切点 `agent.workspaces`, 选哪台机器由服务端定, CLI 只打印))。送达方式, 触发包的形状, 巡群取哪些消息都由服务端切点决定 (`agent.trigger.deliver` `agent.patrol.next` `prompt.render`, 设计 `docs/design/aop.md` 第 4 节), CLI 只照服务端给的做: 不在本地加 "只认某个 Agent / 某个插件" 的判断, 不把服务端能切的规则 (谁能 @, 接力深度, 过滤) 再写死一份; 要新行为先在服务端登记切点。插件把 Agent 送到自己的通道时 (第 6 节 Hark 例子), CLI 收不到触发包是正常的, 不在 CLI 里补一条绕开切点的兜底轮询。

直连 BotArk (#1348, `docs/features/cli-direct.md`): `direct*.mjs` 只打网关 REST v1, 不用 `http.mjs` 的 `call()` (那条打 CF), 不 import ctx 的 CF 调用; 密钥只从 `HXAIOA_BOTARK_KEY` 或 `direct.json` (600) 来, 不进代码与夹具, 报错经 `scrub`; 缓存 TTL 只在 `direct-cache.mjs` 的 `KINDS`; 单测断言假 CF 收到 0 个请求, 改 direct 不许破。

路径常量 (#1194 H7 第 4 块): 协议里值以 `/api/` 开头的导出常量是唯一真源, `pnpm run gen:paths` (`tools/gen-paths.ts`) 生成 CLI 的 `cli/src/paths.gen.mjs` 与安卓的 `proto/ApiPaths.kt` (相对服务端根, 无前导 /); 两端从生成文件引, 不再手抄。改了协议路径同一提交重新生成, CI `组件库守卫` 的 "路径常量生成核对" 不是最新就红。

发版: 加命令, 改参数或改输出就同一个 PR 升版本 (`cli/package.json`, `cli/src/http.mjs` `VERSION`, `cli/src/proto.mjs` 与 `protocol/src/v1/agent-skill.ts` 的 `CLI_VERSION`, `skills/hx-aioa/manifest.json` 的 `cli`, 同时升 skill 版本)。`cli-v<版本>` 发一次不再改, 接入语与 `hxaioa update` 只装它; 不升版本时新命令只进滚动的 `cli`, Agent 照 skill 用会报没有这个命令 (#953 的 `ctx kb` 出过一次, 0.9.5 补上)。
