# 安卓组件规范 (#230)

App 界面属于 "操作" 类: 追求精确, 一致, 让人不用想; 不追求花哨。每类控件只有一种写法, 同一个动作在任何页面长得一样。令牌在 `client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/Spec.kt` (`AioaShape` / `AioaSize` / `AioaMotion`), 颜色在 `Tokens.kt`。画廊 "规范版" 页是本文的活样本, "现用组件" 页是迁移前的存量对照。

一屏的层级, 层次感, 数据卡与图表见 `visual-principles.md`。

参考: Impeccable (Operate 模式), Anthropic frontend-design, Emil Kowalski 动效, Jakub Krehel better-ui, Vercel Web Interface Guidelines, Apple HIG 分组列表与底部弹层, WeUI / Vant 列表与按钮。

## 1. 形状

| 档 | 值 | 用在 |
| --- | --- | --- |
| 控件 `AioaShape.control` | 12 | 输入框, 菜单项 (按钮是全圆胶囊) |
| 容器 `AioaShape.container` | 16 | 分组列表, 卡片 |
| 浮层 `AioaShape.overlay` | 24 | 底部弹层顶角; 对话框 20 (`dialog`), 菜单 14 (`menu`) |
| 标签 `AioaShape.tag` | 6 | 状态标签, 勾选框, 骨架 |
| 全圆 | - | 按钮, 选择片 (Chip), 开关, 进度条, 头像 |

- 嵌套时外圆角 = 内圆角 + 内边距; 不写别的数字圆角。
- 容器用浅底区分, 不描边; 边框与阴影不同时用; 不套卡片。

## 2. 控件

| 件 | 规范 |
| --- | --- |
| 按钮 `HxButton` | 胶囊 (苹果液态玻璃式); 变体 Default (实底, 每屏只一个; 深色是白底近黑字, 浅色是强调色) / Secondary (深色: 凸起石墨 T2, 有壁纸时液态玻璃) / Ghost / Destructive (红色浅底红字) / Outline (深色: 只有亮边) / Link; 高 Xs 28, Sm 32, Default 40, Lg 48; 字 13 / 15 半粗; `loading` 时保留文字转圈; 禁用 45% 透明 |
| 选择片 `Chip` | 可点的筛选与单选, 全圆, 高 32; 选中是文字色实心 (深色白底黑字) 半粗, 未选深色是 T2 |
| 状态标签 `SoftTag` | 不可点, 圆角 6, 语义色 12% 浅底 + 同色字 12 半粗 |
| 开关 `FlatSwitch` | 44x26 全圆, 触控区 48; 深色单色 (开: 白轨黑滑块, 关: g4 轨白滑块), 浅色开是 success 色 |
| 勾选 `CheckBox` | 20, 圆角 6; 选中实底白勾, 未选描 border |
| 输入框 `Field` | 标签在上, 浅底无框, 高 48, 字 16 (不触发缩放), 聚焦描边, 错误在下描红; 多行同一个件 |
| 分组列表 `ListGroup` + `HomeRow` | 容器 16 圆角浅底, 行至少 56 高, 左右内边距 16, 分隔线 0.5 从文字处起; 尾部是值 / 箭头 / 开关 |
| 进度 `ProgressLine` / `ProgressBar` | 4 高全圆 |
| 等待 `Spinner` / `DelayedSpinner` | 按钮里与短等待; 等待超过 200ms 才出现, 出现后至少留 300ms |
| 加载 `Skeleton` / `StateBody` | 内容加载用骨架, 不在内容中间转圈 |
| 对话框 `ConfirmDialog` | 圆角 20, 无描边; 标题 17 半粗, 正文 15 次要色; 取消 / 确认两键平分一行 |

## 3. 文字与颜色

- 一个字家; 字号 12 / 13 / 15 / 17 / 22 (输入 16, 大数字 28); 字重只有常规与半粗; 数字等宽 (`Text` 默认)。
- 颜色克制: 深色界面是黑灰 (石墨灰阶, `material.md` 3.1), 控件单色; 强调色只给数据, 焦点与少数亮起件; 语义色 (`success` / `warning` / `danger`) 一色一义; 渐变与发光只按第 5 节用在图表与状态标签上。
- Material 件在迁完前由 `app/.../ui/MaterialSkin.kt` (`AioaMaterial`) 统一换皮: 每个颜色槽映射到令牌, 形状同上表, 字号同上。

## 4. 动效

| 场景 | 时长 | 曲线 |
| --- | --- | --- |
| 按下 (`pressable`) | 120ms, 缩到 0.97, 不回弹 | `AioaMotion.easeOut` |
| 状态切换 (开关, 选中) | 180ms | `easeOut` |
| 浮层进场 | 240ms, 退场 70% | 抽屉 `AioaMotion.drawer` |

- 高频操作 (发送, 切页, 键盘) 不加动画; 动效只表达状态, 不做装饰; 不用脉冲圆点。

## 5. 图表 (深色荧光)

- 深色下图表走 `Neon.kt`: 线 = 三层同色光晕 + 本色线 + 提亮芯线 (`neonStroke`), 线下填充贴线最亮很快淡掉 (`neonFill`), 当前点是外晕 + 环 + 白芯 (`neonDot`), 进度环两层窄光晕 (`neonArc`), 分段条亮格本色渐隐 + 淡光 (`neonBar`)。浅色仍是平涂。
- 不用模糊与离屏位图, 光晕是多层宽描边, 成本与普通描边同级。
- 一张卡一个图表色; 同屏几张卡可以用不同系列色 (`chartPalette()` 的 primary / teal / accent / amber), 其余全是灰阶。
- 用量用 `UsageBar`: "已用 / 总量 单位" 加分段条, 不只给百分比 (百分比只说明程度, 说不清还剩多少)。
- 字体: 西文与数字 Inter, 22sp 起 Inter Display (`Fonts.kt`, 子集约 49K 一个字重, OFL 许可在 `composeResources/files/INTER-OFL.txt`), 中文落系统字体; 统一经 `Text` / `Paragraph` / `Field` 取, 页面不挑字体。
- 画廊 "石墨" 页是整屏样张 (`:gallery:inventoryShots` 出 `graphite-dark.png`)。

## 6. 迁移顺序

1. 组件库换皮 (本节件) 与 Material 换皮 -> 全局立刻统一。
2. App 调用点替换: `AlertDialog` (49) -> `ConfirmDialog` / 规范弹层; `ModalBottomSheet` (22) -> 规范底部弹层; `TextButton` (120) / `Button` -> `HxButton`; `OutlinedTextField` (32) -> `Field`; M3 `Switch` / `Checkbox` -> `FlatSwitch` / `CheckBox`。
3. 棘轮: 组件库以外禁止 M3 件与数字圆角 (`LayoutLintTest`), 存量清单只减不增。
