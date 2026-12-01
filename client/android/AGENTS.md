# 安卓端 (client/android) Agent 规范

先读根目录 `AGENTS.md`; 本文件只写安卓端特有的约定, 与代码对不上时以代码为准并当场改本文件。设计规范见 `docs/design/ui-spec/README.md`, 返回键见 `docs/client/android/navigation.md`。

## 模块

- `ui/`: 组件库 (Compose Multiplatform, 安卓与桌面共用), 包名 `com.hengxin.aioa.kit`, 下文路径都相对 `ui/src/commonMain/kotlin/com/hengxin/aioa/kit/`。
- `gallery/`: 桌面预览画廊 (`docs/client/android/ui-gallery.md`)。
- `app/`: 安卓 App; 页面在 `app/src/main/java/com/hengxin/aioa/ui/`。
- 插件界面 (plugin-view, #209) 的通用渲染在组件库 `PluginView*.kt`, App 只负责取数与动作 (`app/.../ui/pview/`)。插件专属界面不写在安卓里, 缺组件就在协议 `protocol/src/v1/plugin-view.ts` 加通用组件, 两端一起加。

## 界面只用这些组件 (硬性)

| 用途 | 组件 | 文件 |
| --- | --- | --- |
| 主题与令牌 | `AioaTheme`, `Aioa.colors` / `Aioa.metrics` / `Aioa.tokens`, `HxUi.Radius` / `HxUi.Duration` | `Tokens.kt`, `HxUiTokens.kt` |
| 文字 | `Text` (单行, 等宽数字), `Paragraph` (多行) | `Card.kt`, `States.kt` |
| 图标 | `Icon(name, tint, size)` (lucide 名) | `Icons.kt`, `LucideIcons.kt` |
| 分组列表 (页面与插件列表的默认写法) | `HomeSection` (小标题 + 一组), `ListGroup` (只要那张描边圆角卡), `HomeRow` (一行: lead / 标题 / 次行 `subLines` / 右侧 `end` / 下方 `extra`, 行间 `divider`), `SectionTitle`, `Glyph` (行首图标块) | `HomeBlocks.kt` |
| 卡片 | `Card`, `CardHeader`, `StatCard`, `Panel`, `StatTile` (一格数字, 图标可空, `valueColor` 给语义色) | `Card.kt`, `HomeCharts.kt`, `HomeBlocks.kt` |
| 按钮 | `HxButton` (variant / size 同 HX-UI); `Chip` (筛选, 选择); `PillButton` 只留给 `TaskCard` 选项 | `HxButton.kt`, `Controls.kt`, `TaskCard.kt` |
| 分页 (页内切换) | `Tabs` + `TabItem` (对齐 HX-UI Tabs, 终端左栏 文件 / Docker) | `Tabs.kt` |
| 确认 | `ConfirmDialog` + `ConfirmTone` (对齐 HX-UI ConfirmDialog; `onConfirm` 可挂起, 失败留在框里), 二次确认不再用 material3 `AlertDialog` | `ConfirmDialog.kt` |
| 标签与计数 | `SoftTag`, `CountChip`, `Dot`, `LiveDot` | `HomeBlocks.kt`, `HomeShell.kt`, `Card.kt`, `HomeCharts.kt` |
| 开关, 进度 | `FlatSwitch`, `ProgressBar`, `ProgressLine`, `CheckBox` | `HomeBlocks.kt`, `TaskCard.kt` |
| 三态 | `StateBody` (加载 / 空 / 错误 / 过期), `Skeleton` | `States.kt`, `Card.kt` |
| 图表 | `Sparkline`, `LineChart`, `AreaChart`, `Ring`, `Meter`, `Heatmap`, `MixChart`, `ComboChart`, `RadialBars`, 配色 `chartPalette()` / `hxPalette()` | `Chart.kt`, `HomeCharts.kt`, `GhCharts.kt`, `ComboChart.kt`, `RadialCharts.kt`, `ChartPalette.kt` |
| 布局 | `Adaptive` / `AdaptiveGrid` (按宽度排列), `AppScaffold`, `HomeShell` | `Adaptive.kt`, `Nav.kt`, `HomeShell.kt` |
| 点按 | `Modifier.pressable` (带回弹), `Modifier.pointerTap` (列表行, 不回弹) | `Card.kt`, `HomeSidebar.kt` |

禁止 (有上面的组件时):

- 页面与插件渲染里自己画容器: `Modifier.border(...)` / `background(...)` + `RoundedCornerShape(数字.dp)` 拼出来的卡片, 行, 标签, 按钮。要列表用 `ListGroup` + `HomeRow`, 要卡片用 `Card`。
- 写死颜色 `Color(0x...)` 与字号 `fontSize = 数字.sp`; 颜色一律取 `Aioa.colors` 的令牌名 (语义色 `success` / `warning` / `danger`), 字号走 `Text` 的 `sizeSp` 档位 (11 / 12 / 13 / 15 / 17 / 22 / 28)。
- `ui/` 与页面里用 material3 的 `AlertDialog` `ModalBottomSheet` `DropdownMenu` `Toast` (见 `docs/design/ui-spec/README.md` 第 6 节); App 里的存量按 issue 清单分批迁。
- 直接用 foundation 的 `BasicText`; 用 `Text` / `Paragraph`。输入框暂时没有共享件, 现有 `BasicTextField` 只在 `PluginViewForm.kt` 与 App 的 `SettingsKit.InputRow`, 新加输入先补共享件。
- 布局用的 `Row` / `Column` / `Box` / `Spacer`, `padding`, `weight`, 间距 (4 / 8 / 12 / 16 / 24) 可以直接写, 它们不是视觉样式。

## 缺组件时

1. 先看上表与画廊里有没有能用的 (加一个可选参数通常就够, 如 `HomeRow.subLines`, `StatTile.valueColor`), 改了默认值不变, 老调用方不受影响。
2. 确实没有: 在 `ui/` 加一个通用组件 (文件头一行写它对齐 HX-UI 的哪个件), 只用令牌; 加进画廊 (`gallery/`) 与截图测试, 再给页面用; 同一个提交在上表登记一行。
3. 不在 App 页面里写一次性的私有替代品。

## 插件界面 (plugin-view) 的排法

- 只给关键信息: 列表行收起时是 `HomeRow` (名称, 次行 = `note`, 没有 note 才 `subtitle`, 右侧当前值与标签); 走势, 变化, 来源, 详情, 报价链接, 开关与操作都在点开后的 `extra` 里。
- 树: 每个顶层组一张 `ListGroup`, 组头是一行 `HomeRow` (汇总在次行), 子组与行接在同一张卡里缩进。
- 分区 `section`: 一张 `ListGroup`, `fold: true` 时默认收起只露标题与 `summary`。
- 数字格 `stats` 用 `StatTile`; 按钮用 `HxButton` (danger -> Destructive, primary -> Default, 其余 Secondary, 行内 Sm)。

## 验证

在 `client/android` 下 (需要 JDK 17):

```bash
JAVA_HOME=/usr/lib/jvm/java-17-openjdk ./gradlew :ui:desktopTest -PdesktopOnly=true                       # 组件库单测与截图测试
JAVA_HOME=/usr/lib/jvm/java-17-openjdk ./gradlew :ui:recordRoborazziDesktop -PdesktopOnly=true --tests '*PluginView*'   # 出图到 ui/build/outputs/roborazzi/
./gradlew :app:testDebugUnitTest                                                                        # 需要安卓 SDK, CI 出包前跑 (含 LayoutLintTest)
```

界面改动截亮暗两张手机宽度图自检; 插件界面与应用其它页面的并排对照图由 `PluginViewCompareTest` 出到 `ui/build/outputs/roborazzi/compare/`。
