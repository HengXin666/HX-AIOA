# 私有源带服务端代码: 构建时编入部署 (#207)

主人私有源 (`aioa-private-plugins`, #118 #124) 原来只能放清单, 带 `"server": true` 的插件代码仍得进公开主仓。本文是补上这一段的设计: 私有源的服务端插件在部署构建时编进 Worker, 与内置插件走同一套 `defineServerPlugin`, 门控, 按账号独享 (#200), 出网白名单。

## 为什么是构建时编入

- #99 补充 2 定的是 L2a (编进 Worker, 免费计划可用), Dynamic Workers (L2b) 只有付费计划, 不做。
- 编入后私有插件就是普通 L2a: `L2A_PLUGINS` 里有它, 放行检查 `plugin_needs_deploy`, 市场 CI 的 `"server": true` 与登记表一致性检查都不用改。
- 部署顺序不变: 私有源改了服务端代码, 合进私有源 main 后手动跑一次主仓的 `deploy.yml`。

## 挂载契约

| 位置 | 内容 |
| --- | --- |
| 私有源 `<id>/plugin.json` | 清单, `"server": true`, 写 `tenancy` (只能按账号独享) |
| 私有源 `<id>/server/plugin.ts` | 入口, 默认导出 `defineServerPlugin(...)`, `id` 与目录名一致 |
| 私有源 `<id>/server/test/*.test.ts` | 单测, 用 `node:test` |
| 宿主接口 | 只经 `@hx-aioa/server/sdk` 引入 (`server/src/plugins/sdk/exports.ts`), 不直接引内核文件; 不够用时在那里加导出 |
| 测试夹具 | `@hx-aioa/server/testing` (`hub()`, `row()`, `memSql()`, `expectView()`) |
| 插件界面 (#214) | 声明了 `contributes.views` 的插件, 单测必须对每个界面调用 `expectView` (挂插槽的带 `slot`), `pnpm run test:private` 先查这一条; 组件目录与写法见 `docs/api/plugin-ui.md` |
| 协议 | 用 `@hx-aioa/protocol` 的公开常量与类型; 插件自己的私有常量留在私有源 |

只有清单的私有插件 (如 hxoa, 云 Agent, 代码仍在主仓) 不受影响, 生成时跳过。

## 两份清单要一起改 (#1357 #1363)

hxoa 与云 Agent 的代码在主仓, 清单有两份:

| 清单 | 位置 | 谁用 |
| --- | --- | --- |
| 上架清单 | 私有源 `hengxin666.cloud-agent/plugin.json`, `hengxin666.hxoa/plugin.json` | 市场展示, 放行白名单 |
| 随部署副本 | 主仓 `server/src/cloud-agent/manifest.json`, `server/src/hxoa/manifest.json` | `plugin.ts` import, 单测 `server/test/shipped-manifest.test.ts` 核对与代码一致 |

- 改清单 (升版本, 加挂载, 改权限等) 两边一起改: 主仓 PR 改随部署副本, 私有源 PR 改上架清单并 `build:index` 同步 `index.json`, 两边版本号相同。先合主仓, 再合私有源 (私有源 CI 读的是主仓 main)。
- 漏改一边私有源 CI 会红: 任务 "上架清单与随部署副本一致" (私有源 `tools/check-shipped.mjs`) 用 gh 读主仓 main 的随部署副本, 与上架清单逐字段比; 只忽略 `budget.viewPoll` (只随代码走), 键序与排版不同不算。私有源的 PR, 推 main, 每日定时都跑, 主仓合了副本而私有源没跟, 最迟第二天也会红; 手动跑可指定主仓 ref, 先核还没合的分支。
- 上架清单不搬进主仓公开的 `plugins/`: 会遮住私有源 (#1357)。

## 生成

`pnpm run gen:private` (`tools/private-plugins.ts`, `postinstall` 也跑):

1. 找私有源: 环境变量 `AIOA_PRIVATE_PLUGINS` (目录, 逗号分隔), 不设就是 `private/` 下的每个目录。
2. 校验每个 `"server": true` 的插件: 目录名等于 id, 有入口, 写了 tenancy, 跨源不重复。
3. 把清单与 `server/` 拷到 `server/src/private/<id>/` (README 与提示词不进部署包)。
4. 生成 `server/src/private/registry.ts` (`PRIVATE_SERVER_PLUGINS`) 与 `protocol/src/v1/plugin-l2a-private.ts` (`PRIVATE_L2A`, `PRIVATE_L2A_TENANCY`), 分别并入 `SERVER_PLUGINS` 与 `L2A_PLUGINS` / `L2A_TENANCY`。

`private/`, `server/src/private/` 与生成的协议文件都在 `.gitignore`。没有私有源时生成空表, 公开构建与原来一样。登记表与 `L2A_PLUGINS` 对不上时 `tsc` 报错 (`satisfies Record<L2aPlugin, ...>`)。

本地: 把私有源克隆到 `private/<名字>` (或设 `AIOA_PRIVATE_PLUGINS`), 跑 `pnpm run gen:private && pnpm run typecheck && pnpm run test:private`。改私有源后要重新生成, 挂载目录是拷贝。

## CI 与部署

- 主仓 `plugins.yml` 的 `private` 任务: 用 `tools/fixtures/private-plugins` 当私有源, 生成, 类型检查, 跑夹具单测, 证明链路可用; 不需要任何密钥。
- `deploy.yml`: 配了仓库 secret `PRIVATE_PLUGINS_KEY` (私有源的只读 deploy key) 时把私有源拉到 `private/plugins`, `pnpm install --frozen-lockfile` 时生成, 再跑 `pnpm run test:private`, 类型检查, 部署。没配时跳过, 照常部署公开部分。
- 私有源 CI: 拉主仓, `AIOA_PRIVATE_PLUGINS` 指向自己, 生成, 类型检查, 单测, 市场检查 (`check-plugins --all`); 另有任务核对上架清单与主仓随部署副本 (见上文 "两份清单要一起改")。

## 保密边界

| 产物 | 私有代码在不在 | 说明 |
| --- | --- | --- |
| 公开仓库 | 不在 | 挂载目录与生成物都忽略; 只有通用宿主 (sdk 出口, 生成脚本, 夹具) |
| Worker 包 | 在 | 只经 `wrangler deploy` 上传, 不能公开下载; 不开 `upload_source_maps` |
| Web 静态资源 | 不在 | Web 只引 protocol, 公开的只有插件 id 与 tenancy (本就出现在市场) |
| 安卓 APK, Release 资源 | 不在 | 安卓不用 TS 代码; 通用看板读 pdata |

Web 的 JS 天然公开, 所以私有插件要界面时, 界面只调插件自己的 AIOA 接口与 pdata, 自研的上游接口细节只留在服务端代码里。

## 客户端界面

客户端不把插件 JS 加载进宿主页面 (#99, #176); 私有插件要自带前端 (#2624, `docs/design/plugin-frontend.md`) 时前端包跑在沙箱 iframe 里, 构建时经 `AIOA_PLUGIN_WEB_DIRS` 打进 Web 静态资源, 注意静态资源对能访问部署的人都可下载, 所以前端里同样不放自研上游细节。私有插件的整套界面走插件界面 (#209): 服务端代码用 `views` 拼一棵声明式组件树 (表单, 列表, 分组树, 进度, 提示条等), 两端通用渲染, 动作回到插件自己的 `act`。公开仓库与客户端里没有任何私有插件专属的界面或数据约定; 能用的组件见 `protocol/src/v1/plugin-view.ts`, 不够时在核心加通用组件, 不加插件专属组件。

## 第一个用户

主人私有源里的比价插件: 采集, 登录, 调度与限流都在私有源, 看板是它自己的 `views`, 公开仓库不含它的任何代码或数据约定。存量工作台里已删掉的旧组件类型 `price_watch` 由它的界面声明 `legacy` 接管; 这个界面已经在它的组件空间里, 所以旧组件直接拿掉, 只剩组件空间一份。
