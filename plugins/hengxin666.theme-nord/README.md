# Nord

Nord 官方 16 色调色板 (Polar Night 底, Frost 强调色 nord8), 北极冷色深色主题。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/nord.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

Arctic Ice Studio / Sven Greb 的 Nord 调色板 (MIT)。

- [nordtheme/nord src/nord.css](https://github.com/nordtheme/nord/blob/develop/src/nord.css)

## 映射

- sheet / sidebar = nord0, card = nord1, border = nord2, text = nord4 (官方说明里的主文字色), accent = nord8 (官方说明: 调色板的强调色), link = nord9, success / warning / danger = nord14 / nord13 / nord11。
- canvas 比 nord0 暗一档 (Nord 没有比 nord0 更暗的色, 外壳底按 seedsFrom3 的档位推导)。
- Nord 没有中间灰, textMuted 由 nord4 往 nord0 混到在 sheet 与 card 上刚好 ≥ 4.5。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#242933` |
| `sidebar` | `#2E3440` |
| `sheet` | `#2E3440` |
| `card` | `#3B4252` |
| `border` | `#434C5E` |
| `text` | `#D8DEE9` |
| `textMuted` | `#A8AEBA` |
| `accent` | `#88C0D0` |
| `accentText` | `#2E3440` |
| `link` | `#81A1C1` |
| `success` | `#A3BE8C` |
| `warning` | `#EBCB8B` |
| `danger` | `#BF616A` |
| `codeBg` | `#2A303C` |
