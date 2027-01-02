# 默认

HX-AIOA 自带的冷调深灰配色加青绿强调色, 做成主题插件, 换过别的主题后一键回到它。

纯主题插件 (`kind: "theme"`, 契约 hxTheme 1, 见 `docs/design/plugin-theme.md`): 只有一份深色主题 `themes/default.json`, 没有 Agent, 没有服务端代码, 启用不需要高危确认。两端外观页接上主题 (方案 W1 / A1) 后在外观里选它整套换色, 停用回到默认; 接上前市场按缺能力显示。

## 出处

HX-AIOA 原创预设 (v4 外观原型 `默认`), 背景 / 前景 / 强调色三色经协议 `seedsFrom3` 扩成 14 个 seed, 没有外部出处。

- 无外部出处 (原创)。

## 映射

- 14 个 seed 全部由 `seedsFrom3(#17181A, #E6E6E3, #5ED3C3)` 推出, 与外观页 "自定义三色" 同一算法。
- 语义色 success / warning / danger 按 #214 锁定规则处理: 色相离标准 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则由宿主标准色顶上。

| seed | 值 |
| --- | --- |
| `canvas` | `#101113` |
| `sidebar` | `#101113` |
| `sheet` | `#17181A` |
| `card` | `#1F2022` |
| `border` | `#E6E6E31F` |
| `text` | `#E6E6E3` |
| `textMuted` | `#8B8C8B` |
| `accent` | `#5ED3C3` |
| `accentText` | `#0D0D0D` |
| `link` | `#5BCEE6` |
| `success` | `#6ECA73` |
| `warning` | `#E2A520` |
| `danger` | `#FF8A83` |
| `codeBg` | `#141517` |
