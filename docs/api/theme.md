# 主题令牌与主题插件契约

> 由 `tools/gen-theme.mjs` 从 `design/theme.json` 生成, 请勿手改; `pnpm run check:theme` 核对是否最新。HX-UI 2.33.0, 皮肤 `ink` (`design/hx-ui.lock.json`; 两端同一版本)

## 规则

- 插件不能指定颜色, 只能给 tone: 插件界面 (`views`) 的节点只有 `tone` 字段 (`VIEW_TONES`), 没有颜色字段, 两端按下面的 tone 表落到语义令牌
- 只有主题插件 (`core.theme.base`, 需要 `core.replace` 权限) 能换颜色, 而且只能写下表 "主题插件可写" 的令牌, 值是 `#RRGGBB` 或 `#RRGGBBAA`; 语义色锁定
- 合成顺序两端相同: HX-UI 皮肤 -> AIOA 覆盖 (`design/theme.json`) -> 主题插件 -> 用户外观 (强调色, 圆角, 紧凑); 一层只给了 `accent` 没给 `onAccent` 时, 字色取对比度更高的那个

## 语义令牌

| 令牌 | 含义 | Web 变量 | 安卓 AioaColors | 主题插件可写 |
| --- | --- | --- | --- | --- |
| `background` | 底 | `--background` | `background` | 是 |
| `card` | 卡片 | `--card` | `surface` | 是 |
| `popover` | 浮层 | `--popover` | `popover` | 是 |
| `sidebar` | 侧栏 | `--sidebar` | `sidebar` | 是 |
| `muted` | 次要底 | `--muted` `--secondary` | `surfaceAlt` | 是 |
| `border` | 边框 | `--border` | `border` | 是 |
| `text` | 文字 | `--foreground` `--card-foreground` | `text` | 是 |
| `textMuted` | 次要文字 | `--muted-foreground` | `textSecondary` | 是 |
| `accent` | 强调 | `--primary` `--brand` | `accent` | 是 |
| `onAccent` | 强调上的字 | `--primary-foreground` | `onAccent` | 是 |
| `success` | 成功 | `--success` | `success` | 否 (锁定) |
| `warning` | 警告 | `--warning` | `warning` | 否 (锁定) |
| `danger` | 危险 | `--destructive` | `danger` | 否 (锁定) |
| `info` | 信息 | `--info` | `info` | 是 |
| `chart1` | 图表系列 1 | `--chart-1` | `chart1` | 是 |
| `chart2` | 图表系列 2 | `--chart-2` | `chart2` | 是 |
| `chart3` | 图表系列 3 | `--chart-3` | `chart3` | 是 |
| `chart4` | 图表系列 4 | `--chart-4` | `chart4` | 是 |
| `chart5` | 图表系列 5 | `--chart-5` | `chart5` | 是 |

## 主题插件契约 1.1

`core.theme.base` 贡献的 `light` / `dark` 写语义令牌名 (上表可写的那些)。契约 1.0 的名字作为别名照常可用, 展开规则如下; 不是语义令牌名的旧名保留一个版本后废弃, `pnpm run check:plugins` 会提示改写。同一份里旧名与语义名都写时, 语义名为准

| 1.0 的名字 | 落到的语义令牌 | 状态 |
| --- | --- | --- |
| `background` | `background` | 同名 |
| `surface` | `card` `popover` | 废弃, 改写右边的名字 |
| `surfaceAlt` | `muted` | 废弃, 改写右边的名字 |
| `border` | `border` | 同名 |
| `text` | `text` | 同名 |
| `textSecondary` | `textMuted` | 废弃, 改写右边的名字 |
| `accent` | `accent` | 同名 |
| `onAccent` | `onAccent` | 同名 |
| `success` | `success` | 同名 |
| `warning` | `warning` | 同名 |
| `danger` | `danger` | 同名 |

只认 1.0 名字的旧客户端会忽略 1.1 新增的名字, 那几项沿用默认主题

