# 扩展点契约

真源: `EXT_POINTS` 在 `protocol/src/v1/plugin-v2.ts`, 内核裁决在 `server/src/plugins/kernel.ts` (`contributions`), 服务端执行在 `server/src/plugins/sdk/host.ts`。宿主只认这十四个点, 插件不能自定义扩展点; 处处可切面 (#578, `docs/design/aop.md`) 的插件自定义切点在 P5 开放, 届时本句随之改。

## 总表

| 扩展点 | 基数 | run (谁执行) | 必填 | 各端支持 (能力表) |
|---|---|---|---|---|
| `commands` | multiple | client | `title`; `run` 可选 (不写是客户端手写命令) | 安卓 167, Web 185 (能力表 `native` 现为空, GitHub 接入的手写页已退役, #1361) |
| `widgets` | multiple | client | 带 `panel` 时 panel 要过工作台校验 | 带 panel: 按工作台与组件类型算; 不带 panel: 按扩展点算, 现在只有 `native` |
| `settings` | layered | data | `title`; `type` 缺省 string | 安卓 167, Web 185 |
| `collections` | multiple (插件内唯一) | data | 短名 id | 服务端执行, 与端无关 |
| `push.route` | pipeline | server | `writes` | 与端无关 |
| `message.beforeSend` | pipeline | server | `writes` | 与端无关 |
| `core.theme.base` | single | client | `core.replace` (下个版本废弃, 改写 `themes`) | 安卓 125, Web 185 |
| `themes` | multiple | client | `id` 写 `<插件 id>.<主题 id>`, `file` 写 `themes/<主题 id>.json`; 不要 `core.replace` | 两端还没接, 能力表未登记 (市场 CI 只提示缺能力, 不拦) |
| `core.chat.renderer` | single | client | `core.replace` | 安卓 167, Web 185 |
| `core.push.transport` | single | server | `core.replace`, `"server": true` | 与端无关 |
| `views` | multiple | server | `"server": true`; 代码 `views[<贡献 id>]` | 按组件 `plugin_view` 算 (能力表 `items`) |
| `mounts` | multiple | server | 挂 `view` 的要 `"server": true`, 只挂 `host` 的不要; `slot` 登记过, `view` 是本插件的界面或 `host` 是 `HOST_PAGES` 里这个插槽的原生页 | 按插槽算 (能力表 `slots`) |
| `frontends` | multiple | client | `slot` 是 `space.page` / `app.page`, `entry` 是 `web/` 下的 `.html`, `fallback` 是本插件 `views` 里的界面; 要权限 `ui.webview` (#2624) | Web 1315 (能力表 `points.frontends` 与 `perms["ui.webview"]`); 安卓没做, 画 `fallback` |
| `actions` | multiple | server | `title`; `input` 可选 (一层 object 的 JSON Schema 子集); 写 `call` 映射到本插件路由, 不写由服务端插件代码 `actions` 实现 (#1170, `protocol/src/v1/plugin-actions.ts`) | 与端无关 (Agent 经 `hxaioa plugin` 与 MCP 用) |

能力表随客户端发布变化, 以 `protocol/src/v1/client-caps.ts` 为准; 维护规则见 `references/clients.md`。

## 基数规则

- multiple: 都生效; 贡献 id 跨插件撞名是 `duplicate` 冲突。
- layered: 设置项, 清单给默认值, 账号写的值覆盖。
- pipeline: 按 `before` / `after` 拓扑排序后依次执行; 成环, 或两个贡献写同一字段却没声明先后, 都是 `order` 冲突, 放行时拒绝。`reads` 只校验格式, 运行时不用。
- single: 同时只有一个生效, 按 "账号改选 (`PUT /api/v1/plugin-choice/{point}`) > 管理员默认 (`defaults`) > 唯一启用者" 裁决; 白名单里多个提供者又没指定默认是 `single` 冲突 (市场 CI 只提示, 放行时要指定 `defaults`)。

客户端读本账号生效的贡献: `GET /api/v1/plugin-contrib/{point}?client=android|web&cb=<构建号>`, 返回 `{ point, card, items: [{ plugin, id, ..., client }] }`。客户端渲染的扩展点只给该端能渲染的项, 服务端执行的不过滤。收到 `plugin_update` 重拉。

## commands

- `run` 四选一, 只能写一个键; 不写 `run` 的是客户端手写的命令 (如 GitHub 同步), 通用入口不列。
  - `{ "api": "/api/v1/..." }`: 客户端不直接调, 而是 `POST /api/v1/plugin-command/{插件}/{命令}` 请服务端代理; 服务端只放行这个插件自己的接口 (服务端插件 `routes` 里的 POST 路由, 或 `/api/v1/pdata/<插件>/` 下), 其它一律 403。路径正则 `^/api/v1/[\w./:-]{1,200}$`, 不能含 `..`。
  - `{ "open": "https://..." }`: 打开 https 链接。
  - `{ "share": "<type>" }`: 客户端直接打开内核共享面板 (#204), 不经插件服务端; 必须是清单 `shares` 里声明过的 type, 解析清单时核对。这是插件触发共享的唯一入口。
  - `{ "send": "一句话" }`: 往插件群 `plugin-<id>` 发 1 到 500 字, 交给插件 Agent; 插件得装了群才有意义。
- `icon` 是 lucide 名。Web 在命令面板列出命令, 安卓在插件详情与搜索里列出, 执行后给一句结果。
- `"shortcut": true` (#223, 要写 `run`): 安卓也放进长按 App 图标的快捷方式 (最多 4 个), 点了打开 App 直接执行这条命令; 旧客户端忽略。

## widgets

- 带 `panel` (一块工作台面板, 格式见 `docs/api/spaces.md`): 有账号启用后服务端把它落成插件自己的空间, id `widgets:<插件 id>`, 标题取 `group.title` 或插件名, `tab: "none"`; 面板 id 改成贡献 id, 组件 id 加前缀 `w<序号>.`; 都停用或撤销时拆掉 (`server/src/plugins/widgets.ts`)。
- 按账号独享 (#200): 布局是清单里的一份, 只列给启用了的账号 (主人也一样), 子号读不到主人的指标与消息; 空间只进插件空间, 不进总览。
- `widgets:` 前缀是保留的: 不占用户 12 个工作台的名额, 主人与 Agent 都不能经 `POST /spaces` 写这个前缀。
- 不带 `panel` 的是客户端手写卡片, 只有在能力表 `native` 里登记了该插件的端才算支持。

## settings

- 接口 `GET` / `PUT /api/v1/plugin-settings/{id}`, 体 `{ "values": { "<设置 id>": 值 } }`, 值为 `null` 回到默认; 返回 `{ plugin, items: [{ id, title, type, default?, value }] }`。
- 只收声明过的键, 类型要对, 单值 JSON 不超过 4000 字。插件已放行且本账号能用就能改, 不要求已启用。
- 每个值一行存在 `plugin_setting` 表 (第一次用到才建); 停用带 `?purge=1` 时一起清。
- 服务端插件用 `ctx.settings(uid)` 读合并后的值, 每次调用查一次库, 不要放进热路径。

## collections

- id 是短名 `^[a-z][a-z0-9_-]{0,31}$`, 只在插件内唯一。`fields` 的类型只能是 string / number / boolean / object / array; `index` 最多 4 个字段, 只校验格式, 不建索引。
- 要权限 `data:own`。数据经 `/api/v1/pdata/{plugin}/{coll}` 读写: 乐观锁 `ver`, 墓碑, 按 `rev` 增量, 批量一次最多 50 行, 每行 16000 字以内, 每个 (账号, 插件) 最多 2000 行。接口细节见 `docs/api/plugins.md` 的 pdata 一节。

## push.route

- 可写字段 `action` `channels` `reason`。处理函数收到 `{ ...route, event }`, `event` 是整条消息, 只读。
- 返回 `null` 丢弃推送 (`action: "drop"`, `reason: "插件丢弃"`); 返回 `undefined` 不改; 抛错跳过这一段。
- 按主人的启用与改选执行 (消息归主人)。

## message.beforeSend

- 可写字段 `data` `priority` `subject` `groupKey` `dedupeKey` `actions` `ttl`; 不能改 `channel` (会绕过 key 的频道白名单)。处理函数拿到的是深拷贝, 只有返回值里 `writes` 声明过且类型不变的字段才生效 (原来没有的字段可以补, 但不能补成 null)。
- 在消息补全与发送者登记之后, 入库之前执行; 返回 `null` 丢弃整条消息 (不入库, 不推送)。
- 每条消息都要过, 处理函数必须是纯内存计算。

## core.theme.base

- `light` / `dark` 是颜色令牌到 `#RRGGBB` 或 `#RRGGBBAA` 的映射, 没写的沿用默认主题。令牌按主题契约 1.1 写语义令牌名 (`THEME_TOKENS`: background, card, popover, sidebar, muted, border, text, textMuted, accent, onAccent, info, chart1..chart5); `success` `warning` `danger` 锁定不能写; 1.0 的 `surface` `surfaceAlt` `textSecondary` 还认, 但会提示废弃, 改写 `card` / `popover`, `muted`, `textMuted`。表见 `docs/api/theme.md`。
- 默认主题内置在客户端, 不是插件。用户自己选的强调色仍然优先。

## themes

- 主题文件 hxTheme 1: 14 个 seed (深色必填, 浅色可选), `material`, `tokens`, `overrides`, `syntax`, 可选壁纸; 只收 hex, 枚举, 钳制过的数字, `assets/` 下的位图; 校验 `parseThemeFile` (`protocol/src/v1/plugin-theme.ts`), 市场 CI 还查对比度与图片。字段表见 `docs/design/plugin-theme.md`。
- 纯主题插件写 `"kind": "theme"`, 只能贡献 `themes`, 不带服务端代码与 Agent, 可以不写 `prompt`; 每个插件至多 16 个主题。
- 分发: 改了主题文件跑 `pnpm run build:index` (主题原文内嵌进 `index.json` 的 `themeFiles`, 预览图与壁纸进 `assets`), 市场 CI 核一致; 端上从 `/api/v1/plugin-contrib/themes` 拿解析好的主题与图片代理地址, 不自己拉主题文件。

## core.chat.renderer

- `density`: compact / cozy; `bubble`: flat / filled; `time`: relative / absolute; `avatar`: 布尔。没写的沿用默认。

## core.push.transport

- 代码里 `transports[<贡献 id>]` 实现 `(svc, job) => Promise<boolean>`, `job` 是 `{ title, body, count, urgent, seq }`。
- 被裁决为提供者时接管推送; 抛错或没实现时退回内置通道。有提供者时流水线认为有兜底通道可用。

## views (#209)

- 插件界面入口: 服务端插件代码给出一棵声明式组件树 (`protocol/src/v1/plugin-view.ts`), 两端通用渲染, 客户端不加载插件代码, 公开仓库也不需要插件专属界面。
- 清单 `contributes.views: [{ "id": "<插件 id>.board", "title": "...", "legacy"?: "<旧组件类型>" }]`; 代码 `views: { [id]: { render(svc, uid, ctx), act?(svc, uid, call, args, ctx), calls? } }` (有 act 必写 calls, 没列的动作宿主回 400, 见 `server-sdk.md` 动作契约), 用 SDK 的 `ui` 拼。
- 放到工作台: `widgets` 面板里放组件 `{ "type": "plugin_view", "props": { "view": "<界面 id>" } }`, 宿主补 `props.plugin`; 校验要求 view 是本插件声明过的。
- 接口 `GET/POST /api/v1/plugin-view/{插件}/{界面}`: 按账号门控; 动作体 `{ call, args, form }` (args 优先), 回 `{ view?, toast? }`, 不回界面就重画; 下发前过 `checkPluginView`, 插件写错报 500。
- 组件: section (`fold: true` 默认收起只露标题与 `summary` 一行, 账号详情这类次要信息用它), text, stats, kv, list (行带链接, 开关, 操作, 详情), tree (分组树, 组头汇总, 展开状态在客户端), progress, table, image, link, actions, form, banner, empty。两端渲染器只给关键信息: 列表行收起时只有标题, 次行 (note, 没有才 subtitle), 值与标签; 走势, 变化, 来源, 链接, 开关与操作都在点开后。`refresh.data` 让客户端在本插件 pdata 变化后重取。 客户端出网 (1.6, #1097): 界面可带 `fetch` (至多 6 条 https GET / POST, 只许 Accept 与 Content-Type 头, 不带凭据), 打开时带 `?net=1` 的客户端 (Web) 用用户自己的网络去取, 回包 POST `.../fetched` 交回 `ViewDef.fetched` 入库并重画; 不认识的客户端没有 `net`, 插件要自己在服务端取 (渲染不等出网, 取完推 pdata_sync), 令牌这类服务端秘密永不写进 fetch。动作回包的界面没写 refresh 时 (如编辑表单) 不被刷新冲掉。
- `legacy`: 取代某个已删掉的旧组件类型, 存量工作台里的旧组件按这个界面显示。
- 1.1 (#214, 只加不改): 行的 `facts` (史低, 目标价这类独立次要数据, 不拼进 note), `tabs` 节点 (页内导航)。每种节点两端都由 AIOA Kit 的同名件画, 目录与写法见 `steps/3-implement/impl/ui.md`。

## mounts (#214)

- 插槽式挂载: 宿主在 `protocol/src/v1/ui-slots.ts` 登记位置与外框 (`space.panel` `app.page` `overview.card` `plugin.detail` `host.detail` `repo.detail` `res.detail` `chat.message`, 以及原生页用的 `res.nav` `space.page` `space.action`), 插件在清单写 `contributes.mounts: [{ "id": "<插件 id>.page", "slot": "app.page", "view": "<界面 id>", "title": "...", "icon"?: "<UI_ICONS 里的名字>" }]`, 不改主仓。
- 标题, 图标, 特色背景, 品牌徽章由宿主外框画; 插件只给内容树。小位置 (总览卡片, 主机详情) 只收部分节点, 有行数与刷新下限, 校验在 `checkSlotView`。
- `render(svc, uid, ctx, at)` 的 `at = { slot, ctx }`: 经插槽打开时给, `ctx` 只含插槽登记的键 (`app.page` 的 `path`, `host.detail` 的 `host`)。
- 批量接口 `GET /api/v1/plugin-slot/{slot}`: 一次给这个插槽本账号全部挂载的界面, 带 ETag; 单个界面出错只坏它那一项。界面诊断 `GET /api/v1/plugin-view-diag/{插件}` 在插件详情页给作者看。
- 总览卡片默认不显示, 用户在总览 "添加卡片" 勾选后才出现。
- 宿主原生页 (#1359): 挂载写 `host` 代替 `view` (二选一), 值是 `protocol/src/v1/host-pages.ts` 的 `HOST_PAGES` 里登记在这个插槽的 id; 路由段, 只给主人由登记表定, 插件只给 `title` `order` `icon`。`res.nav` (资源子项: `res.hosts` `res.gh` `res.drive` `res.term` `res.docker`; `res.cf` 是宿主自己的, 插件不能写), `space.page` (插件自己空间 `widgets:<插件 id>` 的整页, 如 `cloud-agent.space` `mail.space`; 登记表写了 `chatView` 的整页接管那类群: 新端不在聊天列表列它, 进群改去插件空间, #2284), `space.action` (空间页头按钮 + 弹窗, 外框 dialog, 如 `dispatch.stats` `dispatch.fails` `receipt.stats`)。只挂 `host` 的插件不跑代码, 不用 `"server": true`; 插件停用, 入口与弹窗就没有。

## 新增扩展点

协议里加点必须同步: `EXT_POINTS` (基数, run, fields), 客户端渲染的点进 `CLIENT_POINTS`, `server/test/plugin-ext-contract.test.ts` 的 `POINTS` 表 (漏了这条测试失败), 服务端执行的点在 `PluginHost` 接执行, 再按 `entries/maintain.md` 改本 skill。
