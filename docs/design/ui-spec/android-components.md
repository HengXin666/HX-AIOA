# 安卓组件规范 (#230)

App 界面属于 "操作" 类: 追求精确, 一致, 让人不用想; 不追求花哨。每类控件只有一种写法, 同一个动作在任何页面长得一样。令牌在 HX-UI-KT 仓 (#1107) `hx-ui-kt/src/commonMain/kotlin/com/hengxin/hxui/Spec.kt` (`AioaShape` / `AioaSize`), 动效在 `Motion.kt` (`HxMotion`), 颜色在 `Tokens.kt`; AIOA 主题色值在本仓 `ui/.../kit/AioaThemeTokens.kt` (由 `gen:theme` 生成)。画廊 "规范版" 页是本文的活样本, "现用组件" 页是迁移前的存量对照。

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
- 容器: 深色是石墨板 (自带顶亮底暗的亮边), 浅色是浅底加 0.5 极细描边 (对应深色的亮边); 边框与阴影不同时用; 不套卡片。`Card` `ListGroup` `Panel` `StatTile` 是同一种表面与圆角。

## 2. 控件

| 件 | 规范 |
| --- | --- |
| 按钮 `HxButton` | 胶囊 (苹果液态玻璃式); 变体 Default (实底, 每屏只一个; 深色是白底近黑字, 浅色是强调色) / Secondary (深色: 凸起石墨 T2, 有壁纸时液态玻璃) / Ghost / Destructive (红色浅底红字) / Outline (深色: 只有亮边) / Link; 高 Xs 28, Sm 32, Default 40, Lg 48; 字 13 / 15 半粗; `loading` 时保留文字转圈; 禁用 45% 透明 |
| 选择片 `Chip` | 可点的筛选与单选, 全圆, 高 32; 选中是文字色实心 (深色白底黑字) 半粗, 未选深色是 T2 |
| 状态标签 `SoftTag` | 不可点, 圆角 6, 语义色 12% 浅底 + 同色字 12 半粗 |
| 开关 `FlatSwitch` | 44x26 全圆, 触控区 48; 深色单色 (开: 白轨黑滑块, 关: g4 轨白滑块), 浅色开是 success 色 |
| 勾选 `CheckBox` | 20, 圆角 6; 选中实底白勾, 未选描 border |
| 输入框 `Field` | 标签在上, 浅底无框, 高 48, 字 16 (不触发缩放), 聚焦描边, 错误在下描红; 多行同一个件 |
| 分组列表 `ListGroup` / `KitRowGroup` + `KitRow` (原 `HomeRow` / `MetaRow` 已并进, 见 `patterns/list-row.md`) | 容器 16 圆角浅底, 行至少 56 高 (行 = 40 图标块 + 上下 8, 正好 56; 元信息用次要色, 不再淡一档), 左右内边距 16, 行首图标块 36, 分隔线 0.5 从文字处起 (64); 尾部是值 / 箭头 / 开关; 设置页的 `NavRow` / `SwitchRow` 是同一几何 |
| 顶栏 `PageBar` | 二级页一律用它 (域, 合并转发, 全部待办这些曾自己画居中标题的页也换成它), 与首页 `HomeTopBar`, 聊天 `ChatHeader` 同一套: 高 56, 左右 4, 左 48 圆角方块 (`TopBarSquare`, 返回 / 开侧栏), 标题 17 半粗左对齐 (有返回时字在 x=52, 没有时落在页边距 16), 副标题 12; 右上至多一颗圆钮 `TopBarRound` (48 触区里 36 的圆), 动作没有图标时是次要胶囊 (`PageAction`) |
| 整页 `PageFrame` | `PageBar` + 一列内容: 页边距 16, 平板限宽 680 居中 (自己排版的站根页, 如资源站, 也限宽居中), 底部留 24; 第一块的区块小标题上边距用 `SECTION_FIRST` (4), 不在顶栏下空出一截; 区块距卡片列 12, 设置分组 24; `KitPage` 有返回时页头就是 `PageBar` |
| 网格 `AdaptiveGrid` | 按宽度排列: `minCell` 定列数, `minCols` / `maxCols` 夹住, `gap` 可改; 网格自己给每格套带 weight 的 Box, 格里的件只 `fillMaxWidth` (weight 交给件自己, 件外再包一层长按菜单就会落空, 同资源站砖的 bug); 资源站砖网格用它 |
| 三态 `StateBody` | 加载骨架 (不写 "加载中..." 文字); 空 = 16 图标 + 一句话 (13 次要色), 卡里与弹层里的一句话空态用 `KitQuiet`, 同一画法; 错误 = 红色图标 + 原因 + "重试" 次要胶囊; 过期 = 内容 55% + 最后更新 (warning)。四种左缘对齐 |
| 进度 `ProgressLine` / `ProgressBar` | 4 高全圆 |
| 等待 `Spinner` / `DelayedSpinner` | 按钮里与短等待; 等待超过 200ms 才出现, 出现后至少留 300ms |
| 加载 `KitLoading` / `StateBody` (`Skeleton` 已删, 见 `patterns/states.md`) | 内容加载用骨架, 不在内容中间转圈 |
| 对话框 `KitConfirm` | 圆角 20, 无描边; 标题 17 半粗, 正文 15 次要色; 取消 / 确认两键平分一行 |

## 3. 文字与颜色

- 对比度: 正文与次要字对底都不低于 4.5:1。浅色的次要字是 #6B6B70 (HX-UI 的 #838286 在白底只有 3.8:1, 手机上次要字更小, `AioaThemeTokens.kt` 的 `Minimal.light` 单独压深); 深色 `inkSoft` #8E8E93 在 g0~g3 上 >= 4.27:1。次要字不再 `copy(alpha)` 淡一档。
- 触控: 可点的件点按区不小于 48 (`AioaSize.touch`): 顶栏方块与圆钮, 站键, 托盘的展开 / 收起, 区块小标题右侧的动作 (`SectionTitle.action`); 镜头芯片的点按区是整条镜头条 40 高。

- 一个字家; 字号 12 / 13 / 15 / 17 / 22 (输入 16, 大数字 28); 字重只有常规与半粗; 数字等宽 (`Text` 默认)。
- 颜色克制: 深色界面是黑灰 (石墨灰阶, `material.md` 3.1), 控件单色; 强调色只给数据, 焦点与少数亮起件; 语义色 (`success` / `warning` / `danger`) 一色一义; 渐变与发光只按第 5 节用在图表与状态标签上。
- Material 件在迁完前由 `app/.../ui/MaterialSkin.kt` (`AioaMaterial`) 统一换皮: 每个颜色槽映射到令牌, 形状同上表, 字号同上。

## 4. 动效

时长, 曲线与弹簧只取 kit `HxMotion` (`Motion.kt`), 场景与数值见 `motion.md` (§1 令牌, §2 每类件的进场 / 退场 / 变化, §5 评审清单)。按下用 `press` 弹簧缩到 0.97 (大卡 0.98, 图标钮 0.9, `Modifier.hxPress`), 状态色 `HxMotion.color()` 180ms, 弹层 `page` 弹簧; 每个件都要有对应的动效, 只表达状态与空间关系, 不做装饰。

## 5. 图表 (荧光)

- 图表画法在 HX-UI-KT (0.7.4) 的 `Glow.kt`, 由 `HxLook.chart` 选 (`ChartStyle.Glow` 荧光, 默认; `Plain` 平, 静的灰阶画法): 荧光线 = 两层模糊光晕 + 本色线 + 白芯 (`trendLine`), 线下三段渐变面 (`trendFill`), 现在点是外晕 + 同色环 + 白芯 (`trendDot`), 亮柱身后同色模糊光 (`trendGlow`); 浅色底上光晕减弱, 不加白芯。参数在 `ChartGlow`
- 光晕用画笔自带的高斯模糊 (安卓 `BlurMaskFilter`, 桌面 Skia `MaskFilter`), 不画离屏位图。
- 一张卡一个图表色; 同屏几张卡可以用不同系列色 (`chartPalette()` 的 primary / teal / accent / amber), 其余全是灰阶。
- 用量用 `UsageBar`: "已用 / 总量 单位" 加分段条, 不只给百分比 (百分比只说明程度, 说不清还剩多少)。
- 字体: 西文与数字 Inter, 22sp 起 Inter Display (`Fonts.kt`, 子集约 49K 一个字重, OFL 许可在 `composeResources/files/INTER-OFL.txt`), 中文落系统字体; 统一经 `Text` / `Paragraph` / `Field` 取, 页面不挑字体。
- 画廊 "石墨" 页是整屏样张 (`:gallery:inventoryShots` 出 `graphite-dark.png`)。
- 画廊 "页面布局" 页是 App 各页的样张 (总览, 资源, 我的, 设置子页, GitHub, 三态, 插件页面), `:gallery:pagesShot` 出手机宽度亮暗各一张到 `gallery/build/pages/`。

## 6. 迁移顺序

1. 组件库换皮 (本节件) 与 Material 换皮 -> 全局立刻统一。
2. App 调用点替换: `AlertDialog` (49) -> `ConfirmDialog` / 规范弹层; `ModalBottomSheet` (22) -> 规范底部弹层; `TextButton` (120) / `Button` -> `HxButton`; `OutlinedTextField` (32) -> `Field`; M3 `Switch` / `Checkbox` -> `FlatSwitch` / `CheckBox`。
3. 棘轮: 组件库以外禁止 M3 件与数字圆角 (`LayoutLintTest`), 存量清单只减不增。
