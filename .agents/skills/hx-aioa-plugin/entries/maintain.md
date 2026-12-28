# 链路变化时维护本 skill

本 skill 是插件接口的总览, 代码改了它就会过时。下面任何一项改了, 同一个 PR 里同步本 skill 与 `docs/api/plugins.md`, 必要时同步 `docs/design/plugin-arch.md` 的实现状态。

## 触发条件与要改的地方

| 代码改动 | 同步到 |
|---|---|
| `protocol/src/v1/plugin-v2.ts` 的清单字段, `checkExtras` 规则, 权限 | `references/manifest.md` |
| `EXT_POINTS` 增删点, 改基数, run, fields; `CommandRun`, 主题令牌, 聊天呈现枚举 | `references/ext-points.md`, SKILL.md 的决策表 |
| `CORE_EVENTS` | `references/runtime.md` 的内核事件表 |
| `server/src/plugins/sdk/types.ts` 的 `ServerPluginDef` / `PluginContext` 字段, `host.ts` 的执行语义 | `references/server-sdk.md` |
| 新增服务端插件的步骤变了 (登记方式, 文件位置) | `references/server-sdk.md` 的新增步骤, `steps/3-implement/impl/server.md` |
| 启用 / 停用 / 依赖检查, 错误码 (`plugin_needs_deps` 等), 门控 | `references/runtime.md` |
| `client-caps.ts` 的结构或维护规则, `plugin-clients.ts` 的需求算法 | `references/clients.md`; 只是登记新构建号时更新 `references/ext-points.md` 总表的 "各端支持" 一列 |
| 额度相关常量 (`PLUGIN_DAILY_BUDGET`, `MIN_AGENT_POLL_S`, pdata 上限) | `references/budget.md`, `references/ext-points.md` |
| 市场 CI (`tools/check-plugins.ts`, `tools/plugin-index.ts`), 契约扫描 (`tools/check-plugin-contract.ts`), 源规则, 部署流程 | `references/manifest.md` 的 CI 与契约两节, `steps/5-publish/index.md` |

## 做法

1. 先读改动后的代码, 再改本 skill; 写的每个字段, 错误码, 数字都要能在代码里找到。
2. 只改受影响的那一份文件, 信息只存一处; SKILL.md 只放选层与索引。
3. 升 frontmatter 的 `metadata.version`: 内容增减升小号, 选层或流程变了升大号。
4. 跑 SKILL.md 末尾的三道门禁, 全部退出码 0。
5. 代码与文档对不上又不归你改时, 在 issue 里报告, 不要让 skill 迁就错误的文档。
