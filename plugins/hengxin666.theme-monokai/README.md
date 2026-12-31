# Monokai

经典 Monokai (VS Code 内置版): 橄榄黑底, 绿色强调, 粉红关键字。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/monokai.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

Wimer Hazenberg 的经典 Monokai, 以 VS Code 内置 theme-monokai (MIT) 为准; 不是 Monokai Pro。

- [microsoft/vscode extensions/theme-monokai/themes/monokai-color-theme.json](https://github.com/microsoft/vscode/blob/main/extensions/theme-monokai/themes/monokai-color-theme.json)

## 映射

- canvas / sidebar / codeBg = 侧栏与标签井 #1E1F1C, sheet = editor.background, card = lineHighlight, border = 选区 #414339, textMuted = tab.inactiveForeground。
- 经典 Monokai 界面没有彩色强调 (VS Code 版用灰 #75715E), accent 取它的招牌绿 #A6E22E (函数 / 类名); 粉红 #F92672 留给 danger, link = 青 #66D9EF。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#1E1F1C` |
| `sidebar` | `#1E1F1C` |
| `sheet` | `#272822` |
| `card` | `#3E3D32` |
| `border` | `#414339` |
| `text` | `#F8F8F2` |
| `textMuted` | `#CCCCC7` |
| `accent` | `#A6E22E` |
| `accentText` | `#0D0D0D` |
| `link` | `#66D9EF` |
| `success` | `#A6E22E` |
| `warning` | `#FD971F` |
| `danger` | `#F92672` |
| `codeBg` | `#1E1F1C` |
