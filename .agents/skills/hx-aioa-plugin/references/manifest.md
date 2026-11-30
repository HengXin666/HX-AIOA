# 清单 plugin.json

真源: `protocol/src/v1/plugin.ts` (`parseManifest`, 基础字段), `plugin-v2.ts` (`checkExtras`, v2 字段), `plugin-clients.ts` (`clientFieldsError`), `manifest-check.ts` (`checkManifest`, 市场 CI 与服务端拉源共用)。只加不改: 不写 `api` 的旧清单按 `"1"` 理解, 照常能用。

## 目录

```
plugins/<id>/
  plugin.json     清单
  README.md       介绍 (也可以 README.html, 沙箱渲染不执行脚本)
  prompt.md       给 Agent 的提示词模板
  skill/          可选, 插件 skill (写了 agent.skill 才要有)
```

## 基础字段

| 字段 | 规则 |
|---|---|
| `id` | 新插件 `<GitHub 登录名小写>.<名字>`, 正则 `^[a-z0-9][a-z0-9-]{0,38}\.[a-z0-9][a-z0-9-]{0,31}$`, 与目录名一致; 旧 id (`todo` `gh`) 只作路径别名 |
| `name` `summary` `version` | 清单必填; `version` 是 semver |
| `icon` `author` `tags` | 展示用; `icon` 是 lucide 名; `index.json` 的条目要求 `name` `summary` `icon` `author` 齐全 |
| `readme` | 插件目录里的 `.md` 或 `.html` |
| `prompt` | 插件目录里的 `.md`, 占位符 `{{channel}}` `{{title}}` `{{base}}` |
| `group.title` | 必填 (旧 `base: true` 插件自动补); 安装建的群 channel 固定 `plugin-<id>` |
| `agent` | api 1 必填; api 2 可省, 省了就是无 Agent 插件, 只启用不安装。`agent.name` 必填, `agent.interval` 不小于 60 秒, `agent.skill` 是 `"大.小"` |
| `space` | 工作台布局, 格式见 `docs/api/spaces.md`; `space.tab` 只能是 `primary` `auto` `none`, `primary` 只给官方源与主人私有源 |

## v2 字段 (要写 `"api": "2"`)

api 1 清单写了下面任一字段都报 `用 X 需要 "api": "2"`。

| 字段 | 规则 |
|---|---|
| `engines.aioa` | 必填, 宿主协议版本范围, 现在写 `^2` |
| `engines.android` / `engines.web` | 客户端构建号范围, 见 `references/clients.md` |
| `clients` | `["android"]` `["web"]` `["android", "web"]` 或单独 `["*"]` (没有界面贡献); 不写按 `["android"]` |
| `builtWith` | `{ android?: N, web?: N }`, 只展示与排查 |
| `requires` / `optional` / `provides` | 键是 `service:<名字>` (正则 `^service:[a-z][\w.-]{0,63}$`), 值是版本范围 (`provides` 写具体版本) |
| `conflicts` | 插件 id 到版本范围, 声明不能共存 |
| `contributes` | 扩展点到贡献数组, 每个扩展点最多 64 项; 契约见 `references/ext-points.md` |
| `emits` | 事件名必须以 `<id>.` 开头 |
| `listens` | 事件名数组; `core.` 开头的只能是 `CORE_EVENTS` 里的 |
| `permissions` | 见下 |
| `budget` | `{ cron?, agentPoll?, requestsPerDay? }`, 见 `references/budget.md` |
| `server` | `true` 表示带服务端代码 (L2a), 必须与 `L2A_PLUGINS` 一致 |
| `tenancy` | 谁能用, 数据归谁 (#198): `audience` 写 `owner` (仅主人) 或 `all`; `data` 写 `own` (按账号隔离) 或 `shared` (共用主人的一份, 只给 `"server": true`); `all` 加 `shared` 时必写 `members` (`read` / `write`); 服务端插件必须与 `L2A_TENANCY` 一致, 详见 `docs/api/plugins.md` |

## 贡献项通用校验

- 非集合的贡献 id 必须以 `<插件 id>.` 开头, 最长 96; 同一扩展点内不能重复; 跨插件撞名是 `duplicate` 冲突。
- `before` `after` `reads` `writes` 是字符串数组。pipeline 扩展点必须写 `writes`, 且只能写该点允许的字段。
- 贡献 single 扩展点 (`core.*`) 必须有权限 `core.replace`。
- 贡献 `run: "server"` 的扩展点 (`push.route` `message.beforeSend` `core.push.transport`) 必须 `"server": true`。
- 单项可写 `clients` 收窄到某些端。

## 权限

| 权限 | 含义 | 高危 | 运行时 |
|---|---|---|---|
| `data:own` | 读写自己的 pdata 集合 | 否 | pdata 接口校验 |
| `data:read:<插件>.<集合>` | 读别的插件的集合 | 是 | pdata 接口校验调用方清单 |
| `push:send` | 发推送 | 否 | 目前只有常量, 没有执行点 |
| `net:<域名>` | 服务端出网, `net:*.example.com` 放行子域, `net:*` 全放 | 是 | 只给 `"server": true`; `ctx.fetch` 按它拦截 |
| `ui.webview` | WebView 插槽 | 是 | 两端插槽都没做 |
| `core.replace` | 替换 single 核心扩展点 | 是 | 清单校验强制 |

高危 (`isRisky`): 放行后列进白名单项的 `risky`, 客户端在放行与启用前单独确认。确认只在客户端做, 服务端不强制。

## 市场 CI 额外检查 (`tools/check-plugins.ts`, `tools/plugin-index.ts`)

- 目录名等于 `id`; `index.json` 里的版本等于清单版本; `readme` 与 `prompt` 文件存在。
- PR 作者不是维护者时, 改动的插件命名空间必须等于 PR 作者登录名。
- `"server": true` 与 `L2A_PLUGINS` 双向一致。
- `requires` 不成环; 每个插件只带上依赖的提供者也能单独装上; 全部放进白名单做 `checkPlugins` (冲突与预算)。
- 设了 `BASE`: 插件目录改了必须升版本且不倒退; 新增或升版本的插件按严格规则查端声明 (必须写 `clients` 与每个端的 `engines.<端>`) 与 `tenancy`。
- 带 `--all` (官方源与主人私有源的 CI) 时每个插件都按严格规则查, 不管升没升版本。
- 写了 `agent.skill` 的插件必须带 `skill/manifest.json`, 版本一致, `files` 与目录一一对应; skill 改了要升 `agent.skill`。
