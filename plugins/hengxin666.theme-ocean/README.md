# Ocean Dusk

HX-AIOA 原创的深海暮色: Tailwind slate 灰阶底, violet 强调色, sky 链接。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/ocean.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

HX-AIOA 原创预设 (v4 外观原型 `Ocean Dusk`), 不是任何已发布编辑器主题的移植; 所有颜色取自 Tailwind CSS v3 官方调色板 (MIT)。

- [tailwindcss v3.4.17 src/public/colors.js](https://github.com/tailwindlabs/tailwindcss/blob/v3.4.17/src/public/colors.js)

## 映射

- canvas / sidebar / codeBg = slate-950, sheet = slate-900, card = slate-800, border = slate-700, text = slate-200, textMuted = slate-400。
- accent = violet-400, link = sky-400, success / warning / danger = emerald-400 / amber-400 / rose-400。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#020617` |
| `sidebar` | `#020617` |
| `sheet` | `#0F172A` |
| `card` | `#1E293B` |
| `border` | `#334155` |
| `text` | `#E2E8F0` |
| `textMuted` | `#94A3B8` |
| `accent` | `#A78BFA` |
| `accentText` | `#0D0D0D` |
| `link` | `#38BDF8` |
| `success` | `#34D399` |
| `warning` | `#FBBF24` |
| `danger` | `#FB7185` |
| `codeBg` | `#020617` |
