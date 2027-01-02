# 插件源 Agent 规范

本仓库是 HX-AIOA 的第三方插件源。写, 改, 审这里的插件前先读本文件; 规则的真源在 HX-AIOA 仓库, 与那边对不上时以 HX-AIOA 为准, 并当场改本文件。

万物皆插件 = 处处可切面 (硬性, HX-AIOA #578, 全文与主人原话见 HX-AIOA 根 `AGENTS.md` 第 0 节 https://github.com/HengXin666/HX-AIOA/blob/main/AGENTS.md , 设计 https://github.com/HengXin666/HX-AIOA/blob/main/docs/design/aop.md ; 本仓库自己的根目录里没有这两份): 主人原话 "你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。" "我说过的话, 你就永远不要再第二次犯。" 提示词, 操作, 权限, 后续交互, 推送, UI 渲染都必须是插件与内部源码能叠加切面改写的具名切点; "加一个接插件的方块" 不算, 写死 = 打回; 交互评审与盲审必须检查此项。

第三方源不能带服务端代码, 改行为用声明式切面 (匹配, 改字段, 丢弃, 换皮; 异步切点还能 `call` 交给自己的 webhook 或 L3 Agent, 见上面的设计链接); 带 `when` 的声明是有条件短路, 和别的插件在同一切点上可以叠。第三方声明式切面在设计第 8 节 P5 才开放, 之前清单里没有 `aspects` 字段, 只能用现有扩展点; 需要的切点没有就去 HX-AIOA 提 issue 登记切点, 不在插件里绕。

## 先读

1. HX-AIOA 插件 skill: `.agents/skills/hx-aioa-plugin/SKILL.md` (https://github.com/HengXin666/HX-AIOA/blob/main/.agents/skills/hx-aioa-plugin/SKILL.md), 按它的步骤走。
2. 插件要任何界面 (看板, 页面, 总览卡片, 详情状态段) 时先读 `steps/3-implement/impl/ui.md` (AIOA Kit 组件目录, 写法示例, 插槽与图标) 和 `docs/api/plugin-ui.md`。
3. 清单格式与检查: 本仓库 `README.md`; 市场源的规则: HX-AIOA `docs/api/plugins.md` 的 "市场源" 一节。

## 第三方源能带什么 (HX-AIOA #118)

- 清单不能写 `"server": true`: 服务端代码只有官方源与主人私有源 (构建时编入部署, HX-AIOA #207) 能带, 第三方源的放行时返回 400。要跑自己的逻辑走 L3 (接入群的 Agent + pdata)。
- id 写成 `<作者>.<名字>`, 不能用官方命名空间 `hengxin666.*`, 旧 id 别名或 HX-AIOA 部署里已有的服务端插件 id, 否则市场列表跳过。
- 每个插件都要部署的管理员逐个放行; 同一版本改了内容会被 `digest` 核对拦下, 发新内容必须升版本。

## 界面 (硬性, HX-AIOA #214)

- 插件界面只有一条路: 服务端代码用 SDK `@hx-aioa/server/sdk` 的 `ui` / `recipes` 拼组件树 (`contributes.views`); 要独立页面, 总览卡片, 详情状态段就在清单 `contributes.mounts` 挂插槽 (`app.page` `overview.card` `plugin.detail`), 外框, 标题, 背景由宿主画。第三方源不能带服务端代码 (见上), 所以只能用清单声明的客户端扩展点 (命令, 设置, 带 `panel` 的组件等, 见 skill 的扩展点契约), 不能要求 HX-AIOA 主仓为某个插件写专属界面。
- 主题 (HX-AIOA hxTheme 1): 第三方源也能上架整套配色, 清单写 `contributes.themes[]` (每项 `{ id: "<插件 id>.<主题 id>", file: "themes/<主题 id>.json" }`), 纯主题插件写 `"kind": "theme"` (可以不写 `prompt`), 改了主题文件跑 build-index 把原文内嵌进 index.json; 主题文件只收 hex, 枚举, 钳制过的数字与 `assets/` 下的位图, 不写 CSS 与外链, 不要 `core.replace`; 字段与对比度规则见 HX-AIOA `docs/design/plugin-theme.md`, 市场 CI 用同一个 `parseThemeFile` 查。
- 一个界面只占一个入口 (HX-AIOA #218): 挂了 `app.page` 的界面不要再写进 `contributes.widgets` 的面板, 否则侧栏会出现两个同样的页面; 市场 CI 会报错。
- 不写客户端代码, 不申请 `ui.webview` (插件自带前端 #2624 只给官方源与主人私有源, 三方源要主人放行进主仓白名单 `tools/webview-allow.json`), 不手搓控件; 不拿 `text` 或 `note` 拼字符串冒充提示, 字段, 导航 (提示用 `banner`, 史低 / 目标价这类独立字段用行的 `facts`, 页内切换用 `tabs`, 次要信息用 `section` + `fold`)。
- 界面不定时拉 (HX-AIOA #1189, 主人原话 "非轮询的(节约 cf 额度)"): 数据变了由服务端推 `pdata_sync`, 界面写 `refresh: { data: true }`; 按时刻推进的用 `ctx.timers` 在下一个变化时刻推一次。`refresh.everySec` 只有清单声明 `budget.viewPoll: { everySec, why }` 才生效 (不小于 60 秒, 市场 CI 拦), 没声明宿主直接丢掉。
- 图标只用 Kit 目录 `UI_ICONS` 里登记的 Lucide 名。
- 需要的组件或插槽没有: 去 HX-AIOA 提 issue 加通用组件, 不在插件里绕。

## 测试与自审 (提交前自己做, 不等人提醒)

- 本地验证 (在 HX-AIOA 仓库里): `node --import tsx tools/check-plugins.ts <本仓库目录>` 与 `node --import tsx tools/build-index.ts <本仓库目录>`; CI (`.github/workflows/check.yml`) 拉 HX-AIOA 跑同样的检查, 并核对 `index.json` 已同步。
- 带 `views` 的插件 (只有官方源与私有源) 每个界面的单测调用 `@hx-aioa/server/testing` 的 `expectView(view, { slot })`, 预览用 HX-AIOA Web dev 的 `/?pvmock&pvsrc=<界面 JSON 地址>` 与主应用同类页面并排看。
- 改了插件目录就升版本, 跑上面的 `build-index` 同步 `index.json`。
- 提交正文写清跑了哪些检查, 结果如何。

## 内容

- 所有面向人的文字用中文, 中文里标点用英文半角, 句号用 `。`。
- 每个账号的数据只归自己 (`tenancy` 为 `{"audience": "all", "data": "own"}`)。
- 自研的上游接口细节不写进清单, README 与提示词 (会展示给装了的人); 放在自己的服务里, 由 L3 Agent 调用。
- 密钥只放 secret, 不进仓库。
