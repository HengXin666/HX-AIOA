# 清单 plugin.json

真源: `protocol/src/v1/plugin.ts` (`parseManifest`, 基础字段), `plugin-v2.ts` (`checkExtras`, v2 字段), `plugin-clients.ts` (`clientFieldsError`), `manifest-check.ts` (`checkManifest`, 市场 CI 与服务端拉源共用)。只加不改: 不写 `api` 的旧清单按 `"1"` 理解, 照常能用。

## 目录

```
plugins/<id>/
  plugin.json     清单
  README.md       介绍 (也可以 README.html, 沙箱渲染不执行脚本)
  prompt.md       给 Agent 的提示词模板
  assets/         可选, 图标与截图 (#203), 只能被 iconImage 与 gallery 引用
  skill/          可选, 插件 skill (写了 agent.skill 才要有)
```

## 基础字段

| 字段 | 规则 |
|---|---|
| `id` | 新插件 `<GitHub 登录名小写>.<名字>`, 正则 `^[a-z0-9][a-z0-9-]{0,38}\.[a-z0-9][a-z0-9-]{0,31}$`, 与目录名一致; 旧 id (`todo` `gh`) 只作路径别名 |
| `name` `summary` `version` | 清单必填; `version` 是 semver |
| `icon` `author` | 展示用; `icon` 是 lucide 名 (图片拉不到时的兜底); `index.json` 的条目要求 `name` `summary` `icon` `author` 齐全 |
| `readme` | 插件目录里的 `.md` 或 `.html` |
| `prompt` | 插件目录里的 `.md`, 占位符 `{{channel}}` `{{title}}` `{{base}}` |
| `group.title` | 必填 (旧 `base: true` 插件自动补); 安装建的群 channel 固定 `plugin-<id>` |
| `agent` | api 1 必填; api 2 可省, 省了就是无 Agent 插件, 只启用不安装。`agent.name` 必填, `agent.interval` 不小于 60 秒, `agent.skill` 是 `"大.小"` |
| `space` | 工作台布局, 格式见 `docs/api/spaces.md`; `space.tab` 只能是 `primary` `auto` `none`, `primary` 只给官方源与主人私有源 |

## 展示字段 (#203, `plugin-show.ts` 的 `showError`)

| 字段 | 规则 |
|---|---|
| `icon` | lucide 图标名 (小写字母数字和 -), 图片拉不到时的兜底; 再不行用 `puzzle` |
| `iconImage` | 插件目录 `assets/` 下的方形 PNG / WebP, ≤64KB, 边长 64 到 1024 (建议 256) |
| `gallery` | 截图, 最多 6 张: `[{ "src": "assets/x.webp", "caption"?: "≤40 字", "client"?: "android" \| "web" }]`; PNG / WebP / JPEG, 每张 ≤400KB, 宽 ≤1600; 详情页把请求方这个端的排前面 |
| `category` | 受控分类 1 到 2 个: 效率, 开发, 通知, 资讯, 社交, 媒体, 工具, 外观 (`PLUGIN_CATEGORIES`); 新增或升版本的插件与 `--all` 时必填 |
| `tags` | 自由标签最多 5 个, 每个 ≤12 字, 不分大小写不能重复; 只用于搜索与展示, 不做筛选项 |
| `readme` | 就是长介绍 (Markdown 或沙箱 HTML), 不另加字段 |

