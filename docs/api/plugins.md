# 插件接口: 白名单, 账号启用, 插件数据

设计与取舍见 `docs/design/plugin-arch.md`, 清单格式见 `plugins/README.md`。类型真源: `protocol/src/v1/plugin-api.ts`, `plugin-v2.ts`, `plugin-check.ts`, 按端兼容见 `client-caps.ts`, `plugin-clients.ts`, `manifest-check.ts`; 服务端插件 SDK 在 `server/src/plugins/sdk/`。写, 改, 审插件的流程与选层见 skill `.agents/skills/hx-aioa-plugin/`。

## 三层

1. 白名单 (全局): 管理员 (主人, 或角色为 admin 的账号) 放行。每个插件只有一个版本, 放行时把清单和提示词模板存成快照, 之后安装与更新只用快照, 市场出新版不会自动生效。
2. 账号启用: 每个账号从白名单里自己开关, 状态在 Hub 内存 Set 里, 判断不查库, 不多一次 DO 请求。
3. 数据: `pdata` 按 (账号, 插件) 隔离。

## 市场与安装

官方市场是仓库 `plugins/` 目录 (格式见 `plugins/README.md`); 本地测试用 `--var PLUGIN_MARKET:<地址>` 指向别处。管理员可以再加第三方市场源 (见下)。

省请求的缓存 (`server/src/plugins/market.ts`, 只在有人打开市场, 看详情或放行时才拉):

- 索引每源 30 分钟最多拉一次, 落库 (`market_cache`), DO 休眠重启也不重拉; 源连不上时用旧索引, 5 分钟后再试。
- 索引可以内嵌每个插件的 `plugin.json` (`manifest` 字段, 官方源用 `pnpm run build:index` 生成, CI 检查同步), 列表和详情不用再单独拉清单。
- 介绍与提示词按 "源 + 插件 + 版本" 缓存, 版本不变不再拉; 缓存最多 300 行, 超了删最早的。
- 管理员看详情只重拉一次索引 (看到最新版本); 放行时全部重拉 (10 秒内的索引复用); 子号全走缓存。

