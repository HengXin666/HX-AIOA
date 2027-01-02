# 安卓端如何跟随 HX-UI (#121)

## 已落地 (2026-11-27)

- HX-UI 2.3.0 (HengXin666/HX-UI#51): 构建时导出 `dist/tokens.json` 与 `dist/components.json`, 新增 `ink` 皮肤 (ChatGPT 式深色)。
- 本仓库: `design/hx-ui.lock.json` 锁版本与皮肤, 两端同一个版本 (#498): Web 的 `@hx/ui` 依赖必须是这个版本; `tools/gen-theme.mjs` 读装上的 `node_modules/@hx/ui/dist/tokens.json` 与 `components.json`, 生成 `kit/HxUiTokens.kt` (HxPalette + 圆角 / 动效) 与 `kit/HxVariants.kt` (每个组件的变体枚举), 和语义令牌是同一个生成器。
- `kit/Tokens.kt` 的默认主题由 `HxUi.light / dark` 映射, 不再手写色值; `kit/HxButton.kt` 与 HX-UI Button 同名同变体, `when` 穷尽, HX-UI 加变体会编译失败。
- 现状 (#1107): `HxUiTokens.kt` `HxVariants.kt` `Tokens.kt` `HxButton.kt` 都在独立仓 HX-UI-KT (包 `com.hengxin.hxui`); 本仓 `tools/gen-theme.mjs` (HX-UI 部分在 `tools/theme/hx-ui-kt.mjs`) 只读钉住版本的库源码 (`tools/hx-ui-kt-src.mjs`) 核对, 不往库里写; AIOA 自己的主题生成到 `client/android/ui/.../kit/AioaThemeTokens.kt`。
- 安卓 CI 与 PR CI 跑 `pnpm run check:theme`: 锁版本与 Web 依赖或装上的 HX-UI 不一致, 或生成物过期即失败。
- 升级: 改 `client/web/package.json` 的 `@hx/ui` 与锁文件的 `version` → `pnpm install` → `pnpm run gen:theme` → 编译 → PR 的安卓截图任务看差异 → 提交。
- Web 可以先升 (W0, HX-UI 2.32.0): HX-UI-KT 按库里 `HxUiTokens.kt` 的 `VERSION` 读它自己那一版, `check:theme` 用那一版的发布包核对库里的生成物, 并要求 HX-UI-KT 已有的颜色, 圆角, 动效在锁定版本里不变 (只许新增), 两端画面仍一致; 库跟上后升 `hxUiKt` 即可。

## 调研时的现状 (2026-11-27)

- 安卓 (Compose) 没有用到 HX-UI 的任何东西。令牌来自本仓库 `design/tokens.json`, 由 `tools/gen-tokens.mjs` 生成 `GeneratedTokens.kt` (当时还生成 Web 的 `tokens.css`, #155 起 Web 直接用 HX-UI 令牌, 不再生成); 组件是 `client/android/ui` 里自己写的。
- 网页端 `client/web` 当时也没装 `@hx/ui`; #155 起换成 React + `@hx/ui` (版本取 `design/hx-ui.lock.json`)。
- HX-UI 2.2.0 是 React 库 (shadcn + Tailwind v4), 令牌写在 `next/src/styles/theme.css` 的 CSS 变量里, 没有导出机器可读的令牌文件。

所以两边现在 "看着像" 全靠手抄, HX-UI 一改, 安卓不会知道。

## 能共享什么

| 层 | 能否直接共享 | 做法 |
| --- | --- | --- |
| 令牌 (颜色, 圆角, 字号, 间距, 阴影, 动效时长与缓动) | 能 | HX-UI 发布时导出 `dist/tokens.json`, 安卓按锁定的版本生成 Kotlin |
| 图标 | 能 | 两边都是 Lucide; 图标名单与版本放进同一个 json |
| 主题 / 皮肤 (亮暗, 强调色, 自定义皮肤) | 能 | 皮肤也是令牌的一组覆盖, 一起导出 |
| 组件 (Button, Dialog, Sidebar...) | 不能直接用 | React 组件跑不到 Compose 里; 安卓按同名同变体实现, 用清单约束 |
| 交互规范 (容器, 返回, 动效时机) | 能 | 写在 HX-UI 文档里, 两端遵守 |

## 方案

1. **HX-UI 导出两个文件** (加进 `pnpm run build:lib`):
   - `dist/tokens.json`: 从 `theme.css` 解析, 亮 / 暗两套 + 各皮肤覆盖, OKLCH 同时给出 sRGB 十六进制; 圆角, 字号, 间距, 动效; Lucide 版本。
   - `dist/components.json`: 每个基础件的名字, 变体, 尺寸 (从 cva 定义里抽), 例 `button: { variant: [default, destructive, outline, secondary, ghost, link], size: [default, xs, sm, lg, icon...] }`。
2. **AIOA 锁定版本**: `design/hx-ui.lock` 写 HX-UI 的 release 版本和文件哈希; `tools/gen-tokens.mjs` 改为读锁定版本的 `tokens.json` 生成 `GeneratedTokens.kt` 与网页 CSS。本仓库 `design/tokens.json` 只留 AIOA 自己的覆盖 (如有)。
3. **组件对照**: 安卓组件库按 `components.json` 实现同名同变体 (`HxButton(variant = Outline, size = Sm)`), `docs/design/hx-ui-map.md` 列对照表。CI 比对: HX-UI 新增变体安卓没实现 → 警告; 删除或改名 → 报错。
4. **升级流程**: 改 `hx-ui.lock` → 跑生成 → CI 比对 → 画廊截图对比 → 合并。HX-UI 按语义化版本: 改令牌值是小版本, 删 / 改名组件或变体是大版本; 安卓锁版本, 不会被动跟着坏。
5. **ChatGPT 深色做成 HX-UI 的皮肤**, 不在 AIOA 里单独写死, 网页和安卓用同一套。

## 兼容性结论

- 令牌层: 完全可自动跟随, 改一处两端同时变。
- 组件层: 只能 "同名同变体 + CI 比对" 保证不漂移, 视觉细节靠画廊截图对比; 不存在 Compose 直接跑 React 组件的办法 (WebView 套壳会丢掉原生手势与性能, 不采用)。
