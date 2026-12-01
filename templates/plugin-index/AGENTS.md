# 插件源 Agent 规范

本仓库是 HX-AIOA 的插件源。写, 改, 审这里的插件前先读本文件; 规则的真源在 HX-AIOA 仓库, 与那边对不上时以 HX-AIOA 为准, 并当场改本文件。

## 先读

1. HX-AIOA 插件 skill: `.agents/skills/hx-aioa-plugin/SKILL.md` (https://github.com/HengXin666/HX-AIOA/blob/main/.agents/skills/hx-aioa-plugin/SKILL.md), 按它的步骤走。
2. 插件要任何界面 (看板, 页面, 总览卡片, 详情状态段) 时先读 `steps/3-implement/impl/ui.md` (AIOA Kit 组件目录, 写法示例, 插槽与图标) 和 `docs/api/plugin-ui.md`。
3. 清单格式与检查: 本仓库 `README.md`。

## 界面 (硬性, HX-AIOA #214)

- 插件界面只有一条路: 服务端代码用 SDK `@hx-aioa/server/sdk` 的 `ui` / `ui.recipes` 拼组件树 (`contributes.views`); 要独立页面, 总览卡片, 详情状态段就在清单 `contributes.mounts` 挂插槽 (`app.page` `overview.card` `plugin.detail`), 外框, 标题, 背景由宿主画。不用改 HX-AIOA 主仓。
- 一个界面只占一个入口 (HX-AIOA #218): 挂了 `app.page` 的界面不要再写进 `contributes.widgets` 的面板, 否则侧栏会出现两个同样的页面; 市场 CI 会报错。
- 不写客户端代码, 不申请 `ui.webview`, 不手搓控件; 不拿 `text` 或 `note` 拼字符串冒充提示, 字段, 导航 (提示用 `banner`, 史低 / 目标价这类独立字段用行的 `facts`, 页内切换用 `tabs`, 次要信息用 `section` + `fold`)。
- 图标只用 Kit 目录 `UI_ICONS` 里登记的 Lucide 名。
- 需要的组件或插槽没有: 去 HX-AIOA 提 issue 加通用组件, 不在插件里绕。

## 测试与自审 (提交前自己做, 不等人提醒)

- 每个界面的单测调用 `@hx-aioa/server/testing` 的 `expectView(view, { slot })`, lint 告警当错误; 确实要豁免时写 `allow: [{ rule, why }]`。
- 本地验证 (在 HX-AIOA 仓库里): `AIOA_PRIVATE_PLUGINS=<本仓库目录> npm run gen:private && npm run typecheck && npm run test:private`; CI 会拉 HX-AIOA 跑同样的检查。
- 预览: HX-AIOA Web dev 打开 `/?pvmock&pvsrc=<界面 JSON 地址>`, 和主应用同类页面并排看, 看不出是两套 UI 才算过。
- 改了插件目录就升版本, `npm run build:index` 同步 `index.json`。
- 提交正文写清跑了哪些检查, 结果如何。

## 内容

- 所有面向人的文字用中文, 中文里标点用英文半角, 句号用 `。`。
- 每个账号的数据只归自己 (`tenancy` 为 `{"audience": "all", "data": "own"}`)。
- 自研的上游接口细节只写在 `server/` 里, 不写进清单, README 与提示词 (会展示给装了的人)。
- 密钥只放 secret, 不进仓库。
