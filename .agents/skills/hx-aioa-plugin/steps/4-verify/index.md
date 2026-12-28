# 4 验证

只做一件事: 用新鲜的命令输出证明插件能用, 没有弄坏别的。没跑过的不说 "通过"。

## 必跑

```bash
pnpm run typecheck                         # protocol + server + web
pnpm -C server test                        # 含 plugin-sdk, plugin-sdk-scale, plugin-ext-contract, plugin-settings
BASE=origin/main pnpm run check:plugins    # 清单, 冲突, 预算, 升版本, 按端兼容矩阵
pnpm run check:contract                    # 前后端契约: 清单, 路由, act 分支, 设置键, 截断上限 (#2272)
```

- 只跑相关单测: 在 `server/` 下 `node --import tsx --test test/plugin-sdk.test.ts test/<名字>-plugin.test.ts`。
- 改了客户端: `pnpm -C client/web build`; 安卓按 `AGENTS.md` 第 5 节构建, 界面改动附电脑与手机宽度截图。
- 改了 `cli/` 或核心 skill: `cd cli && pnpm test`。
- `check:contract` 报了新问题: 按提示修; 确实暂时修不了的, 把它打印的棘轮键写进 `tools/plugin-contract-ratchet.json` 的 `waivers`, 值写一行中文理由。

## 按层加跑

| 层 | 再跑 |
|---|---|
| L0 / L1 / L3 | 开发模式: 管理员 `PUT /api/v1/plugin-dev {"on": true}` 后 `AIOA_SERVER=... AIOA_TOKEN=<管理员 access token> node tools/plugin-dev.mjs plugins/<id>`, 在自己账号上装上看效果 (加 `--off` 撤掉); 开发模式不能装带服务端代码的插件 |
| L2a | 本机 `wrangler dev --var PLUGIN_MARKET:http://127.0.0.1:8797` 后跑对应的 `tools/e2e-*.mjs` (参考 `e2e-github-plugin.mjs`: 放行, 启用, 停用 404, 再启用数据还在, purge); 宿主改动再跑 `tools/e2e-plugin-kernel.mjs` |

## 产物

命令与退出码写进提交正文 (或 PR 正文), 截图贴到 PR 评论。

## 过关条件

- 上面四条必跑全部退出码 0; `plugin-sdk-scale` 的 "热路径 0 次 SQL" 仍然成立。
- 停用后接口 404, 定时不跑, 独占 webhook 不入库 (L2a); 不支持的端看不到界面入口。