### 市场源

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/plugin-sources` | 管理员 | `{ sources }`: 官方源在前, 带最近拉取时间, 插件数, 失败原因, 被跳过的条目 |
| POST | `/api/v1/plugin-sources` | 管理员 | `{ "link": "https://github.com/<用户>/<仓库>" }`, 也认 tree 目录链接与 raw 地址; 依次试仓库根目录与 `plugins/` 的 `index.json` (最多两次请求), 返回 201 与源; 最多 10 个 |
| DELETE | `/api/v1/plugin-sources/{id}` | 管理员 | 移除源与它的缓存; 已放行的插件不受影响 |
| POST | `/api/v1/plugin-sources-refresh` | 管理员 | 各源强制重拉索引 (出错的源也立刻重试), 清掉介绍与提示词缓存 |

私有源: GitHub 仓库公开读全是 404 时, 主人添加会再用部署的 GitHub 授权 (GitHub 授权插件里主人的令牌, 带 `Authorization` 读 raw) 试一遍, 读到了记为 `private: true`。只有主人能加 (令牌是主人的); 私有源里还没放行的插件只出现在主人的列表与详情里; 主人放行后与官方插件一样按账号独享 (#200): 子号在列表里看得到, 详情给放行时存下的快照 (不用主人的令牌去拉), 自己启用, 自己配置, 数据归自己; 白名单记 `private: true`; 私有源和私有插件只有主人能放行, 撤销, 移除; 带令牌的请求不跟随跳转。授权过期时用旧索引, 新内容拉不到; 已放行的照用快照, 启用与门控不受影响。主人的私有插件仓库: `HengXin666/aioa-private-plugins`。

私有源是主人自己的仓库, 可以提供官方命名空间 `hengxin666.*` 与这次部署里已有的服务端插件 (`L2A_PLUGINS`), 用来把官方插件搬成私有 (#124)。换源迁移: 白名单里记的是官方源, 官方索引已经没有 (官方源这次拉取没出错), 主人私有源有同 id 时, 主人打开市场列表, 看详情或放行时就地把白名单的 `source` 改成私有源并标 `private: true`; 快照, 版本, 主人的启用, 安装记录, 插件数据都不动, 不撤销不拆除, 新版本照常看详情后带 `digest` 放行。其他账号的启用随之停用, 数据保留。搬迁顺序: 先部署带这段逻辑的服务端, 再在私有仓库上架, 最后从官方 index 删除; 搬过去的服务端插件代码 (路由, 存储) 仍可留在主仓 (如 hxoa, 云 Agent); #207 起私有源也能自带服务端代码, 构建时编入部署, 见 `docs/design/private-plugins.md`。

合并规则: 先出现的源为准, 后面同 id 的跳过并记在源上; 第三方源的 id 必须是 `<作者>.<名字>`, 不能用官方命名空间 `hengxin666.*` 或旧 id 别名, 不能声明 `server: true` (放行时 400), 主人私有源的例外见上; 第三方插件同样要管理员逐个放行。列表条目带 `source` (源 id), 第三方的带 `sourceName`; 详情带 `source` (第三方源名)。

第三方插件的安全约束:

- 内嵌清单只信官方源 (CI 保证与 `plugin.json` 一致); 第三方一律读 `plugin.json`, 且版本必须与索引一致。
- 管理员看详情时拿到 `digest` (清单 + 提示词的 SHA-256), 放行时原样带回 (`PUT /plugin-allow/{id}` 的 `digest`), 不一致返回 409: 放行的就是看过的那份, 源在同一版本下偷换内容也能拦下。
- 白名单记下放行时的源 (`allow.source`); 同 id 换了源 (原来的源被删, 别的源发了同 id) 时放行返回 409, 要先撤销再放行。
- 源被移除或插件下架后, 已放行或已安装的仍在列表里, 详情用放行时存的快照 (`gone: true`), 照样能撤能卸。
- 同版本内容改了, 缓存会一直用旧内容直到被裁掉; 发新内容必须升版本。

安装时提示词模板存进库里, 之后专属指令都用这份。自动更新 (缺省开) 在三个时机检查版本: 打开市场列表, 打开插件详情, 插件 Agent 拉专属指令; 版本不同就换模板和工作台。专属指令随之变版本号, Agent 按版本号自己换新。市场连不上时保持旧版。

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/plugins` | 主人, 子号 | 市场列表 + 放行 / 启用状态 + `admin`, 安装记录只给主人; 开发插件 (`dev: true`) 排在前面, 只有开发者自己看得到; 市场连不上时只返回已安装的, 带 `error` |
| GET | `/api/v1/plugins/{id}` | 主人, 子号 | 清单 (开发插件用它的快照), 介绍原文 (`readmeType`: markdown / html), 安装状态, `task` 任务提示词 (已代入群与地址, 不含密钥; 未安装时按默认群预览; 两端界面不显示, 主人在提示词页看) |
| POST | `/api/v1/plugins/{id}/install` | 主人 | 建群 `plugin-<id>`, 接入 Agent (专属指令带插件提示词), 下发工作台; 只给一次: `prompt` 一句话接入 `帮我按照 <url> 严格操作` (#534, 装法, 密钥, 定时内容都在网页指引里; 任务取清单的 `agent.task`, 细则随插件 skill 装上), `key` 密钥另给一份 (给脚本用, 两端界面不显示) |
| POST | `/api/v1/plugins/{id}/update` | 主人 | 手动更新到市场最新版 (绕过缓存, 版本相同也重拉), 群, Agent, 密钥, 待办不变; 返回 `{ install }` |
| PATCH | `/api/v1/plugins/{id}` | 主人 | `{ "auto": bool }` 自动更新开关, 缺省开 |
| DELETE | `/api/v1/plugins/{id}` | 主人 | 作废 Agent, 移除工作台; 群消息与待办保留 |

安装 (建群, Agent, 工作台) 只有主人能做, 群与 Agent 归主人; 子号与 admin 子号在市场里看, 自己启用 (见下), 管理员还能放行与撤销。

### 导入单个插件 (#118)

不想建源时, 管理员可以导入单个插件, 存进部署里的 "本地导入" 源 (`source: "local"`, 有导入的插件才出现, 排在所有源之后)。

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/plugin-imports` | 管理员 | `{ "link": "<插件目录或 plugin.json 的链接>" }` (认 GitHub tree / blob 与 raw 地址, 提示词与介绍按清单里的文件名从同目录读, 没有介绍就空) 或 `{ "manifest": <plugin.json 文本或对象>, "prompt"?, "readme"? }`; 返回 201 `{ plugin: { id, name, version, at, by, link? }, previous? }`, 同 id 再导入是更新, `previous` 是原来的版本 |
| DELETE | `/api/v1/plugin-imports/{id}` | 管理员 | 移除导入的插件与它的缓存; 已放行的保留快照, 能撤能卸 |

- 约束同第三方源: id 要写成 `<作者>.<名字>`, 不能用官方命名空间与旧 id 别名, 不能带服务端代码; 带 Agent 的要一起给提示词; 文本各不超过 32000 字; 最多 50 个。
- 不占 id: 别的源已有同 id, 被开发插件占用, 或已从别的源放行时返回 409。
- 版本: 每个 id 只留当前版本, 更新要用更大的版本号 (同版本或更小返回 409); 本地源不发网络请求, 索引每次从库里现算。
- 放行与第三方插件一样: 管理员看详情拿 `digest`, 放行时带回; 始终信任只对单个插件开 (整源信任只给私有源)。
- `GET /plugin-sources` 里本地导入源带 `local: true` 与 `imports` (每个插件的 id, 名字, 版本, 导入时间, 链接), 不能整源移除。

## 白名单

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/plugin-allow` | 主人与子号都能看: `{ allow, enabled, choices, budget: { total, limit }, admin }`, `enabled` 与 `choices` 是调用者账号的 |
| PUT | `/api/v1/plugin-allow/{id}` | 管理员: 放行市场当前版本, 已放行的即换版本。体 `{ "version"?: "1.2.0", "defaults"?: ["core.theme.base"] }` |
| DELETE | `/api/v1/plugin-allow/{id}` | 管理员: 撤销。所有账号一起停用, 主人已装的 Agent 与工作台一并拆掉, 数据保留 |

放行前把新清单放进当前白名单整体做静态检查 (`checkPlugins`), 有冲突返回 409 `plugin_conflict` 与 `conflicts` (`kind`: engine, requires, duplicate, single, order, conflicts, budget), 不写入。

- `single`: 单选扩展点或服务有多个提供者, 放行时用 `defaults` 指定默认即可通过; 默认只能有一个, 给新插件时旧的自动去掉。
- `budget`: 白名单全部插件估算每天请求超过 5 万 (免费额度一半)。估算 = cron 每天次数 + Agent 定时拉取 (86400 / 秒) + 界面定时重取 `budget.viewPoll` (3600 / 秒, 按每天可见一小时, #1189) + 自报的 `requestsPerDay`。
- 高危权限 (`ui.webview`, `core.replace`, `net:*`, `data:read:*`) 放行后在 `allow[].risky` 里列出, 客户端在放行与启用前单独确认。
- 清单写 `"server": true` (带服务端代码) 但这次部署里没有 (不在 `L2A_PLUGINS`) 的, 放行返回 409 `plugin_needs_deploy`: 代码要先走 PR 合进仓库并部署。
- `GET` 还给出 `server` (这次部署编进去的服务端插件) 与 `dev` (本账号开没开开发模式)。

## 始终信任 (#202)

主人对已放行插件打开后, 市场出新版时服务端自动放行, 不用每次点 "放行新版"。设计见 [plugin-market-v2.md](../design/plugin-market-v2.md) 第 1 节。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/plugin-trust` | 主人: `{ trust: [{ id, by, at, major? }], log: [...] }`, log 是最近的自动放行审计 |
| PUT | `/api/v1/plugin-trust/{id}` | 主人: 打开或改设置, 体 `{ "major"?: true }` (大版本也自动放行)。立即检查一次, 有结果在 `result` 里 |
| DELETE | `/api/v1/plugin-trust/{id}` | 主人: 关掉 |

- 触发: cron 每 30 分钟 (走市场索引缓存, 没有信任项时不拉市场) 与打开信任时。
- 与手动放行同一套检查 (`applyAllow`), 再加护栏: 只升不降; 大版本看 `major`; 不提权 (`trustEscalations`: 新权限, 新依赖服务, 新监听事件, 新接管扩展点, 新带服务端代码或 Agent, tenancy 变化; `clients` / `engines` 变化不算)。
- 自动放行的白名单项带 `auto: true`。放行, 被拦, 连续 3 次检查失败都记审计 (`log[].result`: allowed / blocked / failed) 并发系统通知, 同一版本只处理一次。
- 撤销放行时信任一并删掉。插件详情 (`GET /plugins/{id}`) 对主人多给 `trustable`, `trust`, `trustLog` (最近 5 条)。

### 整源信任 (#203)

主人的私有源可以整源信任: 该源里**已放行**的插件都按始终信任处理, 护栏与单个插件完全一样 (同一个 `trustSweep` 与 `applyAllow`); 新上架的插件第一次仍要手动放行。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PUT | `/api/v1/plugin-trust-source/{源 id}` | 主人, 只给私有源 (否则 409): 体 `{ "major"?: true }`。立即检查该源的插件一次, 返回 `{ trust, results }` |
| DELETE | `/api/v1/plugin-trust-source/{源 id}` | 主人: 关掉, 由它带上的插件信任一起删, 单独打开过的保留 |

- 存在 `plugin_trust_source` (每源一行)。每次 sweep 先把 "来自该源的已放行插件" 落成带 `via: <源 id>` 的信任项, 之后的审计, 通知, 只处理一次, 连续失败 3 次与单个插件一样。
- 单独打开过的 (没有 `via`) 不被整源覆盖; 带 `via` 的单个 DELETE 返回 409, 要去市场源页关整源。源被移除或不再是私有源时整源信任失效。
- `GET /plugin-sources` 对主人给每个源带 `trust: { by, at, major? }`; 插件详情的 `trust` 带 `via`。

## 市场展示 (#203)

设计见 [plugin-market-v2.md](../design/plugin-market-v2.md) 第 2, 3 节。图片只来自插件目录 (仓库 PR, 私有仓库 push), 不做 App 内上传。

### 清单字段 (`protocol/src/v1/plugin-show.ts`)

| 字段 | 规则 |
|---|---|
| `icon` | lucide 图标名 (小写字母数字和 -), 图片拉不到时的兜底; 再不行用 `puzzle` |
| `iconImage` | 插件目录 `assets/` 下的方形 PNG / WebP, ≤64KB, 边长 64 到 1024 (建议 256) |
| `gallery` | 截图, 最多 6 张: `[{ "src": "assets/x.webp", "caption"?: "≤40 字", "client"?: "android" \| "web" }]`; PNG / WebP / JPEG, 每张 ≤400KB, 宽 ≤1600; 详情页把请求方这个端的排前面 |
| `category` | 受控分类 1 到 2 个: 效率, 开发, 通知, 资讯, 社交, 媒体, 工具, 外观 (`PLUGIN_CATEGORIES`); 新增或升版本的插件与 `--all` 时必填 |
| `tags` | 自由标签最多 5 个, 每个 ≤12 字, 不分大小写不能重复; 只用于搜索与展示, 不做筛选项 |
| `readme` | 就是长介绍 (Markdown 或沙箱 HTML), 不另加字段 |

`check:plugins` 看文件头认格式 (不看后缀), 查大小, 尺寸, 数量; `pnpm run build:index` 把 `icon`, `tags`, `category` 带进索引条目, 并给每张图算 sha256 写进条目的 `assets` (`{ "assets/icon.png": "<sha256>" }`), CI 检查与目录一致。

### 图片代理

`GET /api/v1/plugin-asset/{id}/{version}/{sha256}/{文件名}` (主人, 子号): 只给索引里登记了的图, 版本与 sha256 都要对上 (否则 404); 拉到后核对 sha256, 不对或认不出是图片回 502 且不缓存。私有源用主人令牌读, 子号只能拿到主人已放行的私有插件的图。命中走边缘缓存 (`caches.default`, 键是内部地址, 鉴权后才查), 不写 DO; 响应 `private, max-age=31536000, immutable`, `nosniff`, `sandbox` CSP。版本 + sha256 决定地址, 新版本自然换图。

### 头像包 `avatarPacks` (#2123 P4)

清单顶层 (不放 `provides`, 那里只收服务接口版本), 最多 4 包: `[{ "id": "cats", "name": "猫猫", "for"?: "any" | "agent" | "gateway", "items": ["assets/cat-1.webp", ...] }]`。`id` 小写字母数字和 -, `name` ≤12 字, `items` 1 到 64 张 `assets/` 下的图, 按图标规格查 (方形 PNG / WebP, ≤64KB), 也算进索引 `assets` 的 sha256。

- 插件启用后切点 `avatar.packs` 多出包 `<插件 id>/<包 id>` (`source: "plugin"`), 每张的图 id 是 `pa~<插件 id>~<文件名>` (`pluginAvatarId`); 两端照旧 `GET /api/v1/avatars/{id}` 取图, 服务端认出前缀后只给已启用插件索引里登记了的图, 经上面的图片代理拉取核对。
- 停用插件后包消失, 选了它的对象按协议 `resolveAvatar` 回到该类默认包。
- 样例: `plugins/hengxin666.avatars` (无 Agent 无服务端, 8 张猫猫)。主人在 我的 → 插件市场 启用它, 设置 → 头像 的包列表多出 "猫猫" (标 插件), 换头像弹层里能选; 停用后用它的对象回到默认。

### 列表与详情

- `GET /plugins` 每项多带 `category`, `tags` (以清单为准), `iconUrl` (图标的代理地址, 没有就不给), `facets`。列表不带截图。
- `GET /plugins/{id}` 多带 `iconUrl`, `gallery: [{ url, caption?, client? }]` (只在市场里正好是这个版本时给), `facets`。
- 分面 `facets` 由服务端从清单推出 (`pluginFacets`): `platforms` (来自 `clients`, 不写按安卓, `*` 显示为全部端), `agent`, `server`, `external` (`net:` 主机与依赖服务的显示名, 如 GitHub)。不按 tenancy 做分面 (只有一个值)。
- 搜索与筛选在客户端本地做 (`pluginMatches`: 名字, 简介, 标签, 分类, 作者, 每个词都要命中); 筛选: 分类单选, 平台多选 (默认本端, 遍历 `CLIENT_KINDS` 与 `CLIENT_LABELS`), 特性 (需要 Agent, 带服务端, 连接外部服务), 状态 (已启用, 有新版与待放行只给管理员)。
- 兜底顺序: `iconUrl` 拉不到 → 清单 `icon` (lucide) → `puzzle`。

## 账号启用

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PUT | `/api/v1/plugins/{id}/enabled` | 本账号启用 (必须已放行; 别人的开发插件当没放行)。所有插件 (含服务端插件与私有源插件) 都按账号独享, 子号自己启用; 清单 `requires` 里有服务在本账号上没有已启用且版本满足的提供者时返回 409 `plugin_needs_deps` (消息列出 `service:x@范围`) |
| DELETE | `/api/v1/plugins/{id}/enabled` | 本账号停用; 本账号有已启用的插件依赖它提供的服务时返回 409 `plugin_needs_deps` 并列出依赖方, 带 `?force=1` 强制停用; `?purge=1` 同时清掉本账号在该插件下的全部数据 (pdata, 设置, 服务端插件里这个账号的数据), 返回 `purged` 行数。主人停用时一并拆掉 Agent 与工作台 |
| PUT | `/api/v1/plugin-choice/{point}` | 本账号在单选扩展点或服务 (`service:x`) 上改选 `{ "plugin": "a.b" }`, `null` 回到管理员默认 |

主人的 `POST /api/v1/plugins/{id}/install` 等于 "启用 + 建群 + 发 Agent 密钥 + 下发工作台", 卸载等于反过来; 都只用白名单快照。子号只启用 (用扩展点与自己的数据), 群和 Agent 仍归主人。

升级前装好的插件在白名单为空时自动放进白名单并为主人启用, 只做一次。

### 新账号/成员默认启用

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PUT | `/api/v1/plugin-allow/{id}/default-on` | 主人: 打开, 白名单项带 `defaultOn: true`, 立即给还没表过态的成员账号启用, 返回 `{ defaultOn, applied }` |
| DELETE | `/api/v1/plugin-allow/{id}/default-on` | 主人: 关掉, 已经启用的不动 |

- 账号自己调过 `PUT` / `DELETE .../enabled` 就算表过态 (表 `plugin_pick`), 之后默认启用永远不替它开; 主人账号不在范围内。
- 新账号注册 (邀请链接, 群邀请) 成功后补一次。依赖没满足的跳过。开发插件不能设。
- 标记随换版本保留; 撤销放行时标记与表态记录一起清掉。

没有 Agent 的插件 (api 2 的清单可以不写 `agent`) 不能安装 (`install` 返回 400), 只启用。安装新建的 Agent 名取 `agent.name`, 与群里已有 Agent 重名时加序号, 超过 32 字截短 (#598)。

依赖检查 (#176): 不连带开关, 缺依赖或断依赖都报给用户自己处理。都按这个账号自己的启用算 (#200 起没有部署级提供者)。白名单层面的 `requires` 检查仍在放行时做 (`checkPlugins`)。

每次启用, 停用, 放行, 换版本, 撤销, 改设置: 推 `plugin_update` (改设置推 `updated`), 调服务端插件的 `changed`; 启用与停用 (含撤销) 再发内核事件 `core.plugin.enabled` / `core.plugin.disabled`; 设置按账号独享, 每个账号改自己的; 主人的变化同步 `widgets` 落成的插件空间 (见下文扩展点一节)。

## 插件设置 (settings 扩展点)

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/plugin-settings/{id}` | 本账号的设置项 `{ plugin, items: [{ id, title, type, default?, value }] }`, `value` 已合并清单默认值 |
| PUT | `/api/v1/plugin-settings/{id}` | `{ "values": { "<设置 id>": 值 } }`, 值为 `null` 回到默认; 返回同 GET |
| GET | `/api/v1/plugin-view/{id}/{view}` | 插件界面 (#209): 这个账号启用了插件且清单 `views` 声明了这个界面时, 回插件服务端拼的 `PluginView` (`protocol/src/v1/plugin-view.ts`, 下发前校验); 否则 404 |
| POST | `/api/v1/plugin-view/{id}/{view}` | 界面上的动作: 体 `{ call, args?, form? }` (值只能是字符串, 数字, 布尔; args 覆盖同名 form), 回 `{ view?, patch?, toast?, copy?, go? }`, 插件既没回界面也没回 patch 时宿主重画; `patch` (按节点 key 局部替换, #2283) 只给带 `?patch=1` 的客户端, 不带的旧端宿主换成整份界面; 插件报错原样返回 |
| POST | `/api/v1/plugin-view/{id}/{view}/fetched` | 界面要客户端用自己的网络取数时 (GET 带 `?net=1`), 客户端把回包 `{ key, ok, status, body }` 交回, 插件入库后回 `{ view?, toast? }` (#1097); 缺字段 400 |
| GET | `/api/v1/plugin-view-diag/{id}` | 主账号在这个插件上最近的界面诊断 `{ plugin, items }` (#214), 别人 404 |
| GET | `/api/v1/plugin-actions` | 本账号启用的插件里这把身份能用的动作 `{ actions }`; 外部接入 key 只列清单标了 `ext` 的 |
| POST | `/api/v1/plugin-actions/{id}/{action}` | 执行一条动作, 体为入参 JSON 对象 (空正文当 `{}`): 过切点 `plugin.action.run`, 写了 `call` 的代调插件自己登记的路由, 权限照那条路由的 `need`, 没写的由服务端插件代码 `actions` 实现并自己判权限 (网盘, 邮件, 主机照界面: 写只给主人本人, 主人账号下带 `events:read` 的 key 只读, #1912); 没有这个动作或插件没启用 404, 只读密钥执行写动作 403。外接令牌版见 [ctx.md](ctx.md) |
| GET | `/api/v1/sense` | 手机感知 (#223): 本账号启用且清单权限含 `device.location` 的插件的要求 `{ items: [{ plugin, name, spec }] }`, 手机据此注册围栏 |
| POST | `/api/v1/plugin-command/{id}/{command}` | 执行命令的 `run.api`: 服务端代理, 只放行该插件自己的 POST 接口 (服务端插件的路由或它自己的 pdata), 其它 403; 没有这条命令或插件没启用 404 |

- 插件已放行且本账号能用 (别人的开发插件不算) 就能看能改, 不要求已启用; 没放行 404。
- 只收清单 `contributes.settings` 声明过的键, 类型要对 (`type` 缺省 `string`), 单值 JSON 不超过 4000 字, 否则 400。
- 存储: `plugin_setting` 表, 每个值一行, 第一次用到才建, 只在改设置时写; 停用带 `?purge=1` 时一起清。
- 服务端插件用 `ctx.settings(uid)` 读; L3 Agent 调本接口读。改设置不推 `plugin_update`, 读的一方按需重拉。

## 服务端插件 (L2a)

代码随部署发布: 清单写 `"server": true`, id 登记在 `protocol/src/v1/plugin-l2a.ts` 的 `L2A_PLUGINS`, 市场 CI 校验两边一致。白名单只能放行这次部署里有的; 新的服务端插件走 "PR 合进仓库 → 部署 → 管理员放行", 白名单变化本身不触发部署, 账号开关也不部署。`net:*` 权限只给服务端插件。

### 写法: `defineServerPlugin` (#176)

每个服务端插件在自己的目录写一个 `plugin.ts`, 用 `defineServerPlugin` (`server/src/plugins/sdk/types.ts`) 声明, 再在 `server/src/plugins/registry.ts` 的 `SERVER_PLUGINS` 加一行; 宿主 `PluginHost` (`server/src/plugins/sdk/host.ts`) 统一装配路由, 定时, webhook, 服务, 事件, pipeline 与推送通道。`api.ts`, `cron.ts`, `hooks.ts`, `hub.ts`, `pipeline.ts`, `core.ts` 不点名任何具体插件, 新增插件不用改它们; 登记表 `satisfies Record<L2aPlugin, ...>`, 与 `L2A_PLUGINS` 漏一处 tsc 就报错。完整写法与审查清单见 `.agents/skills/hx-aioa-plugin/`。

| 字段 | 说明 |
| --- | --- |
| `id` | 与清单 id 一致; #200 起所有服务端插件都按账号独享, 没有部署级 `scope` |
| `manifest` | 随部署打包的清单; 出网权限取它与白名单快照的并集 |
| `create(ctx)` | 服务实例, 第一次用到才建 (没启用的插件唤醒时零开销) |
| `routes(ctx)` | 路由, 每条可写 `gate`: 不写 (或 `account`) 看调用者所属账号的启用 (key 归建它的账号), `none` 插件自己判 (只用于兼容旧接口); 没启用时宿主直接 404, 不进处理函数 |
| `cron.halfHourly` / `cron.daily` | 挂在每 30 分钟与每天一次的 RPC 上, 有账号启用时才跑, 插件自己只处理启用了的账号 (`core.l2a.users(id)`); 一个插件出错不影响别的 |
| `hooks[adapter]` | webhook 入库前调用; `owns: true` 时没有任何账号启用就整个 adapter 404 且不入库; 插件自己按账号分发 |
| `provides` / `listens` / `pipes` / `transports` | 清单 `provides` 的服务实现 (`(svc, uid) => 实现`, 只碰用服务的账号的数据), `listens` 的事件处理, pipeline 贡献的处理函数, `core.push.transport` 的实现; 只有清单声明了的才生效 |
| `aspects` | 外接令牌与云 Agent 会话切点上的切面 (#612): `agent.grant.issue` / `agent.grant.revoke` / `agent.grant.login` / `agent.grant.open` / `agent.setup.page`, `agent.session.dispatch` / `agent.session.reset` / `agent.session.send`, 形状 `(svc, { point, input }, next, ctx)`, 同 `docs/design/aop.md` 第 3.2 节的 around; 有账号启用才进链, 按插件 id 排, 账号归属由切面按数据判; 切点运行时 (#578 P1) 落地后并进 `aop.run` (`server/src/ctx/grant-points.ts`) |
| `changed` | 自己的白名单或启用变化后调用 (生命周期钩子, 不经事件总线) |
| `purge` | 某个账号停用带 `?purge=1` 时清这个账号的数据 (`(svc, uid, ctx)`) |

`PluginContext`: `id`, `env`, `sql`, `storage`, `core()`, `fetch` (按清单 `net:` 约束出网, 没声明的主机拒绝), `table(name)` (表名加前缀 `p_<id>_`), `settings(uid)` (本账号的设置, 已合并默认值, 每次查一次库)。门控只查内核内存, 主人 id 已缓存, 0 次查库。

### 现有服务端插件

| 插件 | 门控 | 数据 |
| --- | --- | --- |
| `hengxin666.github` (GitHub 接入) | 调用者账号没启用时: 它的 `/api/v1/github/*` 404 (它建的 key 也是); 没有任何账号启用时 `POST /api/v1/hooks/github/...` 404 不入库; cron 只同步启用了且有令牌的账号 | 每个账号一套 `gh_*` 表与 KV 键 (主人沿用原名, 其余加账号后缀 `_<uid>`), 不进 pdata; 停用带 `?purge=1` 清这个账号的 |
| `hengxin666.hxoa` (hxoa 接入, 清单在主人私有源, #124) | 调用者账号没启用时: `/api/v1/hxoa/*` 404; 只有账号本人能用, key 不行 | `p_hengxin666_hxoa_conn` 表按 `u` 列分账号 (#200 前的行归主人); 停用带 `?purge=1` 清这个账号的 |
| `hengxin666.cloud-agent` (云 Agent 网关, 清单在主人私有源) | 调用者账号没启用时: `/api/v1/cloud-agent/*` 404; 只有账号本人能用; 回调按接入 id 找到所属账号; 不挂长连接, 见 `docs/api/cloud-agent.md` | `p_hengxin666_cloud_agent_gateway` 表按 `u` 列分账号 (#200 前的行归主人), 发送与回调记录跟着接入走; 子号的回复通知发到只有它自己在的 "云 Agent" 群; 停用带 `?purge=1` 清这个账号的 |
| `hengxin666.todo` (待办) | 按调用者自己的账号 (个人归属), 见下文 | pdata |
| `hengxin666.gh` (GitHub 授权, 旧 id `gh`) | 调用者账号没启用时: `/api/v1/gh/*` 404; 配置接口只给账号本人; issue 代办给账号本人与它的定时巡群的云 Agent (用这个账号的令牌与 Agent 开关); 提供 `service:gh.issues` (按用服务的账号给它自己的授权); 待办 issue 同步依次用授权了且启用了的账号查它看得到的群 | `gh_u` 表 (`u`, `k`, `v`): 每个账号的加密令牌, 规则, Agent 开关, 操作记录; #200 前的 `gh` 表第一次用到时整表归主人后删掉; 停用带 `?purge=1` 清这个账号的 |
| `hengxin666.kit` (组件库, #219), `hengxin666.metro` (地铁, [metro.md](metro.md)), `hengxin666.bgm` (番剧, [bgm.md](bgm.md)), `hengxin666.mail` (邮件), `hengxin666.codereview` (代码评审) | 同一套宿主门控 (`server/src/plugins/sdk/gate.ts`): 调用者账号没启用时各自路由 404 | 按账号, 见各自文档; 全部内置服务端插件以 `BUILTIN_L2A` (`protocol/src/v1/plugin-l2a.ts`) 为准 |

- 内置插件清单补 `"server": true` 后各升了一个补丁版本 (待办 2.1.1, GitHub 接入 1.0.1, GitHub 授权 2.0.1, hxoa 接入 1.0.1); 已迁移的部署快照还是旧版本, 管理员会看到 "可更新", 重新放行即可, 不放行也照常工作。
- 升级迁移 (`server/src/plugins/builtins.ts`, 只针对插件化之前就有的待办, GitHub 接入, GitHub 授权; 新的服务端插件部署后要管理员放行): 第一次唤醒时若不在白名单, 用打包的清单放进白名单并为主人启用 (`by: "升级迁移"`), 只做一次, 之后撤销或停用都不会被改回。GitHub 授权只在升级前装过旧 base 插件 `gh` 时迁移, 并删掉旧安装记录。
- cron 每 30 分钟一次 RPC (`Hub.halfHourly`, `server/src/cron.ts`) 做完 CF 额度检查, 再由宿主跑各启用插件的 `cron.halfHourly` (待办 issue 同步与 GitHub 授权到期检查归 `hengxin666.gh`, 回填归 `hengxin666.github`); 每天一次的跑 `cron.daily` (GitHub 热力图)。
- 资源入口插件 (#1359, 随部署 `BUNDLED`): `hengxin666.hosts` (主机) 挂 资源 下的 主机, 终端, Docker; `hengxin666.drive` (网盘) 挂 网盘; 两者的服务端代码 (#1912, `"server": true`) 只带给 Agent 的动作 (主机 `list` `metrics`, 网盘 `list` `search` `stats` `mkdir`), 界面与接口仍在内核与 Worker; GitHub 入口归 `hengxin666.github`, CF 额度是宿主自己的。它们在 `contributes.mounts` 写 `host` (宿主原生页, `protocol/src/v1/host-pages.ts` 的 `HOST_PAGES`) 而不是 `view`; 升级迁移时放行, 为主人和现有成员启用并打开成员默认启用一次, 之后停用了资源下就不显示对应项。
- 所有插件按账号独享 (#200): GitHub 数据是每个账号自己的 (自己的令牌, 主人没绑定时用 `GITHUB_TOKEN` 兜底); 每个账号自己启用, 自己配置。

## 开发模式

管理员 (主人或 admin 子号) 在自己账号上试本地插件, 不进市场, 别人看不到也用不了; 只允许 L0 (提示词, 布局, 主题) / L1 / L3 (Agent), 不能带服务端代码 (`server`, `net:*`), 不能占用已放行或登记为服务端插件的 id。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/plugin-dev` | `{ on, plugins }`: 开关与本账号的开发插件 |
| PUT | `/api/v1/plugin-dev` | `{ "on": true \| false }`; 关掉时本账号的开发插件全部撤掉 (主人装的 Agent 与工作台一起拆, pdata 保留) |
| PUT | `/api/v1/plugin-dev/{id}` | `{ "manifest": {...}, "prompt"?: "...", "readme"?: "..." }` 装上或换版本 (要先开开发模式); 对白名单做冲突检测, 自动为本账号启用; 主人装过它的 Agent 时立即换上新提示词并推给 Agent 长连 (秒级生效) |
| DELETE | `/api/v1/plugin-dev/{id}` | 撤掉 |

开发插件在白名单里带 `dev: true`, `by` 是开发者; 不参与别人的冲突检测, 预算与 pipeline 排序 (检查时只带上同一开发者的其它开发插件)。

- id 必须是带命名空间的新 id, 不能是旧别名 (`todo`, `gh`), 不能占用已放行或市场里已有的 id。
- 第一次上传时为开发者启用; 之后重新上传只换版本, 不改启用状态。开发者关掉开发模式后不能再启用。
- 主人在市场列表与详情里看得到别人的开发插件 (`foreign: true`, 只能撤, 不能用), 用 `DELETE /api/v1/plugin-allow/{id}` 撤掉; 其他人打开同 id 的详情看到的是市场内容。
- admin 子号被降为成员, 停用或删除时, 他的开发插件自动撤掉, 开发模式关掉。
- 主人给自己的开发插件装 Agent 时, 群, Agent 与工作台和普通安装一样建在共用库里, 群成员看得到; "只有开发者看得到" 指市场列表, 详情, 启用与数据。

本地上传: `AIOA_SERVER=... AIOA_TOKEN=<管理员 access token> node tools/plugin-dev.mjs <插件目录>` (加 `--off` 撤掉)。

客户端渲染用 `GET /api/v1/plugin-contrib/{point}`: 本账号在该扩展点上实际生效的贡献 `{ point, card, items: [{ plugin, id, ... }] }`, single 已裁决, pipeline 已排序。各扩展点的契约见下文 "事件与扩展点"。

## 握手三档与支持窗口

客户端在 `/api/v1/stream?pv=<协议大版本>` (或 `GET /api/v1/compat?pv=`) 上带自己的协议版本, `welcome.compat` 给出档位 `{ level, server, min, msg? }`。支持窗口是最近 2 个协议大版本 (`min = server - 1`)。

| level | 条件 | 客户端 |
| --- | --- | --- |
| `ok` | 同版本, 比服务端新, 或没带 pv (老客户端) | 照常 |
| `update` | 在窗口内但低于服务端 | 提示建议更新, 照常能用 |
| `floor` | 低于窗口 | 照常连, 新功能 (插件市场等) 灰掉, 提示更新 |
| `blocked` | 在 `PROTOCOL_BLOCKED` 里 (只因安全漏洞) | 流与 `/compat` 返回 426 `client_blocked`; 其它 HTTP 接口不拦 (名单目前为空) |

启动不等更新: 档位只影响提示与新功能, 不阻塞连接。`/compat` 需要登录 (与其它接口同一套凭证)。

## 按端兼容 (#156)

插件清单 (api 2, 只加不改) 声明支持哪些端与最低客户端构建号; 服务端按请求方的端给级别, 不支持的端不给界面贡献, 数据照常同步。

### 清单字段

| 字段 | 说明 |
| --- | --- |
| `clients` | `("android" \| "web" \| "*")[]`; 不写按 `["android"]` (存量插件都是按安卓做的); `["*"]` 只给没有界面贡献 (工作台, 客户端扩展点, `ui.webview`) 的插件, 且不能和具体端混写 |
| `engines.android` / `engines.web` | 客户端构建号范围, 复用 `semver.ts`, 构建号 N 当作 `N.0.0`; 只允许 `>=N`, `<N`, `*`, 空格连接表示 "且", 例 `">=121"`, `">=121 <200"`。最低构建号 = 各 `>=N` 里最大的 |
| `builtWith` | `{ android?: N, web?: N }`, 开发与验证时用的构建号, 只展示与排查 |
| 组件级 `clients` | `contributes` 的单项, `space` 的面板与组件可以写 `clients: ["android"]` 之类再收窄; 不写跟插件 |

构建号: 安卓 = versionCode = `android.yml` 的 `GITHUB_RUN_NUMBER` = Release 标签 `android-N` 的 N; Web = `deploy.yml` 的 `GITHUB_RUN_NUMBER` (`version.json` 与 `__WEB_BUILD__` 的 `web`)。

### 级别 `clientLevel(manifest, client, build)`

| level | 条件 | 客户端 |
| --- | --- | --- |
| `ok` | 声明了这个端 (或 `*`), 构建号在范围里或不知道构建号 | 照常 |
| `update` | 构建号低于 `engines.<端>` 的下界, `need` 是要更新到的构建号 | 显示 "需要更新到 N", 灰掉该插件的界面贡献 |
| `unsupported` | 没声明这个端, 或构建号超出范围上界 | 显示 "仅安卓 / 仅 Web", 不给启用到该端的界面入口 |

### 能力表 `protocol/src/v1/client-caps.ts`

每个端从哪个构建号起支持: 插件工作台, 每种组件类型, 客户端渲染的扩展点 (`commands`, `widgets`, `settings`, `core.theme.base`, `core.chat.renderer`), 客户端权限 (`ui.webview`; Web 上是沙箱 iframe), 以及客户端手写了界面的插件 (`native`, 如安卓的 GitHub 接入页)。`collections`, `push.route`, `message.beforeSend`, `core.push.transport` 与其它权限在服务端执行, 与端无关。现状: 安卓工作台全部组件自 17 起 (`todo` 组件已退役, 存量由待办插件的精简列表界面经 `legacy` 接管, #1311), 主题插件自 125, GitHub 接入手写页自 121, `ui.webview` 插槽未做; Web (React 版) 插件工作台自 163, `commands` `settings` `core.theme.base` `core.chat.renderer` 自 185 (#176), 安卓的 `commands` `settings` `core.chat.renderer` 自 167 (#176); 带 `panel` 的 `widgets` 落成插件空间, 按工作台与组件类型算, 不带 panel 的手写卡片按扩展点算。以 `client-caps.ts` 为准。客户端新增或接上一种能力时同一 PR 改能力表 (安卓附画廊截图, Web 附截图测试), `known` 跟着最新发布的构建号。

### 握手与接口

- `/api/v1/stream` 与 `GET /api/v1/compat` 除 `pv` 外带 `client=android|web&cb=<构建号>` (常量 `QUERY_CLIENT`, `QUERY_CLIENT_BUILD`)。服务端记在连接上 (`client`, `cb`), `welcome.compat` 与 `/compat` 回带认下的 `client: { kind, build? }`; 端不认识就当没带, 构建号不对只丢构建号。
- `GET /api/v1/plugins` 与 `GET /api/v1/plugin-contrib/{point}` 读同样的查询参数; 没带按安卓, 构建号未知 (老安卓客户端照旧)。
- 市场列表每项带 `clients`, `engines` (来自 `index.json`, 格式不对的丢掉) 与 `client: { level, need? }`。
- `plugin-contrib`: 客户端渲染的扩展点只给 `level` 不是 `unsupported` 且单项 `clients` 含这个端的贡献, 每项带 `client`; 服务端执行的扩展点不过滤。
- 工作台: 插件工作台 (`origin: plugin:<id>`) 在不支持的端上不下发 (`welcome` 后的 `space_update`, 之后的变化推送, `GET /api/v1/spaces`), 写了组件级 `clients` 的面板与组件按端裁掉; 数据 (`pdata`, 事件) 照常。

### 校验入口 `checkManifest(raw, { strict, all, released })`

市场 CI 与服务端拉市场源 (官方, 第三方, 主人私有源) 共用。依次: 清单格式 (`parseManifest`), `*` 不能有界面贡献, 每个声明的端在最低构建号上能力表都支持 (否则列出缺项)。`strict` (新增或升版本的插件) 时必须写 `clients` 与每个端的 `engines.<端>`, 否则只警告。`released` 查构建号是否发布过: 市场 CI 安卓用 `git ls-remote --tags origin 'android-*'`, Web 用 `gh run list --workflow deploy.yml --branch main --status success`; 查不到 (离线) 时退回能力表的 `known`: 超过它报错 (不能写未来版本), 否则警告。服务端拉源时不传 `released` (部署的能力表可能比客户端旧), 其余同一套, 不合格的清单 400, 不进市场。 `all` (官方源与主人私有源的 CI, `pnpm run check:plugins` 带 `--all`) 时每个插件都按严格规则查, 不管升没升版本。

## 使用范围与数据归属 (#198, #200)

所有插件 (官方与主人私有源) 一律按账号独享: 每个账号 (主人与每个子号) 自己启用, 自己配置, 数据只归自己。没有仅主人可用的插件, 也没有子号只读的共用数据。插件清单 (api 2) 用 `tenancy` 写明这一点, 只能写:

```json
"tenancy": { "audience": "all", "data": "own" }
```

类型与校验在 `protocol/src/v1/plugin-tenancy.ts`; 写别的取值 (#198 的 `owner`, `shared`, `members`) 解析清单时就报错。

校验与执行:

- 市场 CI: 新增或升版本的插件必须写, 官方源与主人私有源 (`--all`) 每个插件都必须写。
- 服务端插件: `protocol` 的 `L2A_TENANCY` 全部是 all / own, 清单必须与它一致 (CI 与放行都核对, 不一致放行返回 409)。
- 运行时: 宿主按调用者所属账号门控 (主人与子号是自己, key 归建它的账号), 数据按账号分开存; 账号自己的配置接口只给账号本人 (主人或子号), 不给 key。
- 详情页 (Web, 安卓) 显示 "适用范围: 每个账号独享 · 自己启用, 自己配置, 数据归自己"; `index.json` 条目也带 `tenancy`。

服务端插件怎么按账号存数据: 新表带账号列 (`u`), 查询都带上它; 已有单份数据的插件升级时把旧行归到主人名下 (见上文 "现有服务端插件"); 请求方的账号用 `server/src/plugins/who.ts` 的 `dataAcctOf` (读写数据) 或 `personOf` (只给账号本人的配置接口) 取; 定时任务只处理 `core.l2a.users(id)` 里启用了的账号, 没配置的账号不读不写。

## 共享 (#204)

数据仍按账号独享, 共享是按资源的显式授权: 所有者在内核共享面板里把自己的一个资源 (如待办的一个分区) 邀请给本部署的另一个账号, 对方接受后才能读或写所有者那份。插件只声明, 查询, 打开面板; 邀请, 通知, 存储, 限流, 审计都归内核。用户侧说明见 [features/sharing.md](../features/sharing.md), 类型与常量在 `protocol/src/v1/plugin-share.ts`。

### 清单 `shares`

```json
"shares": [{ "type": "area", "label": "分区", "roles": ["read", "write"] }]
```

- 只给带服务端代码的插件 (`"server": true`), 代码里还要实现 `shares` (见下文 SDK), 否则内核当作不可共享。
- 最多 8 项; `type` 插件内唯一, 小写字母开头的字母数字 `_` `-` (最长 32); `label` 是 1 到 12 字的名词, 邀请文案与面板都用它; `roles` 是 `read` / `write` 的非空子集, 不重复; 只能写这三个键。
- 新版相对旧版多了资源类型, 或已有类型多了角色, 算提权 (`shareEscalations`): "始终信任" 不会自动放行它, 要主人手动放行。
- 改了 `shares` 照常升插件版本。

### 服务端 SDK

`defineServerPlugin` 多两处, `PluginContext` 多四个方法 (`server/src/plugins/sdk/types.ts`):

| 位置 | 字段 | 说明 |
|---|---|---|
| 定义 | `shares: { list(svc, owner, type), title(svc, owner, type, rid) }` | 给内核共享面板列出所有者的资源 (`{ rid, title }`), 以及取一个资源的标题; 资源没了 `title` 返回 `null`, 内核不再列它, 邀请也会 404 |
| 集合 hooks | `shareOf(body)` | 一行属于哪个资源 (`{ type, rid }` 或 `null`); 给了才允许成员带 `?owner=` 经 pdata 接口读写所有者那份 |
| 集合 hooks | `shareWrite(core, owner, prev, next)` | 成员写所有者那份时的附加规则, 返回错误文字或 `null` |
| ctx | `access(uid, type, rid, owner?)` | uid 对所有者那个资源的访问权: `"owner"` / `"write"` / `"read"` / `null`, 只查内存; 插件自己的路由读写所有者数据前必须先问它 |
| ctx | `shared(uid, type)` | 共享给 uid 且已接受的这类资源 `[{ owner, rid, role }]` |
| ctx | `members(owner, type, rid)` | 某资源的成员 (含待接受) `[{ uid, role, state }]` |
| ctx | `dropResource(owner, type, rid)` | 资源被插件删了, 内核清掉它的全部授权; 唯一的写方法, 只能删 |

没有 `invite` / `notify`: 插件不能发邀请, 不能替用户授权, 也不能发共享相关的通知。

### 内核事件 `core.share.changed`

插件在清单 `listens` 里声明后收到, 只发给相关插件, 所有者与成员两边各一次; 载荷 `{ plugin, type, rid, owner, member, role }`, `role` 为 `null` 表示授权没了 (撤销, 退出, 资源删除, 删号, 停用清除)。只在访问权真变时发 (接受, 改已接受的角色, 撤销或退出已接受的); 发邀请, 拒绝, 过期只让两边界面重拉列表 (`share_sync` 帧)。

### 读写所有者那份: `?owner=`

pdata 接口 (下文) 的读写都可以带 `?owner=<所有者账号 id>`:

- 只给真人账号 (主人与子号自己), key 和 Agent 不行; 集合的插件没给 `shareOf` 的一律 403 "这份数据没有共享给你"。
- 读: 只返回调用者有 read 的行; 增量拉取 (`since>0`) 时不在共享里的行给墓碑 (只露 id, 让成员删掉移出共享的那条), 全量时不给。
- 写 (PUT, DELETE, 批量): 旧行与新内容都要在调用者有 write 的资源里, 只读的返回 403 "只读共享, 不能改", 再过插件的 `shareWrite`。
- 写进去的是所有者那份, `pdata_sync` 照常推给所有者的连接。

### 命令 `run: { "share": "<type>" }`

`contributes.commands` 的 `run` 多一种: 客户端点了直接打开内核共享面板 (该插件的这个资源类型), 不经插件服务端。`share` 必须是清单 `shares` 里声明过的 type, 解析清单时核对。这是插件触发共享的唯一入口。

### 接口

| 方法 | 路径 | 谁 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/shares` | 真人账号 | `{ out, in }`: 我共享出去的 (含待接受) 与共享给我的; 顺手清掉过期邀请 |
| POST | `/api/v1/shares` | 所有者 | 发邀请 `{ plugin, type, rid, member, role }`; 409 已邀请或已在共享, 429 `share_limited` 超限 |
| GET | `/api/v1/shares/sheet/{plugin}/{type}` | 真人账号 | 共享面板数据: 我拥有的资源 (最多 200), 每个资源的成员, 可邀请的账号 |
| POST | `/api/v1/shares/item/{plugin}/{type}/{owner}/{rid}/{member}/accept` | 被邀请人 | 接受; 返回 `{ share, enabled }`, `enabled` 为假时界面提示先启用插件 |
| POST | `.../decline` | 被邀请人 | 拒绝待接受的邀请 |
| PATCH | `/api/v1/shares/item/{plugin}/{type}/{owner}/{rid}/{member}` | 所有者 | 改角色 `{ role }` |
| DELETE | 同上 | 所有者或成员 | 所有者是撤销 (含撤回邀请), 成员是退出 |
| GET | `/api/v1/shares/log` | 管理员 | 最近 200 条审计 |

限额: 每人每天 20 条邀请, 每个资源 20 个成员 (含待接受), 每人最多 50 条待处理邀请, 被同一人拒绝 2 次后 30 天内不能再邀请, 邀请 7 天过期 (定时任务清理)。邀请通知由内核生成, 进被邀请人自己的通知群 `self:<账号>:share`; 子号只走长连, 厂商推送与 Web Push 只发给主人的设备。

## 插件数据 pdata

集合必须在清单 `contributes.collections` 里声明, 插件要有 `data:own` 权限。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/pdata/{plugin}/{coll}?since=0&limit=200` | 增量: `{ items, rev, more, reset? }`, 按 `rev` 升序, 含墓碑 (`deleted: true`); `reset: true` 表示 since 早于回收或清除, 这一页从头给, 客户端先清空本地副本 |
| GET | `/api/v1/pdata/{plugin}/{coll}/{id}` | 单行 |
| PUT | `/api/v1/pdata/{plugin}/{coll}/{id}` | `{ "ver": 读到的版本 (新建为 0), "body": {...} }`; 版本不对返回 409 与 `current` |
| DELETE | `/api/v1/pdata/{plugin}/{coll}/{id}?ver=3` | 写墓碑 |
| POST | `/api/v1/pdata/{plugin}/{coll}` | 批量写 `{ "items": [{ "id", "ver", "body" }, { "id", "ver", "deleted": true }] }`, 一次最多 50 行, 每行独立生效; 返回 `{ items: [{ id, item? , conflict?, error? }], rev }`, 只推一次 `pdata_sync`。Agent 一轮整理多条只用一次请求 |

- 谁能用: 主人与子号用自己账号下启用了的插件 (读写别人共享给自己的那份带 `?owner=`, 见上文 "共享"); 插件 Agent 的密钥落在主人账号, 能读写本插件的集合, 读别的插件要清单里有 `data:read:<插件>.<集合>`, 不能写别人的。待办集合按群限范围: 插件 Agent 只看得到, 写得了密钥白名单里的群的行 (墓碑照给, 只露 id), 越界单行写返回 403, 批量里那一行报错。
- 校验: 声明了 `fields` 的集合只收声明过的字段且类型要对; 每行 16000 字以内; 每个 (账号, 插件) 最多 2000 行, 墓碑也算; 满了先回收最早的墓碑 (记进 `pdata_gc`), 没有墓碑可回收才拒绝。
- 内容没变不写库也不推送; 新建一行约 4 行写入 (数据行, 主键, rev 索引, 行数), 改一行约 2 行, 删除约 3 行 (多墓碑索引), 计入每天 10 万行写入额度; 每次写只按主键与索引读几行, 与行数无关 (见 `docs/design/plugin-storage.md`)。rev 取 (账号, 插件) 当前最大 rev 加 1, 清除数据时把下限记进 `pdata_seq`。
- 写入后推 `pdata_sync` 给该账号的界面连接 (见 `stream.md`)。

## 待办插件 (#101)

- id `hengxin666.todo` (旧 id `todo` 在 `/plugins/{id}`, `/plugins/{id}/enabled`, `/plugin-allow/{id}` 路径里作别名); 群与工作台沿用 `plugin-todo`。
- 归属: 待办归个人, 谁启用的插件, 效果和数据就归谁 (特化插件除外)。主人和子号各存各的, 互不可见; 想让别人一起看或一起改, 按分区共享 (2.7.0 起, 清单 `shares` 的 `area`, 资源 id 是分区名, 没填分区的归 "开发" 或 "未分区"; 见上文 "共享"), 或把他拉进自己的待办群。
- 数据: 每个账号下集合 `items`, 一行一条, id = `<群>:<待办 id>`, body `{ channel, title, note?, state, prio, src?, created, repo?, issue?, parent?, gh?, doneAt? }`, 更新时间用行的 `updated`。state 为 open / hold / doing / done (dropped 是旧数据)。除了集合声明的类型, 服务端还校验 state / prio / repo / issue / parent 取值与 id 前缀 (`checkTodoBody`)。`doneAt` (进入 done 的时间) 与 `gh` (GitHub 同步状态) 由服务端维护: 不管经旧接口还是 pdata 写, 都按上一版补齐, 客户端写的不算 (`normTodo`)。
- 升级: Hub 唤醒时一次性把旧 `todo` 表搬进 pdata, 并把白名单, 启用, 单选, 安装记录, 群里 Agent 的 `plugin` 字段中的 `todo` 改成新 id; 白名单快照补上 v2 数据声明, 版本号不变, 管理员放行 2.0.0 后整份换掉。没装过插件但用过待办接口 (库里有待办) 的部署, 用打包的清单放行并为主人启用, 只做一次; 迁移拼出的清单没有工作台, 手动重新应用时保留原工作台。Agent 密钥照用, 专属指令的待办说明换成 pdata 接口 (版本变化会提示 Agent 重拉)。
- 旧接口 `/api/v1/chats/{channel}/todos` 转发到 pdata, 保留一个大版本后删除; 启用判断与读写的数据都是调用者自己的账号 (子号要自己启用, 能看这个群就能改自己的待办), Agent 与外部接入的 key 由主人发放, 算主人账号。卸载 (停用) 待办后, 该账号的外部接入与 MCP 一起 404。关联 issue 的同步只跑主人的待办 (GitHub 授权归主人)。写入同时推 `pdata_sync` 与旧客户端认的 `chat_sync` (`topic: todos`); 经 pdata 改主人的待办也会推 `chat_sync`。

旧接口一览:

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/chats/{channel}/todos` | 能读该群者, 本群的定时巡群的云 Agent | 全部待办 |
| POST | `/api/v1/chats/{channel}/todos` | 主人, 群管理员, 本群的定时巡群的云 Agent | `{ "todos": [TodoInput] }` 或单条, 按 id 合并, 内容没变不写库 |
| DELETE | `/api/v1/chats/{channel}/todos/{id}` | 同上 | 删除一条 |
| POST | `/api/v1/chats/{channel}/todos-sync` | 同上 | 立即按 GitHub 同步关联了 issue 的待办 |
| GET / POST | `/api/v1/chats/{channel}/todos-ext` | 主人 | 外部接入密钥: 列出 / 新建 `{ name, access: read\|write, hours }` (默认 24, 0 不过期) |
| DELETE | `/api/v1/chats/{channel}/todos-ext/{id}` | 主人 | 吊销 |
| GET | `/api/v1/ext/todos.md?key=` | 接入密钥 | 待办 Markdown (未完成; `all=1` 全部) |
| POST | `/api/v1/ext/mcp` | 接入密钥 | MCP (Streamable HTTP, JSON 响应): `list_todos`, 可写密钥另有 `add_todo`, `update_todo` |

待办状态: `open` 待进行, `hold` 挂起, `doing` 进行中, `done` 已完成 (`dropped` 为旧数据, 按已完成显示)。可选字段 `repo` (owner/name), `issue`, `parent` (父待办 id); `gh` 是服务端从 GitHub 同步的只读状态, `doneAt` 是完成时间。GitHub 相关接口见 [features/gh.md](../features/gh.md)。

待办变化时广播 `{ "t": "chat_sync", "topic": "todos", "channel" }` (旧客户端重拉该群待办) 与 `pdata_sync` (新客户端按 rev 增量拉)。待办接口自 #101 起转发到插件数据 pdata (`hengxin666.todo` 的 `items`), 只在调用者自己的账号启用了待办插件时可用, 保留一个大版本后删除, 新代码请用 `docs/api/plugins.md` 的 pdata 接口。类型见 `protocol/src/v1/plugin.ts`, `plugin-todo.ts`。

- 回滚: 迁移不可逆 (旧表已删), 回滚旧版服务端会看到空的待办表; 需要回滚时先用 `GET /api/v1/pdata/hengxin666.todo/items` 导出。

## 主题插件 (themes, hxTheme 1)

新主题写 `contributes.themes[]`: 每项 `{ "id": "<插件 id>.<主题 id>", "file": "themes/<主题 id>.json" }`, 主题文件是 14 个 seed (深色必填, 浅色可选), 材质预设, 数值令牌, 派生令牌覆盖, 代码高亮与可选壁纸, 只收 hex, 枚举, 钳制过的数字与插件目录 `assets/` 下的位图, 不要 `core.replace`。纯主题插件写 `"kind": "theme"`, 只能贡献 `themes`。校验 `parseThemeFile`, 对比度 `themeContrast`, 三色扩展 `seedsFrom3` 都在 `protocol/src/v1/plugin-theme.ts`; 字段表与规则见 [docs/design/plugin-theme.md](../design/plugin-theme.md)。纯主题插件可以不写 `prompt`。服务端分发: 建索引把主题文件内嵌进 `index.json` (`themeFiles`), 市场列表与详情带 `themes` 预览 (seed 与预览图代理地址), 启用后 `GET /api/v1/plugin-contrib/themes` 每项补 `runtimeId` `theme` `assets` (预览图与壁纸经 `/plugin-asset` 代理) `ignored`, 见设计第 5 节。两端渲染接上前, 能力表不登记 `themes`, 声明了主题的插件按 "缺能力" 显示; 市场 CI 对这种端还没接上的扩展点只提示不拦 (`checkManifest`), 端登记构建号后 `engines.<端>` 要升到它。官方 8 个主题插件见 `plugins/hengxin666.theme-*` (每个一份深色主题)。

## 旧主题插件 (core.theme.base, 下个版本废弃)

默认主题内置在客户端 (不是插件)。启用了提供 `core.theme.base` 的插件 (需要 `core.replace` 权限) 时, 客户端用它的颜色覆盖默认值:

```jsonc
"contributes": { "core.theme.base": [{ "id": "a.ocean.theme", "title": "海蓝", "light": { "accent": "#1E6FD9" }, "dark": { "accent": "#7DB3FF", "background": "#0B1320" } }] }
```

- 主题契约 1.1 (#499): 令牌名是语义令牌 (`card` `popover` `sidebar` `muted` `textMuted` `info` `chart1`..`chart5` 等, `success` `warning` `danger` 锁定), 契约 1.0 的旧名作为别名照常可用, `surface` `surfaceAlt` `textSecondary` 保留一个版本后废弃 (`check:plugins` 提示); 值是 `#RRGGBB` 或 `#RRGGBBAA`, 没写的沿用默认。完整的表与 tone 规则见 [theme.md](theme.md)。
- 多个主题插件时按 "账号选择 > 管理员默认 > 唯一启用者" 裁决; 用户在设置里选的强调色仍然优先。
- 安卓启动时先用本地缓存的主题, 连上服务端与收到 `plugin_update` 时按 `/plugin-contrib/core.theme.base` 重拉; 停用后回到默认主题。Web (自 web-185) 把令牌映射到 HX-UI 的 CSS 变量 (协议 `paletteTokens` 把旧名展开, 语义名直接用, `client/web/src/core/theme.gen.ts` 的 `THEME_VARS` 给每个语义令牌的变量, 都由 `design/theme.json` 生成), 同样收到 `plugin_update` 重拉。

## 事件与扩展点

扩展点目录与基数在 `EXT_POINTS` (commands, widgets, settings, collections, push.route, message.beforeSend, core.theme.base, core.chat.renderer, core.push.transport, views, mounts, actions, themes)。内核 `PluginKernel` 按账号给出生效的贡献: single 按 "账号选择 > 管理员默认 > 唯一启用者" 裁决, pipeline 按 before / after 拓扑排序。

各扩展点的契约 (#176):

| 扩展点 | 基数 | 谁执行 | 要点 |
| --- | --- | --- | --- |
| `commands` | multiple | 客户端 | 要 `title`; `run` 可选 (不写是客户端手写命令, 通用入口不列), 四选一: `{ "api": "/api/v1/..." }` 经 `/plugin-command` 由服务端代理, 只能落在插件自己的接口上 (不能含 `..`), `{ "open": "https://..." }` 打开链接, `{ "send": "..." }` 往插件群发 1 到 500 字交给插件 Agent, `{ "share": "<type>" }` 打开内核共享面板 (#204); 可选 `icon` (lucide)。Web 在命令面板列出 |
| `widgets` | multiple | 客户端 | 带 `panel` (按工作台规则校验) 的: 有账号启用后服务端落成插件自己的空间 `widgets:<插件 id>` (`tab: "none"`, 面板 id 为贡献 id, 组件 id 加前缀 `w<序号>.`), 都停用或撤销时拆掉; 按账号独享 (#200): `GET /spaces` 与连上时补发的空间只含这个账号启用了的组件空间 (主人也一样), 子号读 `/spaces/{id}/data` 拿不到主人的指标与消息, 显示状态 (`/state`) 仍是主人的一份, 子号只存在本机; 只进插件空间不进总览。不带 `panel` 的是客户端手写卡片 |
| `settings` | layered | 数据 | 要 `title`; 接口见上文 "插件设置" |
| `collections` | multiple (插件内唯一) | 数据 | 见下文 pdata |
| `push.route` | pipeline | 服务端插件 | 只能写 `action` `channels` `reason`; 处理函数收到 `{ ...route, event }` (`event` 只读), 返回 `null` 丢弃推送 |
| `message.beforeSend` | pipeline | 服务端插件 | 只能写 `data` `priority` `subject` `groupKey` `dedupeKey` `actions` `ttl` (不能改 `channel`); 入库前执行, 拿到的是深拷贝, 改成不同类型的字段被丢弃, 返回 `null` 丢弃整条消息 |
| `core.theme.base` | single | 客户端 | 见上文旧主题插件, 清单校验提示改写成 `themes` |
| `themes` | multiple | 客户端 | 见上文主题插件 (hxTheme 1); 不要 `core.replace` |
| `core.chat.renderer` | single | 客户端 | `density` (compact / cozy), `bubble` (flat / filled), `time` (relative / absolute), `avatar` (布尔), 其它值校验不过 |
| `core.push.transport` | single | 服务端插件 | 被选为提供者时接管推送, 抛错或没实现退回内置通道 |
| `views` | multiple | 服务端插件 | 插件界面入口 (#209), 见上文 `/plugin-view`; 面板组件 `plugin_view` 的 `props.view` 只能指向本插件声明过的界面; `legacy` 声明它取代的旧组件类型 (界面已在本插件 `widgets` 面板里时, 旧组件直接拿掉, 不再显示两份); 表单字段类型含多行 `textarea` |

- 服务端执行的扩展点只有 `"server": true` 的插件能贡献; single 点要 `core.replace`; pipeline 贡献必须写 `writes`, 运行时只收 `writes` 里声明的字段改动, 其余丢弃; 一段抛错就跳过它。
- 消息流水线 (两个 pipeline, 推送通道, `core.message`) 按主人的启用与改选执行, 因为消息归主人。

事件总线只在 Hub 内存分发, 至多一次, 不落库; 发送方必须在 `emits` 声明 (事件名以插件 id 开头), 接收方必须在 `listens` 声明, 只送给该账号启用了的插件; 分发时按当前白名单快照判, 换版本去掉声明后就收不到。要可靠就写 pdata。只有服务端插件的代码能监听。

内核事件 (`CORE_EVENTS`, 插件只能 listens, 不能 emit):

| 事件 | 何时 | payload |
| --- | --- | --- |
| `core.message` | 消息入库后 (发给主人账号) | `{ id, seq, kind, source, channel?, subject? }` |
| `core.plugin.enabled` / `core.plugin.disabled` | 某插件在某账号启用 / 停用 (撤销放行也算停用) | `{ plugin }` |
| `core.pdata.changed` | 某插件的 pdata 写入后 (发给数据所属账号) | `{ plugin, coll, rev }` |
| `core.chat.deleted` | 主人删群后 | `{ channel }`, 插件清自己在这个群的数据 (如待办) |
| `core.chat.cleared` | 清空群聊记录后 | `{ channel, before }`, seq 小于 before 的消息已删; 插件按群存的派生数据自己对账 (如邮件索引) |
| `core.share.changed` | 共享访问权变了 (只发给该插件, 所有者与成员各一次) | `{ plugin, type, rid, owner, member, role }`, `role` 为 `null` 是授权没了; 见上文 "共享" |

## 验证

- 单元: `pnpm test` (清单, 共享 `plugin-share.test.ts`, 按端兼容 `plugin-clients.test.ts`, 冲突检测, 内核, pdata, 逐扩展点契约 `plugin-ext-contract.test.ts`, 开发插件, 握手档位; #176 起还有服务端插件宿主的运行时契约 `plugin-sdk.test.ts`, 60 个插件的规模与热路径 0 次查库 `plugin-sdk-scale.test.ts`, 设置与组件空间 `plugin-settings.test.ts`)。
- 端到端: 本机 `wrangler dev --var PLUGIN_MARKET:http://127.0.0.1:8797` 后跑 `tools/e2e-plugins.mjs` (官方市场的待办插件) 与 `tools/e2e-plugin-kernel.mjs` (`tools/fixtures/plugin-market` 里的测试插件)。待办迁移: 同一个 `--persist-to` 目录先用旧版服务端跑 `AIOA_PHASE=seed tools/e2e-todo-migrate.mjs` (`AIOA_MARKET_ROOT` 指旧版的 `plugins/`), 再换新版跑 `AIOA_PHASE=check` (重启后再跑一次验证幂等)。 GitHub 插件: `tools/e2e-github-plugin.mjs` (放行, 启用, 停用 404, 再启用数据还在, purge)。GitHub 授权与待办关联: `tools/e2e-gh-todo.mjs`。开发模式与握手: `tools/e2e-plugin-dev.mjs`。hxoa 管理 (打真实 hxoa 2.4.1+, 需 `HXOA_BASE` / `HXOA_ADMIN` / `HXOA_DIR`, `AIOA_MARKET_ROOT` 指私有插件仓库的本地克隆): `tools/e2e-hxoa-plugin.mjs`。线上版 (插件体系之前) 升级: 同一个 `--persist-to` 目录先用旧版跑 `AIOA_PHASE=seed tools/e2e-upgrade-main.mjs` (`AIOA_MARKET_ROOT` 指旧版的 `plugins/`), 再换新版跑 `AIOA_PHASE=check` (重启后再跑一次)。
- 市场 CI: `BASE=origin/main pnpm run check:plugins` (`.github/workflows/plugins.yml`), 运行摘要里有 "插件 × 端" 矩阵。
