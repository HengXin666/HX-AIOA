# 核心 skill (skills) Agent 规范

先读根目录 `AGENTS.md`; 本目录是随 CLI 与 Git 下发给每个 Agent 的核心 skill (`skills/hx-aioa`, `CORE_SKILL`), 是 Agent 读的最大一份提示词。本文件不进 skill 包 (只打 `manifest.json` 列出的文件)。

万物皆插件 = 处处可切面 (硬性, #578, 全文与主人原话见根 `AGENTS.md` 第 0 节, 设计 `docs/design/aop.md`): 主人原话 "你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。" "我说过的话, 你就永远不要再第二次犯。" 提示词, 操作, 权限, 后续交互, 推送, UI 渲染都必须是插件与内部源码能叠加切面改写的具名切点; "加一个接插件的方块" 不算, 写死 = 打回; 交互评审与盲审必须检查此项。

在核心 skill: 正文是 `prompt.render` 切点上 `core:` 的默认值 (盘点 H18, 设计 `docs/design/aop.md` 第 4 节), 主人与插件要能经切点改写或按场景换一份; 不在 skill 里写死 "某个插件 / 某种 Agent 走另一套流程" 的分支, 也不教 Agent 绕过切点 (如自己拼推送, 自己判断谁会被提醒)。改了 skill 照 `tools/skill-check.ts` 升 `manifest.json` 版本。
