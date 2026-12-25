# 官方插件 (plugins) Agent 规范

先读根目录 `AGENTS.md` 与 skill `.agents/skills/hx-aioa-plugin/SKILL.md`; 本文件只写插件目录特有的约定。

万物皆插件 = 处处可切面 (硬性, #578, 全文与主人原话见根 `AGENTS.md` 第 0 节, 设计 `docs/design/aop.md`): 主人原话 "你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。" "我说过的话, 你就永远不要再第二次犯。" 提示词, 操作, 权限, 后续交互, 推送, UI 渲染都必须是插件与内部源码能叠加切面改写的具名切点; "加一个接插件的方块" 不算, 写死 = 打回; 交互评审与盲审必须检查此项。

写插件: 要改核心或别的插件的行为就声明切面 (服务端插件 `defineServerPlugin` 的 `aspects` / `aspectMeta`, 运行时 `aop.run` 已落地, #1168, `server/src/aop/run.ts`; 还没迁成切点的行为只能用现有扩展点, 并在功能阐述 `### 切点` 登记), 不要求主仓为插件加分支; 插件自己的行为也要能被别的插件切: 插件自定义切点 (清单 `provides.points`, `<插件 id>.<动作>`) 在设计第 8 节 P5 才开放, 之前在功能阐述 `### 切点` 写明打算登记的切点 id 与入参结果, P5 起登记。

界面不定时拉 (HX-AIOA #1189, 主人原话 "非轮询的(节约 cf 额度)"): 数据变了由服务端推 `pdata_sync`, 界面写 `refresh: { data: true }`; 按时刻推进的用 `ctx.timers` 在下一个变化时刻推一次。`refresh.everySec` 只有清单声明 `budget.viewPoll: { everySec, why }` 才生效 (不小于 60 秒, 市场 CI 拦), 没声明宿主直接丢掉。
