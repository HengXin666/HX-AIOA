# Gruvbox Material

sainnhe/gruvbox-material 深色 medium + material 前景: 暖棕灰底, 柔和绿色强调。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/gruvbox.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

sainnhe/gruvbox-material (MIT) 深色 `medium` 背景 + `material` 前景; 强调色取 VS Code 版的进度条与链接色 green。

- [gruvbox-material autoload/gruvbox_material.vim (调色板)](https://github.com/sainnhe/gruvbox-material/blob/master/autoload/gruvbox_material.vim)
- [gruvbox-material-vscode src/workbench/material.ts (强调色)](https://github.com/sainnhe/gruvbox-material-vscode/blob/master/src/workbench/material.ts)

## 映射

- canvas / sidebar / codeBg = bg_dim, sheet = bg0, card = bg1, border = bg3, text = fg0, textMuted = grey2。
- accent = green (VS Code 版 textLink 与 progressBar 用它), link = blue, success / warning / danger = green / yellow / red。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#1B1B1B` |
| `sidebar` | `#1B1B1B` |
| `sheet` | `#282828` |
| `card` | `#32302F` |
| `border` | `#45403D` |
| `text` | `#D4BE98` |
| `textMuted` | `#A89984` |
| `accent` | `#A9B665` |
| `accentText` | `#0D0D0D` |
| `link` | `#7DAEA3` |
| `success` | `#A9B665` |
| `warning` | `#D8A657` |
| `danger` | `#EA6962` |
| `codeBg` | `#1B1B1B` |
