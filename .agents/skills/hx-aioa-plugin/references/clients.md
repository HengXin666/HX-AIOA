# 按端兼容与能力表

真源: `protocol/src/v1/client-caps.ts` (能力表 `CLIENT_CAPS`, `CLIENT_POINTS`, `CLIENT_PERMS`), `protocol/src/v1/plugin-clients.ts` (`clientLevel`, `uiNeeds`, `missingCaps`, `narrowSpace`), `protocol/src/v1/manifest-check.ts`。接口语义见 `docs/api/plugins.md` 的按端兼容一节。

## 清单怎么写

| 字段 | 写法 |
|---|---|
| `clients` | 支持的端 `["android", "web"]`; 没有任何界面贡献 (工作台, 客户端扩展点, `ui.webview`) 的写 `["*"]`, 不能和具体端混写; 不写按 `["android"]` |
| `engines.android` / `engines.web` | 构建号范围, 只允许 `>=N`, `<N`, `*`, 空格表示 "且", 例 `">=121"`; 最低构建号是各 `>=N` 里最大的 |
| `builtWith` | 开发验证时用的构建号, 只展示 |
| 单项 `clients` | `contributes` 的单项, `space` 的面板与组件可以再收窄 |

构建号: 安卓 = Release 标签 `android-N` 的 N (versionCode); Web = `deploy.yml` 的运行号 (`version.json` 的 `web`)。

## 级别

| level | 条件 | 客户端表现 |
|---|---|---|
| `ok` | 声明了该端 (或 `*`), 构建号在范围内或未知 | 照常 |
| `update` | 构建号低于下界, `need` 给出要更新到的号 | 提示更新, 灰掉界面贡献 |
| `unsupported` | 没声明该端, 或超出上界 | 不给该端界面入口 |

不支持的端不下发插件工作台与客户端渲染的贡献, 数据 (pdata, 事件) 照常。

## 界面需求怎么算 (`uiNeeds`)

- 有 `space`: 需要工作台, 加每种用到的组件类型 (按端裁剪后)。
- `widgets` 带 `panel`: 同样算工作台与组件类型 (它会落成插件空间)。
- 其它客户端渲染的扩展点 (`commands`, 不带 panel 的 `widgets`, `settings`, `core.theme.base`, `core.chat.renderer`): 按扩展点算; 能力表 `native` 里登记了该插件的端也算支持 (手写页面)。
- 客户端权限 `ui.webview`。
- `collections` 与服务端执行的扩展点和端无关。

市场 CI 用 `missingCaps` 对每个声明的端, 在最低构建号上查能力表, 缺什么就报什么。

## 维护能力表

- 客户端新增或接上一种组件, 扩展点, 权限时, 同一 PR (或发布后的跟进 PR) 在 `CLIENT_CAPS` 登记 "从哪个构建号起", 用合并后那次 Release / 部署的号; 只登记真实可用的, 没接的不写。
- 安卓附画廊截图, Web 附截图测试; `known` 跟着最新发布的构建号。
- 客户端为某个插件手写了页面 (不走通用渲染) 时, 登记进 `native`。
- 改了能力表后跑 `BASE=origin/main pnpm run check:plugins`, 看 "插件 x 端" 矩阵是否符合预期。
- 写插件时如果某个端还不支持需要的能力, 收窄 `clients` 或单项 `clients`, 不要虚报构建号; 市场 CI 会查构建号是否发布过 (安卓查 `android-*` 标签, Web 查 main 上成功的部署运行号), 离线时退回 `known` 判断。