列表与详情显示的分面 (平台, 需要 Agent, 带服务端, 连接外部服务) 由服务端从 `clients` `agent` `server` `permissions` (`net:`) `requires` / `optional` 推出, 作者不用写。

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
| `budget` | `{ cron?, agentPoll?, requestsPerDay?, viewPoll? }`, 见 `references/budget.md` |
| `server` | `true` 表示带服务端代码 (L2a), 必须与 `L2A_PLUGINS` 一致 |
| `shares` | 可共享的资源类型 (#204): `[{ "type", "label", "roles" }]`, 最多 8 项; `type` 小写字母开头 (≤32), `label` 1 到 12 字的名词, `roles` 是 `read` / `write` 的非空子集; 只给 `"server": true` 且代码实现了 `shares` 的插件; 新类型或多了角色算提权, "始终信任" 不自动放行。何时该用见 `references/runtime.md` |
| `tenancy` | 谁能用, 数据归谁 (#198, #200): 所有插件 (官方与私有) 一律按账号独享, 只能写 `{"audience": "all", "data": "own"}`: 每个账号 (主人与每个子号) 自己启用, 自己配置, 数据归自己; 写别的取值解析清单就报错; 服务端插件还要与 `L2A_TENANCY` 一致, 详见 `docs/api/plugins.md` |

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
| `ui.webview` | 插件自带前端 (`contributes.frontends`, 整页插槽里的沙箱 iframe) | 是 | Web 自 web-1315 起; 安卓没做, 画 `fallback`; 三方源要进 `tools/webview-allow.json` |
| `core.replace` | 替换 single 核心扩展点 | 是 | 清单校验强制 |
| `device.location` | 手机感知 (#223): `ctx.sense(uid, { fences: [{ id, lat, lon, r }], pressure?, view, call })` 告诉安卓端盯哪些地点 (至多 20 个, 半径 100 到 2000 米), 进出时读一次定位与气压, 调本插件界面动作 `call` 上报 (`args` 是 `SenseArgs`: `fence enter ts lat? lon? acc? hpa?`); `null` 撤掉 | 是 | 只给 `"server": true`; 没声明时 `ctx.sense` 抛错; 用户还要在手机通知里单独允许并给定位权限; 安卓用系统地理围栏, 不依赖谷歌服务, 没有活动识别 |

高危 (`isRisky`): 放行后列进白名单项的 `risky`, 客户端在放行与启用前单独确认。确认只在客户端做, 服务端不强制。

## 市场 CI 额外检查 (`tools/check-plugins.ts`, `tools/plugin-index.ts`)

- 目录名等于 `id`; `index.json` 里的版本等于清单版本; `readme` 与 `prompt` 文件存在。
- PR 作者不是维护者时, 改动的插件命名空间必须等于 PR 作者登录名。
- `"server": true` 与 `L2A_PLUGINS` 双向一致。
- `requires` 不成环; 每个插件只带上依赖的提供者也能单独装上; 全部放进白名单做 `checkPlugins` (冲突与预算)。
- 设了 `BASE`: 插件目录改了必须升版本且不倒退; 新增或升版本的插件按严格规则查端声明 (必须写 `clients` 与每个端的 `engines.<端>`) 与 `tenancy`。
- 带 `--all` (官方源与主人私有源的 CI) 时每个插件都按严格规则查, 不管升没升版本。
- 图片 (#203): `iconImage` 与 `gallery` 的文件存在, 格式看文件头, 大小与尺寸在上限内; 索引条目的 `assets` (sha256) 与目录一致 (跑 `pnpm run build:index`); 严格时必须写 `category`。
- 写了 `agent.skill` 的插件必须带 `skill/manifest.json`, 版本一致, `files` 与目录一一对应; skill 改了要升 `agent.skill`。

## 前后端契约 (`pnpm run check:contract`, `tools/check-plugin-contract.ts`, #2272)

- 只查内置与挂上的服务端插件: 进程内加载 `SERVER_PLUGINS` 与核心路由, 用 TS checker 把界面按钮的 `call` 解成字面量。
- 错误: action 的 `call` 没命中本插件路由 (方法与路径参数都核), 无 `call` 的 action 与 `def.actions` 不双向, 清单界面没有代码, mount / widget 指向没声明的界面, 命令 `run.api` 没命中本插件的 POST 路由, `ctx.settings` 读的键清单没声明, 界面发出的 `call` 没有 `act()` 分支认或没列在界面的 `calls` 里, 按 call 分支的 `act` 漏认 `calls` 里的一项, 截文本或列表 (含一页取数) 的常量流进界面且大于 `MAX_VIEW_TEXT` / `MAX_VIEW_LIST`。
- 警告: 代码界面清单没声明, `act()` 认的 `call` 没界面发, 路径参数不在 `required`, 挂载的 host 两端源码找不到; "入参看不出读过" 是启发式, 只列为提示, 不失败。
- 已知问题写进 `tools/plugin-contract-ratchet.json` 的 `waivers` (键是扫描打印的棘轮键, 值是一行中文理由), 只减不增, 修好后条目不再出现也算失败。
- `--self-test` 在内存里改坏 13 处 (夹具 `tools/plugin-contract/cases.ts`), 每处都要报出; 插件 CI `plugins.yml` 每个 PR 都跑。
