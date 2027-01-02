# One Dark Pro

Binaryify/OneDark-Pro 的经典 One Dark: 灰蓝底, 蓝色强调, Atom 原版语法色。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/onedark.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

Binaryify/OneDark-Pro (MIT) 的 `One Dark Pro` 界面色与 `classic` 语法色, 源自 Atom One Dark。

- [OneDark-Pro src/themes/data/oneDarkPro.ts (界面色)](https://github.com/Binaryify/OneDark-Pro/blob/master/src/themes/data/oneDarkPro.ts)
- [OneDark-Pro src/themes/themeData.ts (classic 语法色)](https://github.com/Binaryify/OneDark-Pro/blob/master/src/themes/themeData.ts)

## 映射

- canvas / sidebar / codeBg = sideBar.background, sheet = editor.background, card = editor.lineHighlightBackground, border = panel.border。
- text = editor.foreground, textMuted = statusBar.foreground, accent / link = textLink.foreground (malibu), success / warning / danger = green / chalky / coral。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#21252B` |
| `sidebar` | `#21252B` |
| `sheet` | `#282C34` |
| `card` | `#2C313C` |
| `border` | `#3E4452` |
| `text` | `#ABB2BF` |
| `textMuted` | `#9DA5B4` |
| `accent` | `#61AFEF` |
| `accentText` | `#0D0D0D` |
| `link` | `#61AFEF` |
| `success` | `#98C379` |
| `warning` | `#E5C07B` |
| `danger` | `#E06C75` |
| `codeBg` | `#21252B` |
