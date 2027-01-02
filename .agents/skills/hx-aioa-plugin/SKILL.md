---
name: hx-aioa-plugin
description: "HX-AIOA 插件开发的接口总览与流程: 选层 (L0 声明, L1 客户端渲染的扩展点, L2a 服务端代码 defineServerPlugin, L3 群 Agent 加 pdata), 清单 plugin.json 字段与校验, 十四个扩展点的契约, 插件自带前端 (contributes.frontends, 沙箱 iframe, @hx-aioa/frame-sdk), 服务端插件 SDK (路由门控, cron, webhook, 服务, 事件, pipeline, 推送通道, 出网权限), 依赖与事件总线, 按资源共享 (清单 shares, ctx.access, 内核共享面板), 权限, 免费额度与性能约束, 按端兼容能力表, 本地验证, 市场 CI, 版本与 index.json, 官方源与私有源上架, 部署顺序, 审查清单。用于为 HX-AIOA 写新插件或改插件, 给插件加扩展点贡献 (命令, 组件, 设置, 集合, 主题, 聊天呈现, 推送路由, 消息改写, 推送通道), 写或迁移服务端插件, 把插件上架到官方源或私有源, 审查插件 PR, 有人问某个功能该做成内置还是插件, 该用哪一层, 或插件架构链路 (protocol 的清单与扩展点, server/src/plugins/sdk) 改了要同步本 skill 时。"
metadata:
  author: HengXin666
  version: "1.16"
---

# hx-aioa-plugin

HX-AIOA 插件的对外接口总览。写, 改, 审插件都从这里进。一切以仓库当前代码为准: 类型真源是 `protocol/src/v1/` (`plugin-v2.ts` `plugin-api.ts` `plugin-l2a.ts` `plugin-tenancy.ts` `client-caps.ts` `plugin-clients.ts` `plugin-check.ts`), 服务端运行时在 `server/src/plugins/` (内核 `kernel.ts`, 宿主 `sdk/`)。本 skill 与代码不一致时信代码, 并按 `entries/maintain.md` 改本 skill。

## 先选层

能用低层就不用高层。层越高越要信任, 部署越重。

