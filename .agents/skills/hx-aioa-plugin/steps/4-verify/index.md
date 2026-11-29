# 4 验证

只做一件事: 用新鲜的命令输出证明插件能用, 没有弄坏别的。没跑过的不说 "通过"。

## 必跑

```bash
npm run typecheck                         # protocol + server + web
npm test -w server                        # 含 plugin-sdk, plugin-sdk-scale, plugin-ext-contract, plugin-settings
BASE=origin/main npm run check:plugins    # 清单, 冲突, 预算, 升版本, 按端兼容矩阵
```

- 只跑相关单测: 在 `server/` 下 `node --import tsx --test test/plugin-sdk.test.ts test/<名字>-plugin.test.ts`。
- 改了客户端: `npm run build -w client/web`; 安卓按 `AGENTS.md` 第 5 节构建, 界面改动附电脑与手机宽度截图。
- 改了 `cli/` 或核心 skill: `cd cli && npm test`。

## 按层加跑

| 层 | 再跑 |
|---|---|
| L0 / L1 / L3 | 开发模式: 管理员 `PUT /api/v1/plugin-dev {"on": true}` 后 `AIOA_SERVER=... AIOA_TOKEN=<管理员 access token> node tools/plugin-dev.mjs plugins/<id>`, 在自己账号上装上看效果 (加 `--off` 撤掉); 开发模式不能装带服务端代码的插件 |
| L2a | 本机 `wrangler dev --var PLUGIN_MARKET:http://127.0.0.1:8797` 后跑对应的 `tools/e2e-*.mjs` (参考 `e2e-github-plugin.mjs`: 放行, 启用, 停用 404, 再启用数据还在, purge); 宿主改动再跑 `tools/e2e-plugin-kernel.mjs` |

## 产物

命令与退出码, 写进本次任务的 `docs/aegis/work/<日期>-<issue>/90-evidence.md`。

## 过关条件

- 上面三条必跑全部退出码 0; `plugin-sdk-scale` 的 "热路径 0 次 SQL" 仍然成立。
- 停用后接口 404, 定时不跑, 独占 webhook 不入库 (L2a); 不支持的端看不到界面入口。
