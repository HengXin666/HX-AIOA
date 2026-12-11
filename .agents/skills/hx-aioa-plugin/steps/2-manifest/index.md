# 2 清单

只做一件事: 写 `plugins/<id>/plugin.json` (以及空的 `README.md` 与 `prompt.md` 占位) 并让它过校验。字段规则全在 `references/manifest.md`, 扩展点字段在 `references/ext-points.md`。

## 做法

1. 定 id: `<你的 GitHub 登录名小写>.<名字>`, 目录名与 id 相同。
2. 写基础字段, `"api": "2"`, `engines.aioa: "^2"`, `clients` 与每个端的 `engines.<端>`。
3. 按第 1 步的结论写 `contributes`, `provides` / `requires` / `optional`, `emits` / `listens`, `permissions`, `budget`; 带服务端代码写 `"server": true`。
4. 在 `plugins/index.json` 加一项 (版本与清单一致), 跑 `pnpm run build:index` 把清单内嵌进索引。

## 产物

`plugins/<id>/plugin.json`, `plugins/index.json` 的一项。

## 过关条件

- `pnpm run check:plugins` 没有关于这个插件的错误 (单选冲突的提示由管理员放行时裁决)。
- 权限最小: 没用到的权限不写, 高危权限 (`net:` `data:read:` `ui.webview` `core.replace`) 每条都能说出用途。
- 代码里会实现的服务, 事件, pipeline, 通道, 出网主机, 清单里都已声明。
