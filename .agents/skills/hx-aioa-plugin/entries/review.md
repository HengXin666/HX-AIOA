# 审查插件 PR

按顺序过, 每条给 "过 / 不过 + 一句理由"。字段与契约的依据在 `references/`。

## 归属与选层

- [ ] 这个功能该是插件, 不是内置功能; 界面只进插件空间与声明的贡献点, 不进总览, 底栏, 侧栏。
- [ ] 用的是能满足需求的最低层; 用 L2a 的说明了 L0 / L1 / L3 为什么不够。
- [ ] 第三方 (非维护者) 的 PR: id 命名空间等于 PR 作者, 没有 `"server": true`, 没有服务端代码。

## 清单

- [ ] `"api": "2"`, `engines.aioa`, `clients` 与每个端的 `engines.<端>` 都写了, 构建号已发布。
- [ ] 每个贡献 id 以插件 id 开头; single 点带 `core.replace`; pipeline 点写了 `writes` 且只写允许的字段, 与已有贡献写同字段时声明了 `before` / `after`。
- [ ] 权限最小, 每条高危权限 (`net:` `data:read:` `ui.webview` `core.replace`) 都有用途; `net:` 列全了代码实际访问的主机, 没有多余。
- [ ] `budget` 按真实的 cron, Agent 周期, 调用量填写; 写库量大时 PR 里有每天写入估算。
- [ ] 插件目录改了就升了版本, `index.json` 同步, `pnpm run build:index` 跑过。
- [ ] 改了 `skill/` 就升了 `agent.skill`, `skill/manifest.json` 的 `files` 与目录一致。

## 服务端代码 (L2a)

- [ ] 只经 `defineServerPlugin` 接入; 改动只在自己目录, `L2A_PLUGINS`, `registry.ts` 一行, 清单; 没有在 `api.ts` `cron.ts` `hooks.ts` `hub.ts` `pipeline.ts` `core.ts` 里点名插件。
- [ ] 按账号独享 (#200): 表里带账号列或按账号分表, 每个查询都限定账号; 内存缓存, 锁按账号分开; 配置接口只给账号本人 (`personOf`), 数据接口按 `dataAcctOf`; 已有单份数据的升级时一次性归主人。
- [ ] 清单写了 `tenancy: {"audience": "all", "data": "own"}` (只能这么写); 服务端插件与 `L2A_TENANCY` 一致。
- [ ] 定时任务只处理启用了且配置好的账号, 空闲账号零读写; 多个账号时子请求额度有分摊。
- [ ] 门控交给宿主; `gate: "none"` 只用于兼容旧接口并说明了理由。
- [ ] 出网只经 `ctx.fetch` 或受约束的模块级出网口, 没有直接调全局 `fetch`; 外部请求有超时。
- [ ] 表名用 `ctx.table`, 建表在 `create` 里且 `IF NOT EXISTS`; 有 `purge` 清自己的表。
- [ ] 代码里的 `provides` `listens` `pipes` `transports` 都在清单声明 (`plugin-sdk.test.ts` 的登记表测试会兜)。
- [ ] 热路径 (路由门控之后的高频接口, pipeline, 事件监听) 不查库, 不做全量计算, 不调 `ctx.settings`; 没有新增 DO, 长连接, 定时拉取。
- [ ] 新环境变量或密钥写进了 `docs/deploy/env.md`, 没有进仓库。

## 界面 (#214)

- [ ] 界面只用 SDK 的 `ui` / `recipes` 拼, 要新位置用 `mounts` 挂插槽, 没有客户端代码, 没有新增能力表 `native` 项。
- [ ] 每个界面的单测调用了 `expectView` (挂插槽的带 `slot`), 没有用 `expectView` 的 `allow` 豁免掩盖手搓写法。
- [ ] 图标只用 `UI_ICONS`; 次要数据用行的 `facts`, 次要信息用 `fold` 的 section, 导航用 `tabs`, 提示用 `banner`。
- [ ] 文本与列表来自外部数据的界面, 单测有一例按上限填满 (`overText` / `overList`, 从 `@hx-aioa/server/testing` 引入) 仍过 `expectView`。

## 客户端

- [ ] 新接的能力两端对齐, 只用组件库; 能力表只登记已发布的构建号, 附截图。
- [ ] 读 `/plugin-contrib` 失败不挡页面, 收到 `plugin_update` 重拉。

## 测试与证据

- [ ] `pnpm run typecheck`, `pnpm -C server test`, `BASE=origin/main pnpm run check:plugins`, `pnpm run check:contract` 的新鲜输出, 退出码 0。
- [ ] `pnpm run check:contract` 没有新问题: 清单的 actions, commands, mounts, widgets, settings 与路由, `act` 分支, `def.actions`, `def.views` 对得上, 截断常量不超协议上限; 改动后多出的棘轮条目逐条写了中文理由, 修好的条目删了。
- [ ] L2a 有自己的单测: 没启用 404 且不建服务, 主路径, purge。
- [ ] 文档同步: 接口进 `docs/api/`, 新文档在 `docs/README.md` 登记; 改了插件链路的, 本 skill 按 `entries/maintain.md` 改了。
- [ ] 文本过门禁: 中文, 英文半角标点, 句号用 `。`; 文件不超过 500 行。
