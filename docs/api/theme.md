# 主题令牌与主题插件契约

> 由 `tools/gen-theme.mjs` 从 `design/theme.json` 生成, 请勿手改; `npm run check:theme` 核对是否最新。HX-UI 2.16.0, 皮肤 `ink` (两端同一版本, `design/hx-ui.lock.json`)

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

`core.theme.base` 贡献的 `light` / `dark` 写语义令牌名 (上表可写的那些)。契约 1.0 的名字作为别名照常可用, 展开规则如下; 不是语义令牌名的旧名保留一个版本后废弃, `npm run check:plugins` 会提示改写。同一份里旧名与语义名都写时, 语义名为准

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

## 用户外观

- 强调色可选: `#10A37F` `#3A7BF6` `#D97757` `#A86BFF`, 不选用皮肤自己的
- 圆角可选: 8, 12, 16, 20, 24
- 紧凑: Web 间距 `0.21875rem`