```json
"contributes": { "core.theme.base": [{ "id": "a.ocean.theme", "title": "海蓝", "light": { "accent": "#1E6FD9" }, "dark": { "accent": "#7DB3FF", "background": "#0B1320", "card": "#14202E" } }] }
```

## tone 表

插件界面与 AIOA Kit 的 `tone` (两端渲染器读同一份生成物: Web `client/web/src/ui/kit/tone.gen.ts`, 安卓 `ThemeTokens.kt` 的 `KitTone`)

| tone | 文字 | 圆点 | Web alert / badge / bar 变体 |
| --- | --- | --- | --- |
| `default` | 不着色 | `textMuted` | default / muted / default |
| `muted` | `textMuted` | `textMuted` | default / muted / default |
| `primary` | `info` | `info` | info / info / default |
| `success` | `success` | `success` | success / success / success |
| `warning` | `warning` | `warning` | warning / warning / warning |
| `danger` | `danger` | `danger` | destructive / destructive / destructive |

多个对象 (群, 主机, Agent) 按序取色: 蓝, 琥珀, 青, 品红, 绿, 冷暖交替, 依次是 `info` -> `chart3` -> `chart2` -> `chart4` -> `chart5`

## 两端色值 (皮肤 `ink`)

安卓默认主题 (`Minimal`) 与 Web 同皮肤同明暗的语义令牌; 不同的都写明原因 (`design/theme.json` 的 `compare.reasons`), 没写原因的不同 `check:theme` 报错。色板截图: `node tools/theme/palette-shot.mjs` (Web), 安卓 `ThemePaletteShotTest`

| 令牌 | Web 浅 | 安卓 浅 | Web 深 | 安卓 深 | 不同的原因 |
| --- | --- | --- | --- | --- | --- |
| `background` | #FFFFFF | 同 | #1D2127 | 同 |  |
| `card` | #FFFFFF | #F4F4F4 | #25292F | 同 | 浅: 安卓浅色沿用 HX-UI 接入时 (#121) 的映射: 卡片取 HX-UI muted, 次要底取 HX-UI accent; 安卓已只剩深色 (#230), 浅色去留待主人定 |
| `popover` | #F9F9F9 | 同 | #25292F | 同 |  |
| `sidebar` | #F9F9F9 | 同 | #181C22 | 同 |  |
| `muted` | #F4F4F4 | #ECECEC | #2F333A | 同 | 浅: 安卓浅色沿用 HX-UI 接入时 (#121) 的映射: 卡片取 HX-UI muted, 次要底取 HX-UI accent; 安卓已只剩深色 (#230), 浅色去留待主人定 |
| `border` | #E4E4E4 | 同 | #363940 | 同 |  |
| `text` | #0D0D0D | 同 | #EDEEF2 | 同 |  |
| `textMuted` | #838286 | #6B6B70 | #ACB1BA | 同 | 浅: HX-UI muted-foreground 在白底只有 3.8:1, 安卓手机上次要字更小, 压到 #6B6B70 |
| `accent` | #0D0D0D | 同 | #FFFFFF | #5ED3C3 | 深: 安卓深色主色是琉璃青 (LiuliColor.primary, 有壁纸或系统取色时跟取色), Web ink 主色是黑白 |
| `onAccent` | #FFFFFF | 同 | #000000 | #0D0D0D | 深: 安卓强调上的字统一用近黑 (MatColor.onAccent), Web ink 是纯黑 |
| `success` | #16A356 | 同 | #42C070 | #3DD68C | 深: 安卓深色语义色降一档饱和 (android.palette.MatColor, material.md 3.1), Web 取 HX-UI ink 暗色 |
| `warning` | #F09C17 | 同 | #F5AE39 | #EFB513 | 深: 安卓深色语义色降一档饱和 (android.palette.MatColor, material.md 3.1), Web 取 HX-UI ink 暗色 |
| `danger` | #DF2225 | 同 | #FC5855 | #FF5C8A | 深: 安卓深色语义色降一档饱和 (android.palette.MatColor, material.md 3.1), Web 取 HX-UI ink 暗色 |
| `info` | #1289E7 | 同 | #4BA3F7 | 同 |  |
| `chart1` | #0D0D0D | #1289E7 | #FFFFFF | #4BA3F7 | 浅: Web 图表第一系列取 HX-UI 皮肤自己的 chart-1, 不再改指 info 蓝 (#743); 安卓按 chartPalette 用 info 蓝; 深: Web 图表第一系列取 HX-UI 皮肤自己的 chart-1, 不再改指 info 蓝 (#743); 安卓按 chartPalette 用 info 蓝 |
| `chart2` | #00B9B2 | 同 | #00B9B2 | 同 |  |
| `chart3` | #E49E22 | 同 | #E49E22 | 同 |  |
| `chart4` | #CF57C8 | 同 | #CF57C8 | 同 |  |
| `chart5` | #439458 | 同 | #439458 | 同 |  |

