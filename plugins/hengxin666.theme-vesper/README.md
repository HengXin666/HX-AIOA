# Vesper

Rauno Freiberg 的 Vesper: 近黑底, 白字, 桃橙强调与薄荷绿字符串。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/vesper.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

Rauno Freiberg 的 Vesper (raunofreiberg/vesper, MIT)。

- [vesper themes/Vesper-dark-color-theme.json](https://github.com/raunofreiberg/vesper/blob/main/themes/Vesper-dark-color-theme.json)

## 映射

- Vesper 整窗同一底色: canvas / sidebar / sheet 都是 #101010 (平面), card = input.background, border = editorHoverWidget.border, codeBg = tab.activeBackground。
- text = editor.foreground, textMuted = icon.foreground, accent / link = 桃橙 #FFC799 (按钮, 徽标, 链接), accentText = button.foreground; success = 薄荷绿 (gutter 新增), warning = 桃橙, danger = editorError。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#101010` |
| `sidebar` | `#101010` |
| `sheet` | `#101010` |
| `card` | `#1C1C1C` |
| `border` | `#282828` |
| `text` | `#FFFFFF` |
| `textMuted` | `#A0A0A0` |
| `accent` | `#FFC799` |
| `accentText` | `#000000` |
| `link` | `#FFC799` |
| `success` | `#99FFE4` |
| `warning` | `#FFC799` |
| `danger` | `#FF8080` |
| `codeBg` | `#161616` |