| 层 | 是什么 | 谁执行 | 信任与发布 |
|---|---|---|---|
| L0 声明 | 清单, 提示词模板 `prompt.md`, 工作台 `space`, `settings`, `collections`, 主题令牌 | 宿主解释 | 任何源; 管理员放行即生效, 不部署 |
| L1 客户端扩展点 | `commands` `widgets` `themes` `core.theme.base` `core.chat.renderer` 的声明 | 各端按 `/api/v1/plugin-contrib/{point}` 渲染, 不加载插件代码 | 同 L0, 但要客户端能力表支持该端 |
| L1 自带前端 | `contributes.frontends`: 插件 `web/` 下的网页, 在整页插槽的沙箱 iframe 里跑, 数据只经宿主的桥 | Web (web-1312 起) 画 iframe, 其它端画 `fallback` 界面 | 官方源与主人私有源; 三方源要进白名单 `tools/webview-allow.json`; 权限 `ui.webview` (高危) |
| L2a 服务端代码 | `defineServerPlugin`: 路由, 定时, webhook, 服务, 事件, pipeline, 推送通道 | Hub DO 内, 编进部署 | 只有合进主仓或主人私有源 (构建时编入, #207) 的受信代码; 清单 `"server": true` |
| L3 外部 Agent | 群 + 接入的 Agent + 插件数据 pdata | 用户自己的 Agent | 任何源; 第三方要跑逻辑只能走这层 |

宿主不把插件代码加载进自己的页面; 唯一的例外是自带前端 (#2624): 插件网页随 Web 构建打包, 在整页插槽的沙箱 iframe (只给脚本, 不同源, 不能联网) 里跑, 只经桥调本插件接口, 安卓还没做 (画 `fallback`)。第三方源不能声明 `"server": true`, 开发模式也不能装带服务端代码的插件。

| 我要做 | 用什么 | 层 |
|---|---|---|
| 一套群玩法: 群 + Agent + 工作台 | 清单 `agent` + `prompt.md` + `space` | L0 + L3 |
| 命令面板里加一条命令 | `contributes.commands`, `run` 写 api / open / send 之一 | L1 |
| 插件自己的空间里放一块面板 | `contributes.widgets` 带 `panel`, 落成空间 `widgets:<插件 id>` | L1 |
| 插件要自己的整套界面 (看板, 登录, 表单, 分组树) | `contributes.views` + 代码 `views` (服务端拼组件树), 面板里放 `plugin_view`; 不在两端手写插件专属界面 (#209) | L2a |
| 插件要自己设计的整页界面 (自己的排版, 动效, 主题细节), 不受 Kit 组件限制 | `contributes.frontends` (插槽 `space.page` / `app.page`) + `web/` 网页 + `@hx-aioa/frame-sdk`, 同时留一份 `views` 界面做 `fallback`; 写法见 `steps/3-implement/impl/frontend.md` | L1 + L2a |
| 插件要一个独立页面, 总览卡片, 插件详情里的状态段 | `contributes.mounts` 把界面挂到插槽 (`app.page` `overview.card` `plugin.detail`), 外框由宿主画 (#214) | L2a |
| 内置插件认领宿主已有的原生页 (资源子项, 空间整页, 页头统计弹窗) | `contributes.mounts` 写 `host` (`HOST_PAGES` 里的 id) 挂到 `res.nav` / `space.page` / `space.action`, 不用服务端代码 (#1359) | L1 |
| 让用户调插件选项 | `contributes.settings`; 服务端插件用 `ctx.settings(uid)` 读 | L0 |
| 存插件数据 | `contributes.collections` + 权限 `data:own`, pdata 接口 | L0 |
| 整套配色主题 | `themes` (主题文件 hxTheme 1, 纯主题插件写 `kind: "theme"`) | L1 multiple |
| 改消息列表样式 (旧: 换颜色) | `core.chat.renderer` (旧 `core.theme.base`) + `core.replace` | L1 single |
| 消息入库前改写或丢弃 | `message.beforeSend` + `pipes` | L2a pipeline |
| 改推送路由 (静音, 换渠道) | `push.route` + `pipes` | L2a pipeline |
| 换掉内置推送通道 | `core.push.transport` + `core.replace` + `transports` | L2a single |
| 新接口, 定时, webhook, 出网, 用密钥 | `defineServerPlugin` 的 `routes` `cron` `hooks` `ctx.fetch` | L2a |
| 给别的插件提供能力 | 清单 `provides` + 代码 `provides` | L2a |
| 新消息到来或别的插件启停时做事 | 清单 `listens` (`core.message` 等) + 代码 `listens` | L2a |
| 读别的插件的数据 | 权限 `data:read:<插件>.<集合>` (高危) | L0 / L3 |
| 让别的账号一起看或改我的某个资源 (如一个看板, 一个分区) | 清单 `shares` + 代码 `shares` 与 pdata `shareOf`, 读写前 `ctx.access`; 入口是命令 `run: { share }` 打开内核共享面板 | L2a |
| 第三方作者要跑自己的逻辑 | 群 Agent + pdata | L3 |

分不清功能该做成内置还是插件时, 不要自己定, 在 issue 里问主人。插件的数据与界面只进插件空间和它声明的贡献点 (含插槽), 不进底栏与侧栏固定项; 总览只在用户添加了插件的总览卡片时出现。

## 流程

一次插件开发按下面五步走, 每步的契约在它的 `index.md`。

| 步骤 | 只做什么 | 契约 |
|---|---|---|
| 1 选层 | 定层, 扩展点, 是否带服务端代码 | `steps/1-choose/index.md` |
| 2 清单 | 写 `plugins/<id>/plugin.json` 并过校验 | `steps/2-manifest/index.md` |
| 3 实现 | 按层实现, 每层一份做法 | `steps/3-implement/index.md` |
| 4 验证 | 单测, 类型检查, 市场 CI | `steps/4-verify/index.md` |
| 5 上架 | 升版本, 索引, 合并, 部署, 放行 | `steps/5-publish/index.md` |

第 3 步的做法按层分文件。

- `steps/3-implement/impl/declare.md`: L0, 只写声明 (提示词, 工作台, 设置, 集合, 主题) 时读。
- `steps/3-implement/impl/client.md`: L1, 加命令, 组件, 聊天呈现, 或要让某个端支持新能力时读。
- `steps/3-implement/impl/server.md`: L2a, 新增或改服务端插件代码时读。
- `steps/3-implement/impl/agent.md`: L3, 插件带群 Agent, 提示词或插件 skill 时读。
- `steps/3-implement/impl/ui.md`: 插件要任何界面 (看板, 页面, 总览卡片, 详情状态段) 时先读, 含 AIOA Kit 组件目录, 写法示例, 插槽与图标。
- `steps/3-implement/impl/frontend.md`: 插件自带整页网页前端 (`contributes.frontends`) 时读, 含清单, `web/` 入口, SDK, 桥, 插槽, 回落与三方白名单。

## 硬规则

- 插件界面两条路: 默认服务端代码用 SDK 的 `ui` / `recipes` 拼组件树 (`contributes.views`), 要新位置或新页面就挂插槽 (`contributes.mounts`) (#214), 不手搓控件, 不拿 text 或 note 拼字符串冒充提示, 字段, 导航, 每个界面的单测调用 `expectView`, 告警当错误; 要自己设计整页时可以自带前端 (`contributes.frontends`, #2624), 只占 `space.page` / `app.page`, 必须同时声明 `ui.webview` 与一份 `views` 里的 `fallback`, 颜色只用宿主注入的 `var(--sem-*)`, 数据只经 `@hx-aioa/frame-sdk` 调本插件接口, 数据变化按 `onChanged` 局部重取不整页重载。卡片, 消息下方等其它插槽仍只用声明式界面。
- 处处可切面 (#578, 设计 `docs/design/aop.md`): 插件要改核心或别的插件的行为, 走具名切点上的切面, 不要求主仓为某个插件加分支; 现有 12 个扩展点是切点的前身。切点运行时 `aop.run` 已落地 (#1168, `server/src/aop/run.ts`): 官方与私有源的服务端插件在 `defineServerPlugin` 的 `aspects` 按协议 `AOP_POINTS` 里的切点挂切面, 在 `aspectMeta` 声明 `mode` / `writes` / `before` / `after` / `reach` (不写按 `around` 且可改全部非 `ctx` 字段, 出错照旧往外抛); 链按切点的主体账号与 `reach` 组; 第三方源的声明式切面与 `call` 在 P5; 缺的切点去主仓提 issue, 在功能阐述 `### 切点` 段登记要切的点。审插件与审内核改动都查 "这个行为能不能被切"; 同一切点上多个插件各自有条件短路 (`around`: `是我的 ? 自己处理 : next()`) 可以叠, 只有无条件替换 (`replace`) 互斥, 认 "是不是我的" 用宿主给的 `jp.self.id` 与 Agent 的 `plugin` 归属, 不写插件 id 字面量; 改结果按清单 `writes` 追加或去掉自己的那几项 (`channels` 追加自己的通道), 不整组覆盖, 入参同时归属别的插件时不短路 (设计第 3.3, 3.4 节)。
- 服务端插件只经 `defineServerPlugin` 接入, 内核文件不点名具体插件; 新增一个只动自己的目录, `BUILTIN_L2A` (并进 `L2A_PLUGINS`) 与 `server/src/plugins/registry.ts` 各一行。 内核要用某个插件的服务时按能力取 (#1912): 协议 `L2A_CAPS` 登记 `能力名 → 插件 id`, 插件在 `defineServerPlugin` 声明 `caps`, 内核只写 `capOn(core, "<能力>", uid)` / `capOf` (`server/src/plugins/caps.ts`), 不 import 插件 id 常量; 内核文件点名插件 id 由 `check-aop` 的 `pluginIds` 棘轮拦 (只减不增, 每个一行理由, 口径同尺子 `dup.kernelPluginIdFiles`)。插件给 Agent 的动作写在 `defineServerPlugin` 的 `actions` 并在清单 `actions` 声明 (写操作标 `write`), Agent 经 `plugin.action.run` 调, 不另开内核路由 (网盘, 主机, 邮件都是这样接)。外接令牌默认只能用只读动作; 服务端插件给自己开的会话颁令牌时, 可用 `pluginGrantActions(core, ctx.id, [...])` (`server/src/ctx/grant-actions.ts`) 放行自己清单里标了 `write` 的动作, 记在 `CtxGrant.actions` (#2273, 代码评审的 `submit`), 别的插件的动作与请求体都填不进。私有源的服务端插件不改这两处, 由 `pnpm run gen:private` 生成登记表, 契约见 `docs/design/private-plugins.md`。
- 随部署清单 (`defineServerPlugin` 的 `manifest`) 一律 import 清单文件, 不手写残缺对象: 官方插件 import `plugins/<id>/plugin.json`; 代码在主仓, 上架清单在私有源的 (`hengxin666.hxoa`, `hengxin666.cloud-agent`) import 同版本副本 `server/src/<插件>/manifest.json`, 不放 `plugins/` (进公开 `index.json` 会遮住私有源同 id 条目), 也不进 `builtins.ts` 的 `BUNDLED` (会不经管理员换白名单快照); `server/test/shipped-manifest.test.ts` 核对清单 views / actions / mounts 与代码一致 (#1357); 两份清单一起改, 私有源 CI 用 gh 读主仓 main 的副本与上架清单逐字段比 (只忽略 `budget.viewPoll`), 漏改一边就红 (#1363, `docs/design/private-plugins.md`)。
- 清单在运行时强制: 代码里实现的服务, 事件, pipeline, 通道都必须在清单声明, 出网只放行 `net:` 声明的主机。
- 启用缺依赖, 停用断依赖都返回 409 `plugin_needs_deps`, 不连带开关。
- 热路径 (门控, pipeline, 事件分发) 不查库, 不新增 DO 跳转, 不在 Hub DO 上挂长连接; 细节见 `references/budget.md`。
- 插件带来的过程状态与派生态不进 Hub 的 `ev` 与表 (根 `AGENTS.md` 第 3 节 CF 红线): 存插件后端, 经已有的切点 `store.vps.call` (主人 VPS 的 hxoad pstore, 没有时 core 回 503, 插件退回 core 的写法), DO 内存留副本, 实时只发临时帧; 样板是云 Agent 的回合卡 (#22166, `server/src/cloud-agent/turn-live.ts`, 切点 `agent.turn.load` / `store` / `replay` / `receipt.post`, 说明 `docs/features/turn-offload.md`): 进行中的存后端, 首段插一行原生消息把位置定住 (只插不删), 落定原地写它 (记 rev), 刷新与 DO 醒来经回放切点补回, 客户端把临时卡原地盖在那一行上
- 插件目录有任何改动就升 `version`, 与 `index.json` 一起改并跑 `pnpm run build:index`。
- 改界面相关能力要两端对齐, 能力表只登记已发布的构建号。
- 共享只给真正按资源协作的场景 (几个人一起维护同一份清单, 看板, 分区); 个人数据, 设置, 令牌, 整个插件都不共享。插件不发邀请, 不发通知, 不自己授权, 不自建成员表; 内核共享面板是唯一入口, 细节见 `references/runtime.md` 的 "共享" 一节。

## 参考

- `references/manifest.md`: 写或审 `plugin.json` 时读, 含全部字段, 校验规则, 权限与高危确认。
- `references/ext-points.md`: 要给某个扩展点贡献时读, 含十四个扩展点的基数, 谁执行, 必填字段, 各端支持。
- `references/server-sdk.md`: 写服务端插件时读, 含 `defineServerPlugin` 每个字段, `PluginContext`, 完整示例与新增步骤。
- `references/runtime.md`: 涉及服务依赖, 事件总线, 门控与启停生命周期时读。
- `references/budget.md`: 估请求, 写库, CPU 开销, 或填 `budget` 字段时读。
- `references/clients.md`: 写 `clients` / `engines.<端>`, 或客户端接上新能力要改能力表时读。

## 独立入口

- `entries/review.md`: 审查插件 PR 时按它逐项过。
- `entries/maintain.md`: 插件架构链路 (清单字段, 扩展点, SDK, 接口) 改了, 要同步本 skill 时读。

## 产物规范

本 skill 自身与它产出的文本 (插件的 README, prompt.md, 文档, 本目录的文件) 受两组门禁约束, 规则正文在 hx-make-skill 里, 不在这里复制。hx-make-skill 的唯一来源是 HX-Home 的 `.agents/skills/hx-make-skill` (见 HX-Home 的 `AGENTS.md`), 本仓库不带副本。

- 文本门禁 (硬约定三): 用英文半角标点, 中文句号 `。` 例外; 标点后接内容补一个空格; 正文行末只允许 `?` 或 `。`; 不把一句话折成两行。判据见 `hx-make-skill/references/prose-rules.md`。
- 代码质量 (硬约定四): 一个目录不超过 6 个文件, 单文件不超过 300 行, 源码只用 `.ts`, 一段注释不超过 10 行且只说做什么。判据见 `hx-make-skill/references/code-quality.md`。仓库代码另守 `AGENTS.md` 第 4 节 (文件不超过 500 行, 同一字面量 3 次以上提常量, 不写绝对路径)。

改完本 skill 跑三道门禁, 全部退出码 0 才算过。

```bash
cd <HX-Home>/.agents/skills/hx-make-skill
uv run scripts/validate_skill.py <仓库>/.agents/skills/hx-aioa-plugin --strict
uv run scripts/prose_rules.py --check <仓库>/.agents/skills/hx-aioa-plugin
uv run scripts/check_layout.py <仓库>/.agents/skills/hx-aioa-plugin
```
