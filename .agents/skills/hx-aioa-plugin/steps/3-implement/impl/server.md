# L2a 服务端代码

字段与示例全在 `references/server-sdk.md`, 运行时规则在 `references/runtime.md`, 额度在 `references/budget.md`。这里只给顺序。

## 顺序

1. 建目录 `server/src/<名字>/`, 写服务类: 表名一律 `ctx.table(...)`, 出网只用 `ctx.fetch` (或经 `fetcher()` 换上的受约束 fetch), 建表建索引放进插件定义的 `schema(ctx, svc)` (Hub init 里第一次执行, #1751), 不放进 `create` 与路由。
2. 写 `plugin.ts`: `defineServerPlugin({ id, manifest, create, routes, cron, hooks, provides, listens, pipes, transports, changed, purge })`, 只填用到的字段。
3. `protocol/src/v1/`: 定义 id 常量, 加进 `plugin-l2a.ts` 的 `L2A_PLUGINS`; 有新接口路径就在协议里加 `PATH_*` 常量与类型。
4. `server/src/plugins/registry.ts` 加一行。内核其它文件不改。
5. 清单 `"server": true`, 声明全部服务, 事件, pipeline / 通道贡献, `net:` 主机; 清单打包进部署 (`manifest` 字段)。
6. 测试 `server/test/<名字>-plugin.test.ts`: 用 `sdk-fixture.ts` 的 `hub()` / `row()`, 至少覆盖 "没启用时 404 且不建服务", 启用后的主路径, 停用带 purge 的清理; 有 pipeline 或事件的测声明以外的字段与事件被丢弃。
7. 新环境变量或密钥: 同一提交改 `docs/deploy/env.md`; 接口写进 `docs/api/` 并在 `docs/README.md` 登记。

## 注意

- 所有插件按账号独享 (#200): 每个账号自己启用, 自己配置, 各存各的, 表里要带账号列 (或按账号分表); 清单写 `tenancy: {"audience": "all", "data": "own"}`。做法见 `references/server-sdk.md` 的 "按账号存数据"。
- 处理函数抛错不会弄崩宿主, 但同步代码里的死循环会卡住整个 Hub; 外部请求要有超时。
- 门控交给宿主, 不要在 handler 里再包一层启用判断; 兼容旧接口确实要自己判时才用 `gate: "none"`。
