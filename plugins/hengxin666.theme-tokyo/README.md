# Tokyo Night

folke/tokyonight.nvim 的 Night 配色: 深蓝紫底, 蓝色强调, 青色链接。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/tokyo.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

folke/tokyonight.nvim 的 `night` 风格 (Apache-2.0), 原配色来自 enkia 的 VS Code Tokyo Night。

- [tokyonight.nvim colors/storm.lua (共用调色板)](https://github.com/folke/tokyonight.nvim/blob/main/lua/tokyonight/colors/storm.lua)
- [tokyonight.nvim colors/night.lua (Night 底色)](https://github.com/folke/tokyonight.nvim/blob/main/lua/tokyonight/colors/night.lua)

## 映射

- canvas = bg_dark1, sidebar / codeBg = bg_dark, sheet = bg (Night), card = bg_highlight, border = fg_gutter。
- text = fg, textMuted = fg_dark, accent = blue, link = cyan, success / warning / danger = green / yellow / red。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#0C0E14` |
| `sidebar` | `#16161E` |
| `sheet` | `#1A1B26` |
| `card` | `#292E42` |
| `border` | `#3B4261` |
| `text` | `#C0CAF5` |
| `textMuted` | `#A9B1D6` |
| `accent` | `#7AA2F7` |
| `accentText` | `#0D0D0D` |
| `link` | `#7DCFFF` |
| `success` | `#9ECE6A` |
| `warning` | `#E0AF68` |
| `danger` | `#F7768E` |
| `codeBg` | `#16161E` |
