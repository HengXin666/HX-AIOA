# #214 AIOA Kit 与插件界面插槽: 证据

## 验证 (2026-12-01, 分支 hxoa/oa_1-2f21a422)

- `npm run typecheck`: 0 个错误 (已 `gen:private` 挂上私有源)。
- `npm test`: 500 项通过, 0 失败 (含新增 `plugin-slot.test.ts` 6 项与扩展点契约表的 `mounts`)。
- `npm run check:kit`: 20 个件两端齐全, 55 个图标, Web 存量原生控件 89 处 (棘轮基线 `design/ui-debt.json`), 插件界面文档最新。
- Web: `pview.check` 10 项, `render.check` 29 项通过; `npm run build -w client/web` 通过。
- 安卓 (子任务回报): `:ui:desktopTest -PdesktopOnly=true` 通过; `:app:compileDebugKotlin` 与 `:app:testDebugUnitTest` 通过 (TabNavTest 18, LayoutLintTest 1, PvJsonTest 3)。
- 私有源慢慢买 (本地分支 hxoa/oa_1-ui-kit, 未推送): `npm run test:private` 41 项通过; 没有 `expectView` 时 `test:private` 先报错 (已验证)。

## 截图

- `shots/web-pvmock-dark.png` / `shots/web-pvmock-light.png`: `?pvmock`, 外框 `KitPage` (页头, 徽章水印, 点阵背景), 左总览同款列表, 右插件界面 (行 facts, fold, tree)。
- `shots/android-page-dark.png` / `shots/android-parts-light.png`: 安卓 `KitPage` 与 Kit 件。

## 盲审

- 设计第一轮: 有条件通过, P0 三条与 P1 额度, 提前校验已按 `docs/design/ui-kit.md` 第 10 节改定并实现。