## seed 主题 (hxTheme 1)

主题插件只写 14 个 seed, 其余令牌由 HX-UI seed 皮肤 (`data-skin="seed"`, 公式 `hx-ui-seed/2`) 推导; 宿主只写下表的输入变量与 `--hx-contrast` (0..1, 默认 0.5), 写入点只有 `client/web/src/ui/ThemeHost.tsx`

合成顺序两端相同 (切点 `ui.theme.resolve`, 协议 `resolveTheme`): HX-UI seed 皮肤 -> `core:` 默认 seed -> 选中主题 (含 `extends` 链, 父在内层) -> 用户层 -> 无障碍保护 (减少透明度时面不透明, blur 0; 减少动效时 motionScale 0); 结果经 `ui.theme.apply` (协议 `applyTheme`) 落成根元素的变量与属性

| seed | 输入变量 | 落到的令牌 | 默认深 | 默认浅 |
| --- | --- | --- | --- | --- |
| `canvas` | `--hx-seed-canvas` | `canvas` (外壳底, `--canvas`) | #181C22 | #F9F9F9 |
| `sidebar` | `--hx-seed-sidebar` | `sidebar` | #181C22 | #F9F9F9 |
| `sheet` | `--hx-seed-sheet` | `background` | #1D2127 | #FFFFFF |
| `card` | `--hx-seed-card` | `card` `popover` | #25292F | #FFFFFF |
| `border` | `--hx-seed-border` | `border` | #363940 | #E4E4E4 |
| `text` | `--hx-seed-text` | `text` | #EDEEF2 | #0D0D0D |
| `textMuted` | `--hx-seed-text-muted` | `textMuted` | #ACB1BA | #6B6B70 |
| `accent` | `--hx-seed-accent` | `accent` | #E4E4E7 | #0D0D0D |
| `accentText` | `--hx-seed-accent-text` | `onAccent` | #18181B | #FFFFFF |
| `link` | `--hx-seed-link` | `info` | #4BA3F7 | #1289E7 |
| `success` | `--hx-seed-success` | `success` | #42C070 | #16A356 |
| `warning` | `--hx-seed-warning` | `warning` | #F5AE39 | #BB7400 |
| `danger` | `--hx-seed-danger` | `danger` | #FC5855 | #DF2225 |
| `codeBg` | `--hx-seed-code-bg` | `codeBg` (代码底, `--code-bg`) | #181C22 | #F4F4F4 |

用户层字号可选 12 / 13 / 14 / 15, 默认 14, 写 `--hx-font-size`

## 用户外观

- 强调色可选: `#10A37F` `#3A7BF6` `#D97757` `#A86BFF`, 不选用皮肤自己的
- 圆角可选: 8, 12, 16, 20, 24; 默认 12 (两端同值: Web 取 HX-UI `--radius`, 安卓 `APPEARANCE_RADIUS_DEFAULT`; 不同要写 `compare.reasons.radius.default`, `check:theme` 核对)
- 紧凑: Web 间距 `0.21875rem`
