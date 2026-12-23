# 动效与状态呈现规范 (Apple 风格)

与 `visual-principles.md` (一屏怎么有层次), `android-components.md` (每个件长什么样) 配套: 这份管 "东西怎么出现, 怎么离开, 怎么变"。目标是 iOS 的手感: 弹簧驱动, 可打断, 从来源处长出, 短。弹簧 token 在 kit `Springs.kt` (与 §1.2 数值一致), 页面转场, 内容替换, 行内展开, 小件进出, 错误抖动与可点按压在 kit `KitTransitions.kt` (`KitPages` `KitSwap` `kitRevealIn` `kitPopIn` `rememberKitShake` `kitClickable`, #1107; 盘点见 `motion-audit.md`), 淡入与颜色 token, 减弱开关待加 (§6.2)。本规范与 `android-components.md` §4 冲突处 (按下 "不回弹", 发送与切页 "不加动画") 以本规范为准, 那份待同步 (见文末待定)。

依据 (2026-12 查阅):
- Apple HIG Motion: 动效要有目的; 可选, 不能是传达重要信息的唯一手段; 反馈动画简短精确; App 里高频交互一般不加动效; 让人能取消动效, 不必等它播完。https://developer.apple.com/design/human-interface-guidelines/motion
- Apple HIG Accessibility (Reduce Motion): 减少自动与重复的动画; 收紧弹簧减少回弹, 动画直接跟手, 不做 z 轴景深变化的动画, x/y/z 位移换成淡入淡出, 不做进出模糊的动画。https://developer.apple.com/design/human-interface-guidelines/accessibility
- WWDC23 "Animate with springs": 用 duration + bounce 两个参数; 拿不准就 bounce 0; 约 0.15 尾巴更利落但还不算弹, 约 0.3 明显有弹性, 超过约 0.4 对 UI 件过头; 弹簧保持速度连续, 打断时以当时速度转向新目标; 多属性可以各自开始与结束; duration 是感知时长, 不等于 settling 时长, 衔接动作按感知时长而不是等弹簧停下。换算 (mass 1): stiffness = (2π / duration)²; 临界阻尼 = 2√stiffness = 4π / duration, 所以 dampingRatio = 1 - bounce (视频代码区的阻尼公式排版有误, 以此推导为准)。https://developer.apple.com/videos/play/wwdc2023/10158/
- SwiftUI 默认值 (文档原文): `spring(response:dampingFraction:blendDuration:)` 默认 0.5 / 0.825 / 0; `Animation.default` (iOS 17+) = response 0.55, dampingFraction 1.0; `.smooth` / `.snappy` / `.bouncy` 默认 duration 0.5, 基础 bounce 分别为 0 / 0.15 / 0.3; `interactiveSpring` 默认 response 0.15, dampingFraction 0.86, blendDuration 0.25。https://developer.apple.com/documentation/swiftui/animation/default , https://developer.apple.com/documentation/swiftui/spring/snappy(duration:extrabounce:) , https://developer.apple.com/documentation/swiftui/animation/bouncy(duration:extrabounce:) , https://developer.apple.com/documentation/swiftui/animation/interactivespring(response:dampingfraction:blendduration:)
- iOS 26 Liquid Glass: 同一 `GlassEffectContainer` 内的玻璃形状可以融合与变形 (`glassEffectID`); `.materialize` 过渡淡入内容, 材质本身动画出现或消失, 不与其它玻璃对齐形状。https://developer.apple.com/documentation/swiftui/applying-liquid-glass-to-custom-views , https://developer.apple.com/documentation/swiftui/glasseffecttransition/materialize
- Emil Kowalski: UI 动画一般 < 300ms (弹窗, 抽屉, sheet 可到 500ms); 进出用 ease-out, 屏上移动用 ease-in-out, UI 上不用 ease-in; 不从 scale(0) 出现, 从 0.9~0.97; 按下 scale 0.97; 弹层从触发点长出, 居中弹窗例外; 每天上百次的操作 (尤其键盘触发) 不做动画。https://emilkowal.ski/ui/7-practical-animation-tips , https://github.com/emilkowalski/skills/blob/main/skills/review-animations/STANDARDS.md
- iMessage 细节: Apple 没有公开参数, 下文相关数值取自公开复刻 (Ben Sage 的 Swift Chat: 打字点 "呼吸波", "已送达" 以同样的缩放淡入成 "已读", 气泡从输入栏升起; 若干复刻测得点与点错相约 0.2s, 一圈约 1.2~1.4s), 属估计值。https://sage.me/imessage , https://github.com/Meliwat/awesome-ios-design-md/blob/main/design-md/messaging/imessage/DESIGN.md
- Material 仅作对照: M3 Expressive 弹簧 (阻尼比/刚度) spatial fast 0.6/800, default 0.8/380, slow 0.8/200; effects 1.0/3800, 1.0/1600, 1.0/800。我们不用它 spatial 的回弹量 (0.6 太弹), 只借 "spatial 与 effects 分开" 的思路: 位置大小用弹簧, 颜色透明度不过冲。https://github.com/androidx/androidx/blob/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/tokens/ExpressiveMotionTokens.kt
- 上面没有标出处的时长, 距离, 比例都是本规范的设计取值 (估计值), 落地后对照 iOS 真机录屏调整, 调整时改这里与 kit token, 不在调用处改。

---

## 1. 动效 token

### 1.1 换算 (Apple -> Compose)

Compose `spring(dampingRatio, stiffness)` 质量固定为 1, 与 Apple 同一模型:
- `stiffness = (2π / response)²`, response 即 Apple 的 duration。
- `dampingRatio = 1 - bounce`, 只用 0 <= bounce < 1; 本规范不用负 bounce (过阻尼)。
- 感知时长约等于 "基本到位" 的时间; 需要在动画后接下一件事时, 在感知时长 (= response) 到点时做, 不等 `animateTo` 返回。

```kotlin
// 文档示意, 落地进 kit
fun <T> appleSpring(response: Float, bounce: Float = 0f, threshold: T? = null) = spring(
    dampingRatio = 1f - bounce.coerceIn(0f, 0.99f),
    stiffness = (2f * PI.toFloat() / response).pow(2),
    visibilityThreshold = threshold,
)
```

### 1.2 弹簧 (spatial: 位置, 尺寸, 缩放, 圆角, 形状)

| token | Apple 写法 | dampingRatio | stiffness | 用在 |
|---|---|---|---|---|
| `press` | `interactiveSpring()` (0.15, 0.86) | 0.86 | 1755 | 按下/松开缩放 |
| `snappy` | `.snappy(duration: 0.3)` (bounce 0.15) | 0.85 | 439 | 小件: 芯片, 角标, 开关, 气泡入场, 胶囊, 菜单, 列表里的状态件 |
| `smooth` | `.smooth(duration: 0.4)` | 1.0 | 247 | 中件: 列表增删重排, 卡片展开, 内容尺寸变化, 横幅 |
| `page` | `.smooth` (0.5, bounce 0) | 1.0 | 158 | 页面推入弹出, sheet, 抽屉, 全屏转场 |
| `bouncy` | `.bouncy` (0.5, bounce 0.3) | 0.7 | 158 | 只给: 手势抛掷结束, tapback, 用户点击触发的玻璃胶囊展开, 单个失败 "!" 与完成勾 |
| `gentle` | `.smooth(duration: 0.6)` | 1.0 | 110 | 大面积: 玻璃材质模糊渐入, 色光背景, 图表首次描线 |

核对: (2π/0.15)² = 1754.6, (2π/0.3)² = 438.6, (2π/0.4)² = 246.7, (2π/0.5)² = 157.9, (2π/0.6)² = 109.7。

规则:
- 默认 `smooth`; 只有用户亲手触发且件小时才用 `snappy`; `bouncy` 只用于上表列出的场景, 一屏同时最多一个在播; 列表里一批件同时变化 (多行角标) 一律 `snappy`。
- 跟手阶段不用动画 (`Animatable.snapTo`), 松手时把手势速度交给弹簧 (`Animatable.animateTo(target, spec, initialVelocity)`)。
- 打断: 统一用 `Animatable` / `animate*AsState` / `updateTransition`, 它们以当前速度转向新目标; 禁止 "等上一段结束再播下一段" 的队列。
- 多属性可以用不同弹簧: 位置 `smooth`, 缩放 `snappy`, 透明度 tween; 不要求同时结束。
- 自建 `spring<Dp>` / `spring<Offset>` 时传 `visibilityThreshold = Dp.VisibilityThreshold` (0.1dp) / `Offset.VisibilityThreshold` (0.5px); 不传会按 0.01 收尾, 尾巴拖得过久。
- "a -> b -> a" 的一次性弹跳写成两段: `animateTo(b, snappy)` 后 `animateTo(a, snappy)`, 同一个 `Animatable`, 中途来新目标直接转向。

### 1.3 淡入淡出与颜色 (effects: 不过冲)

透明度, 颜色, 模糊半径不允许过冲: 用 tween + `AioaMotion.easeOut` (cubic-bezier(0.23, 1, 0.32, 1)), 或 dampingRatio 1 的弹簧。驱动 alpha 的 `Animatable` 不能用 `snappy` / `bouncy`。

| token | 时长 | 曲线 | 用在 |
|---|---|---|---|
| `fadeInFast` | 120ms | easeOut | 小件出现, 气泡文字, 角标 |
| `fadeIn` | 180ms | easeOut | 弹层, 横幅, 内容替换的新内容 |
| `fadeOut` | 进场的 70%: 85ms (配 fadeInFast) / 125ms (配 fadeIn) | easeOut | 退场一律更快 |
| `crossfade` | 共 200ms: 旧 `fadeOut(tween(100))`, 新 `fadeIn(tween(150, delayMillis = 50))` | easeOut | 内容替换, 状态文字切换; `AnimatedContent` 的 `togetherWith` |
| `color` | 180ms | easeOut | 选中色, 状态色, 背景高亮 (`animateColorAsState`) |
| `breathe` | 见各处, "一圈" 指一个完整来回 | `EaseInOutSine`, `RepeatMode.Reverse` | 打字点, 骨架 |
| `spin` | 800ms 一圈 (kit `Spinner`) | `LinearEasing` | 转圈; 不确定进度环 1400ms 一圈 |

- 位移量: 小件 4~8dp, 卡片 12~16dp, 页面 = 宽度的 25% (旧页) / 100% (新页)。超过就用淡入替代。
- 错峰 (stagger): 每项 30ms, 最多前 6 项 (之后的同时出现), 总延迟不超过 180ms; 只在首次进入一屏时错峰, 刷新与翻页不错峰。
- 多个循环之间的错相用 `infiniteRepeatable(..., initialStartOffset = StartOffset(ms, StartOffsetType.FastForward))`, 不用 `tween(delayMillis)` (每圈都会加延迟, 周期不同会逐渐错乱)。
- 转圈只在等待超过 200ms 后出现, 出现后至少留 300ms (沿用 `AioaMotion.SPINNER_DELAY_MS` / `SPINNER_HOLD_MS`, kit `DelayedSpinner`)。

### 1.4 减弱动态效果

两个来源取或: 系统 `Settings.Global.ANIMATOR_DURATION_SCALE == 0` ("移除动画"), 与 App 内设置 "减少动态效果" (待加, 放外观页)。kit 在 commonMain 定义 `LocalHxReduceMotion = staticCompositionLocalOf { false }`; App 根读 `Settings.Global.getFloat(contentResolver, ANIMATOR_DURATION_SCALE, 1f) == 0f || 设置值` 后提供; 桌面画廊提供一个开关便于截图。所有 token 经它取值:
- 系统缩放为 0 时, Compose 经 `MotionDurationScale` 读到 0, `animate*AsState`, `AnimatedVisibility`, `Animatable` 直接跳到终态; 所以每个状态的终态必须单独可读, 信息不能只靠动画表达 (例如打字点不动时仍有 "正在输入" 文字或静止的三点)。
- App 内开关打开 (系统未关动画) 时按 HIG 降级: 所有弹簧 bounce 归 0 (`bouncy`, `snappy` -> `smooth`); x/y 位移与缩放改为 `crossfade`; 不做模糊渐变 (玻璃直接取终值模糊, 整体 `fadeIn`); 循环停掉改静态 (打字点静止, 思考光带去掉, 流式光标常亮, 转圈保留但仅转圈本身); 不做抖动, 改为红色描边 + 文字。
- 自己用帧回调推进的动画 (Canvas 里的 `withFrameNanos`, 图表描线) 必须自己读这个开关。
- 无限循环 (`rememberInfiniteTransition`) 在系统缩放为 0 时的行为要实测, 不要依赖, 一律用开关显式停掉。

---

## 2. 元素分类表

列: 进场 (ENTER) / 退场 (EXIT) / 变化 (CHANGE); 每格写 "属性: token, 起点"。未写错峰即不错峰。"随容器" 指不单独动画, 跟所在行/卡一起进出。

| 元素 | ENTER | EXIT | CHANGE |
|---|---|---|---|
| 页面推入/弹出 | 新页 translateX 100%->0: `page`; 旧页 0->-25% 且压暗 scrim 0->8%; 亮色下新页左缘阴影 alpha 随进度 0->1, 暗色不加阴影 (visual-principles §3) | 反向; 返回手势跟手, 松手按速度用 `page` 决定完成或回弹; 预测返回 (`PredictiveBackHandler`) 的进度直接驱动 | 标题栏: 大标题 -> 小标题 `crossfade` + translateY 4dp `smooth` |
| 侧边抽屉 (`HomeShell`) | 进度 0->1: `page`; 拖动跟手, 松手继承速度; scrim 随进度 | 进度 ->0: `page` | 抽屉内菜单展开: `animateContentSize(smooth)`, 箭头旋转 `snappy` |
| 标签切换 (底栏/顶部分段) | 内容 `crossfade`, 不滑动 (标签是平级, 不暗示方向); 选中胶囊移动见 §4.2 | 同上 | 图标颜色 `color`, 图标 scale 0.9->1 `snappy` 一次 |
| Sheet (底部弹层) | translateY 100%->0: `page`; scrim 0->目标 `fadeIn`; 玻璃按 §4 渐入 | translateY 向下: `page` (下滑关闭时带手势速度); scrim `fadeOut` | 高度档位切换 (半屏<->全屏): `smooth`; 内容高度变化 `animateContentSize(smooth)` |
| Dialog (居中) | scale 0.95->1 `snappy` + alpha `fadeIn`, 起点 中心 (唯一允许中心起点的弹层) | scale 1->0.97 `smooth` + `fadeOut` | 内容切换 `crossfade`, 尺寸 `smooth` |
| 菜单 / Popover / 长按菜单 | scale 0.9->1 `snappy` + `fadeInFast`, 起点 = 触发点所在角 (`TransformOrigin` 按锚点算); 菜单项不错峰 | scale ->0.95 + `fadeOut` 85ms | 子菜单: 原菜单内容横移 `crossfade`, 外壳尺寸 `smooth` |
| 提示胶囊 (kit `kitToast`, "已复制", #549) | 自底部 slideIn: `snappy`; `fadeInFast` | 停留 2s (长文 3.5s, 带 "重试" / "撤销" 5s) 后 `fadeOut` | 新提示替换旧的: 文字 `crossfade`, 胶囊宽度 `snappy` (玻璃变形, §4.2); 不排队叠加 |
| 列表插入 | `Modifier.animateItem(fadeInSpec = tween(180, easing = easeOut), placementSpec = smooth)`; 新项另在项内用 `Animatable` 首次组合时 scale 0.98->1 `snappy`; 其他项 placement `smooth` | 用户删除: 项先标记 removing, 播 scale 1->0.96 + alpha ->0 (120ms), 再从数据里移除, 其余项 placement `smooth` 补位; 远端删除: 只用 `animateItem(fadeOutSpec = tween(85))`; 滑动删除: 继承手势速度划出后移除 | 重排: placement `smooth`, 被拖项 scale 1.03 + 阴影 (暗色用亮一档底色代替阴影), 松手 `snappy` |
| 卡片 | 首屏错峰: alpha `fadeIn` + translateY 12dp->0 `smooth`, 错峰 30ms x 6 | alpha `fadeOut` | 展开/折叠: `animateContentSize(smooth)`, chevron 旋转 `snappy`; 按下见 "按钮" |
| 芯片 / 标签 | alpha `fadeInFast` + scale 0.9->1 `snappy`, 起点 中心 | alpha `fadeOut` + scale ->0.9 `snappy` | 选中: 底色 `color`, 勾选图标从左侧 width 0->16dp `snappy` 挤开文字 |
| 按钮按下 | 按下 scale 1->0.97: `press`; 主按钮 0.97, 大卡 0.98, 图标按钮 0.9; 不叠加 ripple | 松开或手指移出取消: ->1 `press` | 进入加载: 文字 `crossfade` 成转圈 (延迟 200ms 规则), 宽度不变; 成功: 图标 `crossfade` 成勾 + 勾 scale 0.6->1 `snappy`, 1.2s 后 `crossfade` 回原 |
| 开关 Toggle | 随容器 | 随容器 | 拇指位置 `snappy` (带 0.15 回弹), 拖动跟手; 轨道颜色 `color`; 按下时拇指横向拉宽 4dp `press` |
| 输入框 (`Field`) | 随容器 | 随容器 | 聚焦: 边框色 `color`; 错误: 红框 `color` + 错误文字 `expandVertically(smooth)` + `fadeInFast`, 是刚提交被拒时加一次错误抖动 |
| 键盘与输入栏 | 输入栏随 IME 逐帧移动 (`Modifier.imePadding()`, 系统动画驱动), 不加自己的动画 | 同左 | 输入栏高度随行数变化: `animateContentSize(smooth)` |
| 数字变化 | 首次显示直接出值, 不滚 | 随容器 | 按位滚动: 变化的那几位 translateY ±50% + alpha, 方向 = 增大向上, `snappy`; 不变的位不动; 等宽数字; 宽度 `animateContentSize(snappy)`; 超过 1 次/秒的变化直接换值不滚; 滚动中来新值直接转向新值, 不补播中间值 |
| 进度条 / 圆环 | 首次: 从 0 描到值 `gentle`, 延迟 100ms | alpha `fadeOut` | 值变化: `smooth`; 不确定进度: `spin` 1400ms 一圈; 减弱模式下静止 + 文字 |
| 骨架 -> 内容 | 骨架延迟 200ms 才出现 (快的加载不闪骨架); 骨架 `breathe` alpha 0.5<->1, 一圈 1200ms | 骨架与内容 `crossfade`, 尺寸一致 (骨架必须与内容同尺寸); 不一致时容器 `animateContentSize(smooth)` | 加载失败: 骨架 `crossfade` 成错误态 (`StateBody`) |
| 图片加载 | 占位色块 (主色 8%) -> 图片 alpha 0->1 `fadeIn`, 不缩放; 缓存命中直接显示不淡入 | 随容器 | 换图 (换头像): 新图 `crossfade`; 失败: 占位里图标 `crossfade` 成 "拉不到" |
| 角标 / 计数 | scale 0.6->1 `snappy` + `fadeInFast`, 起点 中心 | scale ->0.6 `snappy` + `fadeOut` 85ms | 数值: 按 "数字变化"; 胶囊宽度 `snappy`; 99+ 不再滚动 |
| 横幅 (应用内通知) | 从顶部 translateY -100%->0: `smooth`, 玻璃 §4; 起点 状态栏下 | 上滑手势跟手, 松手按速度 `smooth`; 4s 后自动 `fadeOut` + 上移 | 同一会话新消息: 内容 `crossfade`, 不重新进场 |
| 空状态 | 插图/图标 alpha `fadeIn` + translateY 8dp `smooth`, 文字晚 40ms | `fadeOut` | 从空到有内容: 空状态 `fadeOut`, 列表按插入规则进场 |
| 错误抖动 | 只用于用户刚提交的东西被拒 (密码错, 发送失败): translateX 0,-6,6,-4,4,0 dp, `keyframes` 共 320ms; 同时红色描边 `color` | 描边 1.5s 后 `color` 淡回 | 抖动中再次失败: 从头重播, 不叠加; 减弱模式: 不抖, 只描边 + 错误文字 |
| 下拉刷新 | 跟手: 列表位移 = 手指位移 x 0.5; 指示器 alpha 0->1, 旋转跟进度 | 刷新完: 指示器 `fadeOut`, 列表回位 `smooth`; 新条目按 "列表插入" 进场 | 越过阈值 80dp 时一次触觉 (`HapticFeedbackType.GestureThresholdActivate`) + 指示器 scale 1->1.1->1 (两段 `snappy`) |

通用禁止:
- 不从 scale(0) 出现 (最低 0.6, 一般 0.9~0.97)。
- 不用 ease-in, 新代码不用 `FastOutSlowInEasing` (Material 曲线)。
- 不做 "全部属性一起" 的 `tween(300)`; 写清每个属性。
- 不对气泡/卡片的宽高做逐帧布局动画来实现进场 (会让文字重排); 进场用 scale + translate (`graphicsLayer`), 尺寸变化才用 `animateContentSize`。
- 键盘触发的高频操作 (搜索框过滤结果) 不加额外动画, 列表变化用 placement 即可; 发送是例外, 按 §3.1。

---

## 3. 聊天与状态呈现

线程是 `reverseLayout = true` 的 `LazyColumn`, 底部是 index 0; 下文 "向上" 指离开输入栏。所有气泡入场的起点 (`TransformOrigin`) = 尾巴所在的下角: 我方 (1, 1), 对方 (0, 1)。

### 3.0 状态总表 (触发, 打断, 减弱模式)

属性与 token 见各小节; 这里统一写什么时候开始, 动画中途状态又变了怎么办, 减弱模式下变成什么。"转向" = 以当前值与速度转向新目标 (§1.2)。

| 状态 | 触发 | 中途翻转 | 减弱模式 |
|---|---|---|---|
| 发送 | 点发送 / 回车 | 连发: 每条各自入场, 前一条的 placement 转向新位置 | 气泡 `fadeInFast`, 无位移缩放 |
| 收到 | 新消息帧, 用户在底部 | 入场中又来一条: 前一条 placement 转向, 新的照常入场 | `fadeInFast` |
| 编辑 | 编辑结果帧 | 替换中再编辑: `AnimatedContent` 转向最新文本 | `crossfade` 不变, 尺寸直接跳 |
| 删除 / 撤回 | 用户操作或墓碑帧 | 删除不可打断 (120ms); 撤回替换中又被删除: 直接走删除 | 只淡出 / `crossfade` |
| 发送中 | 本地行插入 | 200ms 内回执: 状态行从不出现; 出现后不足 300ms 回执: 留够 300ms 再换 | 文字直接出现 |
| 已发送 / 已送达 / 已读 | 回执帧 | 连跳多级 (发送中 -> 已读): 直接换成最新一级, 不逐级播 | 文字 `crossfade`, 无缩放 |
| 失败 / 重发 | 发送失败; 点 "!" 重发 | 重发中又失败: 转圈换回 "!", 再抖一次; 失败标记入场中点重发: 立即换转圈 | 不抖, 无缩放 |
| 打字出现 | presence 帧含对方, 已持续 300ms | 300ms 内消失: 从不显示; 出现动画中消失: `AnimatedVisibility` 原地反向 | 静止三点 + 文字 |
| 打字循环 | 小泡可见时 | 离屏或 App 后台时停 | 三点静止 alpha 0.6 |
| 打字消失 | 帧里没有对方, 或 `until` 到期 | 消失中对方又输入: 原地反向回到显示 | 直接移除 |
| 打字被替换 | 正在输入的人发来消息 | 任何阶段 (含 300ms 等待, 1000ms 最短显示) 都立刻替换 | 小泡移除, 气泡 `fadeInFast` |
| Agent 思考 / 读文件 / 工具 / 回复 / 完成 / 出错 | Agent 状态帧 | 胶囊内容转向最新状态, 每个标签至少留 400ms, 积压的只显示最后一个 + 计数; 出错打断一切当前状态 | 无光带, 无位移, 光标常亮, 勾不缩放 |
| 在线点 | presence 上下线 | 3s 内反复上下线: 只做颜色转向, 不弹 | 颜色直接换 |
| 未读计数 | 计数变化 | 滚动中来新值: 直接转向新值 | 直接换数字 |
| 回到底部按钮 | 离底超过一屏 | 退场中用户又往上翻: 原地反向回到显示 | 只淡入淡出 |

### 3.1 发送 (输入栏 -> 气泡)

时序 (t0 = 点击发送):
- t0, 同一帧: 输入框清空 (不淡出, 直接清); 发送按钮 `crossfade` 回麦克风/禁用态; 轻触觉 `HapticFeedbackType.Confirm`。
- t0: 新气泡插入 index 0 (key = `c<cid>`, 保持到服务端回执后不变)。气泡从输入框文字处升起: 发送时记下输入框文字顶边的窗口 Y (`onGloballyPositioned`), 新气泡首次 `onPlaced` 拿到自己的窗口 Y, 初值 translateY = 两者之差 (px), 再 `animateTo(0, smooth)`; scale 0.9->1 `snappy`, 起点 (1, 1); alpha 0.6->1 `fadeInFast` (起点不是 0: 像是从输入框里出来的, 不是凭空浮现)。
- t0: 其余气泡上移, placement `smooth`; 已在底部时列表保持贴底, 不额外 `animateScrollToItem`。
- 后续版本: `SharedTransitionLayout` + `sharedBounds(key = cid)` 让输入框里的文字块直接变形为气泡 (背景色 `color`, 圆角 `smooth`); 只在单行短文本时启用, 多行/附件走上面的升起。
- 附件/图片: 缩略图从附件托盘位置起飞, 同一套参数; 上传进度用气泡内圆环 (`smooth`), 不用文字百分比闪动。

### 3.2 状态: 发送中 -> 已发送 -> 已送达 -> 已读

只在 "我方最后一条" 气泡下方显示一行状态 (iMessage 做法), 其余气泡不挂状态; 失败的每条都挂。协议现在只有服务端回执 (发送中 -> 已发送) 与失败, 没有送达与已读回执; 下表后两行等协议加了再做。

| 状态 | 呈现 | 进入方式 |
|---|---|---|
| 发送中 | 气泡 alpha 0.85; 200ms 内回执就什么都不显示; 超过 200ms 状态行出现 "发送中" + 小转圈 | 状态行 `expandVertically(smooth)` + `fadeInFast` |
| 已发送 | 气泡 alpha -> 1 (`color` 180ms 同曲线); 状态行 "已发送" | 文字 `crossfade` |
| 已送达 | "已送达" | 旧字 alpha + scale 1->0.96 出 (85ms), 新字 scale 0.96->1 `snappy` + `fadeIn` 入, 起点 行尾 (右); 不滑动 |
| 已读 | "已读 21:04" (群里 "3 人已读", 点开看是谁) | 同上, 同一个缩放淡入 ("Delivered 淡成 Read") |
| 失败 | 气泡左侧红色圆形 "!" (图形 24dp, 点击区 48dp) + 状态行 "发送失败, 点按重发" 红色 | "!" scale 0.6->1 `bouncy`; 气泡一次错误抖动 (仅当用户在这个线程里且是刚发的) |

- 状态行跟着 "最后一条" 移动: 新发一条时, 旧气泡下的状态行 `shrinkVertically(smooth)` + `fadeOut`, 新气泡下的从 "发送中" 规则开始; 两者同一帧开始, 不让列表跳两次。
- 对方回复后, 我方的状态行收起 (对方的回复本身说明已读), 同 iMessage。
- 重发: 点 "!" -> 它 `crossfade` 成转圈, 气泡回到发送中 alpha; 成功后转圈 `fadeOut`, 失败再抖一次。
- 本地行 -> 服务端行时 key 不变 (`c<cid>`), 但两者是不同的行类型 (`contentType` 不同), 子树会重建, 动画状态丢失: 两种行必须用同一个气泡组件与同一个状态行组件渲染, 尺寸位置一致, 或者让 `contentType` 对两者相同。

### 3.3 收到消息

- 在底部: 新气泡插入 index 0, scale 0.92->1 `snappy` 起点 (0, 1), alpha `fadeInFast`, translateY 8dp->0 `smooth`; 其余上移 placement `smooth`; 轻触觉仅在 App 前台且该线程打开时, 一秒内最多一次。
- 有打字指示时: 见 3.6 替换。
- 不在底部 (往上翻着看): 列表不动, 不自动滚; "回到底部" 按钮出现或计数 +1 (3.10)。
- 一次来多条 (回到前台补拉): 不逐条动画, 整批直接出现, 只对最后一条做入场。
- 连发的同一人气泡合并: 上一条失去尾巴, 圆角 `animateDpAsState(smooth)` 变回普通角, 不重建。

### 3.4 编辑

协议还没有编辑消息; 有了以后按下面做。
- 文本替换: `AnimatedContent` + `crossfade`, `SizeTransform` 用 `smooth`; 起点 尾角。
- "已编辑" 小字在时间旁 `fadeIn`, 延后 80ms (先看到内容变, 再看到标记)。
- 进入编辑态: 被编辑气泡高亮 (主色 12% 底, `color`), 输入栏上方引用条 `expandVertically(smooth)`; 退出反向。

### 3.5 删除 / 撤回

- 删除 (仅自己): 按 §2 "列表插入" 的用户删除: scale 1->0.96 + alpha ->0 (120ms) 后移除, 其余项 placement `smooth` 补位; 相邻气泡的尾巴/圆角随之 `smooth` 重算。
- 撤回 (双方可见, 墓碑帧 `recall`): 气泡原位替换成灰色系统行 "你撤回了一条消息 · 重新编辑": `AnimatedContent` 旧气泡 scale ->0.96 + `fadeOut`, 系统行 `fadeIn`, `SizeTransform(smooth)`; 对方那边同样替换, 不抖。
- 多选删除: 所有选中项同时退场, 不错峰。

### 3.6 "对方正在输入" 指示

两处呈现:
1. 线程内: 一个对方气泡形状的小泡 (高 36dp, 宽 56dp, 尾巴在左下), 内含 3 个 7dp 圆点, 间距 4dp, 颜色 = 次要文字色。作为列表项 key = `typing`, 每个线程最多一个, 始终在 index 0 (最底); 群里多人同时输入也只一个泡, 是谁写在标题栏。
2. 标题栏副标题 (`ChatRoomBar`) 与会话列表的预览行: 文字 "X 正在输入…" 替换原副标题/预览。

数据: 服务端只在变化时推 presence 帧, 每人带 `until` (`TYPING_TTL_MS` = 6s, 对方仍在输入时服务端在过半前续期); "在输入" = 帧里有此人且 `until` 未到。

| 阶段 | 规格 |
|---|---|
| 出现 | 持续 300ms 仍在输入才显示 (过滤一闪而过的输入); 小泡 scale 0.6->1 `snappy` 起点 (0, 1), alpha `fadeInFast`; 列表 placement `smooth` 上推; 标题栏文字 `crossfade` + translateY 4dp `smooth` |
| 循环 | 三点 `breathe`: 每点 alpha 0.35->1->0.35, 同时 translateY 0->-2dp->0, 一圈 1200ms, 点与点错相 200ms (`StartOffset(i * 200, FastForward)`, 出现时没有一点静止); 小泡整体 scale 1<->1.03, 一圈 2400ms; 减弱模式: 三点静止 alpha 0.6 |
| 保持 | 显示后最少留 1000ms (防闪), 被真气泡替换除外 |
| 消失 (没发出来) | scale 1->0.8 `smooth` + `fadeOut` 120ms, 起点 (0, 1); 列表 placement `smooth` 回落; 标题栏 `crossfade` 回原副标题 |
| 被真气泡替换 | 来消息的人是唯一在输入的人时: 同一帧移除 `typing` 项, 插入消息项; 真气泡 scale 0.85->1 `snappy` 起点 (0, 1) + `fadeInFast`, 小泡同帧 `fadeOut` 85ms。还有别人在输入时: 小泡留在 index 0, 新消息按 3.3 插在它上面 (index 1)。不允许 "小泡先缩没 -> 列表回落 -> 气泡再弹出" 的两段跳 |

- 后续版本: 用 `sharedBounds` 把小泡外框变形为气泡外框 (`smooth`); 两个项要在同一个 `AnimatedVisibilityScope` 下才可行, 先做原型验证。
- 会话列表里同样: 预览行文字换成强调色 "正在输入…" (`crossfade`), 结束后 `crossfade` 回最后一条预览; 若刚好来了消息, 直接 `crossfade` 成新预览, 不回旧预览。

### 3.7 Agent 状态 (云 Agent 会话, 本地 Agent)

Agent 回复是一条持续生长的气泡, 顶部一个 "状态胶囊" (玻璃小胶囊, 图标 + 文字), 下方是流式正文与工具卡。状态胶囊只有一个, 内容切换而不是追加。

| 状态 | 胶囊内容 | 进入 | 循环 | 退出/切换 |
|---|---|---|---|---|
| 思考中 | 头像旁三点 (复用 3.6 的点) + "思考中" | 胶囊 scale 0.9->1 `snappy` + `fadeInFast`, 起点 左 | 文字上一道高光带从左扫到右, 1600ms linear, 间隔 600ms; 减弱模式无光带 | 文字切换见下 |
| 读取文件 X | 文档图标 + "读取 `path/name.kt`" (中间截断) | — (由思考中切换来) | 无 (图标不转) | 文字 `AnimatedContent`: 旧的上移 6dp + `fadeOut`, 新的自下 6dp + `fadeIn`, 位移 `snappy`; 每个标签至少停留 400ms, 来得更快就合并显示最后一个 + 计数 "读取 5 个文件" |
| 运行工具 | 工具图标 + "执行 grep" + `DelayedSpinner` | 同时在正文里插入工具卡: `expandVertically(smooth)` + `fadeIn` | `spin` 800ms 一圈 | 完成: 转圈 `crossfade` 成勾, 勾 scale 0.6->1 `bouncy`; 工具卡标签 "执行中" -> "完成" 颜色 `color`; 卡片可折叠 `animateContentSize(smooth)` |
| 输出文字 (流式) | 胶囊隐藏 | 第一段文字到来时胶囊 `fadeOut`, 正文 `fadeIn` | 末尾块状光标 alpha 1<->0, 一圈 1000ms, 跳变不渐变; 新到的字块 alpha 0->1 120ms (最后一块的 `SpanStyle` 颜色 alpha, 按块不按字); 减弱模式光标常亮, 字块直接出现 | 见下方规则 |
| 完成 | — | 光标 `fadeOut` 125ms; 底部时间/复制等操作行 `fadeIn` 延后 100ms | — | 胶囊 `shrinkHorizontally(smooth)` + `fadeOut` |
| 出错 | 红色 "!" + 原因一行 + "重试" 按钮 | 错误条 `expandVertically(smooth)` + `fadeIn`; 不抖 (不是用户的错) | — | 重试: 错误条 `crossfade` 回 "思考中" 胶囊 |

流式文字规则:
- token 先进缓冲, 每 50ms 把缓冲并入正文状态一次, 不做逐字打字机动画。
- 气泡增高: 每次增高不做 `animateContentSize` (追不上); 只有一次增高超过 2 行 (例如来了代码块) 才用 `smooth` 过渡。
- 贴底: 用户在底部时, 增高把内容向上推且保持贴底 (reverseLayout 天然贴底); 用户往上翻了就不动, 底部按钮显示 "有新内容" 而不是计数。
- Markdown 块 (代码, 表格) 在闭合前按纯文本显示, 闭合后原位 `crossfade` 成富文本, 不跳高。
- 头像状态 (列表与标题栏): 空闲静止; 工作中头像外一圈细环 `spin` 2600ms 一圈 (现有 `CaAvatar` 的 ring), 去掉上下晃动 (bob: 持续摆动, 列表里多个同时晃很吵); 额度错误: 环变红静止; 离线: alpha 0.5 (`color`)。

### 3.8 在线 / 离线圆点

- 8dp 圆点, 2dp 描边 (颜色 = 所在表面的底色) 贴头像右下角。
- 上线: 颜色灰 -> 绿 `color`; 单个的 (标题栏) 同时 scale 1->1.2->1 一次 (两段 `snappy`), 列表行里只变色; 不持续脉冲。
- 离线: 绿 -> 灰 `color`, 无缩放; 头像 alpha 1->0.5 (仅 Agent) `color`。
- 首次进入列表时不播变化动画, 直接显示当前状态 (只有在屏上发生的变化才动)。
- 连接状态 ("实时" / "连接中" / "回调") 标签: 文字 `crossfade`; "连接中" 前一个 6dp 静止的 warning 色点, 不闪 (`android-components.md` §4: 不用脉冲圆点)。

### 3.9 未读计数

- 会话行右侧计数胶囊: 出现 scale 0.6->1 `snappy` + `fadeInFast`, 起点 中心; 数字增加按位上滚 `snappy`; 宽度 `animateContentSize(snappy)`; 读完消失 scale ->0.6 + `fadeOut`。
- 底栏/侧栏的总数角标同规则; 免打扰会话用灰色小点, 不出现数字。
- 打开会话时该行计数不立刻消失, 等返回列表时再播消失 (用户看得到它被清掉)。

### 3.10 回到底部按钮

- 出现条件: `firstVisibleItemIndex > layoutInfo.visibleItemsInfo.size` (约离底一屏), 用 `derivedStateOf`; 回到一屏内即消失。
- 样式: 玻璃圆钮 40dp (图标 ↓), 有未读时变形为胶囊 "↓ 3 条新消息" (圆 -> 胶囊用 §4.2 的变形, `snappy`)。
- 出现: translateY 12dp->0 + scale 0.9->1 `snappy`, 起点 底部中心; 玻璃按 §4.1 渐入。退出: 反向, `fadeOut` 85ms。
- 计数变化: 按位滚动 + 胶囊宽度 `snappy`。
- 点击: 距离 < 3 屏 (index < 3 x 可见项数) 用 `animateScrollToItem(0)`; 更远先 `scrollToItem` 跳到离底一屏处, 再动画滚完最后一屏。按钮在滚动开始时立即退场。

### 3.11 Tapback (表情回应)

协议还没有表情回应; 有了以后按下面做。
- 长按气泡 (约 400ms): 气泡 scale 1->1.03 `press` + 背后模糊压暗 (`gentle`, §4.1); 表情条玻璃胶囊从气泡上方尾侧长出: scale 0.8->1 `bouncy`, 起点 靠近气泡的那端; 表情图标错峰 20ms x 6。
- 选中: 选中的表情放大 1.2 后飞到气泡上角成 16dp 小徽章 (`sharedBounds`, `bouncy`); 菜单其余部分 `fadeOut` 85ms。
- 对方的回应到来: 徽章 scale 0.6->1 `snappy` 一次, 无触觉。

---

## 4. 玻璃材质

kit 的玻璃是 Haze (`kit/Glass.kt` 的 `Modifier.glass`, 背景源 `glassBackdrop`)。玻璃的出现是 "材质凝结", 不是透明度弹出 (对应 Liquid Glass 的 `.materialize`)。

### 4.1 材质出现与消失

| 层 | 进场 | 退场 |
|---|---|---|
| 模糊半径 | 0 -> 目标 (如 24dp), `gentle` (dampingRatio 1, 不过冲) | 目标 -> 0, 160ms easeOut, 在内容消失之后开始 |
| 底色/色调 alpha | 0 -> 目标 (白 7% 等), 与模糊同步 | 与模糊同步 |
| 高光边与镜面高光 | alpha 0->1, 延后 60ms, `fadeIn` | 最先消失, 60ms |
| 内容 (文字, 图标) | alpha 0->1, 延后 40ms, `fadeInFast` | 最先消失, 85ms |
| 外形 | scale 0.96->1 `snappy`, 起点 = 锚点 (按钮/触发处) | scale ->0.98 `smooth` |

- 禁止: 整层 `alpha(0->1)` 而模糊一开始就是满值 (一块灰雾 "啪" 地出现); 禁止模糊过冲。
- 实现: kit 给 `Modifier.glass(..., progress: () -> Float)` (0..1), 内部用它插值 blurRadius, tint alpha, 高光 alpha; 调用方只驱动一个 `Animatable`。每帧改模糊半径会让 Haze 重算, 一屏同时做模糊渐变的玻璃不超过 2 个; 列表里的玻璃件 (行图标块) 不做材质渐入, 只做普通淡入。
- API 31 以下 (Haze 退化为半透明 scrim): 只做 alpha + 缩放。
- 减弱模式: 模糊直接取终值, 只做整体 `fadeIn` (HIG: 避免动画进出模糊)。
- 背后压暗 (sheet, 长按菜单): 背景模糊 0->8dp + 暗化 0->20% 用 `gentle`; 退场 125ms easeOut。

### 4.2 胶囊之间的变形

用于: 回到底部 (圆 -> 胶囊), 提示胶囊替换, 标签栏选中胶囊, 搜索按钮展开成搜索框, 工具条按钮展开成一排按钮。

- 一个玻璃, 一个形状: 变形期间只画一个玻璃外框, 它的 bounds 与圆角连续插值; 不要两块玻璃一淡一现 (Apple: 同一容器内用 `glassEffectID` 变形, 否则就是各自淡入淡出)。
- 尺寸/位置: `smooth`; 用户点击触发的展开用 `bouncy`; 圆角半径始终 = 高度/2 (胶囊), 用连续曲率圆角 (kit `Squircle`)。
- 内容: 旧内容 `fadeOut` 85ms, 新内容 `fadeIn(tween(150, delayMillis = 50))`; 内容不随外框缩放 (避免文字被拉伸), 用 `Modifier.skipToLookaheadSize()` 或居中裁切。
- Compose 路线: `SharedTransitionLayout` + `Modifier.sharedBounds(state, scope, resizeMode = ResizeMode.RemeasureToBounds)` 跨组件变形, 玻璃修饰写在 sharedBounds 之后 (玻璃画在动画中的 bounds 上); 同组件内变形直接 `animateContentSize` / `Animatable<Rect>`; 需要提前知道终态尺寸时用 `LookaheadScope` + `Modifier.animateBounds`。
- 融合 (两块玻璃靠近时像水滴连成一块): Compose 没有现成实现, 第一版不做, 用 "变形期间画一个包住两者的胶囊" 近似; 不要用两个 blur 叠出灰边。
- 标签栏选中胶囊: 左右两条边各一个 `Animatable`, 朝移动方向的前沿先走 (`snappy`), 后沿晚 30ms 跟上 (`snappy`), 所以中途胶囊被拉长, 到位带 bounce 0.15 的回弹; 减弱模式直接 `crossfade` 到新位置。

---

## 5. 评审清单

每个新界面或改动, 评审时逐条过:

1. 这个动效有目的吗 (空间关系, 状态, 反馈, 防突变)? 每天上百次的操作没有额外动画?
2. 用的是 §1 的 token 吗? 有没有新写的 `tween(数字)`, `FastOutSlowInEasing`, 魔法数字?
3. 位置/尺寸用弹簧, 透明度/颜色/模糊用不过冲的曲线? alpha 没挂在 `snappy` / `bouncy` 上?
4. 起点对吗: 弹层从触发点, 气泡从尾角, 只有 Dialog 从中心?
5. 退场比进场快 (约 70%)? 进场 < 300ms (页面, sheet, 抽屉 < 500ms; 材质 `gentle` 600ms 例外)?
6. 没有从 scale(0) 出现? 没有 ease-in?
7. 能打断吗: 快速连点, 动画中途反向, 状态中途翻转 (§3.0), 都是平滑转向, 没有排队和跳帧?
8. 手势: 跟手阶段无动画, 松手继承速度?
9. 列表增删重排有 `animateItem`, key 稳定, 本地行 -> 服务端行不跳?
10. 状态切换 (发送中/已发送/思考中/工具) 是原位替换, 没有 "先消失再出现" 的两段跳?
11. 转圈遵守 200ms 延迟 + 300ms 最短显示? 骨架同尺寸?
12. 玻璃: 模糊渐入而不是 alpha 弹出? 变形时只有一块玻璃?
13. 减弱动态效果: 系统 "移除动画" 下终态可读; App 开关下无回弹, 无位移, 无循环, 无模糊动画?
14. 循环动画在不可见时停 (离屏, App 后台), 一屏不超过 2 个循环? 循环错相用 `StartOffset`?
15. 真机 (中低端机) 60fps, 动画值在 `graphicsLayer {}` lambda 里读, 不触发整页重组?
16. 和 iOS 对照录屏比过一次吗?

---

## 6. 现有代码的缺口 (2026-12-02 工作区, `grep -rnE "animate[A-Z]|AnimatedVisibility|AnimatedContent|Crossfade|tween\(|spring|infiniteRepeatable"` 约 78 处)

### 6.1 现有动画清单

| 位置 | 现在做法 | 问题 |
|---|---|---|
| `kit/HxUiTokens.kt` `Duration` (150/250/500), `Easing` (out, inOut, spring) | 时长 + 三条贝塞尔 | 与 `kit/Spec.kt` 的 `AioaMotion` 是两套, ease-out 也是两条 ((0.22, 1, 0.36, 1) 与 (0.23, 1, 0.32, 1), `README.md` 令牌表写前者); `Easing.spring` 是 (0.34, 1.56, 0.64, 1) 的假回弹贝塞尔, 不保速度 |
| `kit/Spec.kt` `AioaMotion` (按下 120, 状态 180, 浮层 240, 退场 70%, 按下 0.97, 转圈延迟) | 注释写 "不用回弹" | 方向与本规范 (弹簧为主) 冲突, 要改; 延迟转圈与退场 70% 规则保留 |
| `kit/Springs.kt` | §1.2 的六个弹簧, 数值一致; 用在 `Sheet` `Alert` `Capsule` `TextButton` | `bouncy` 注释写 "发送, 计数", 与 §1.2 的用途不符; 没有淡入 token 与减弱开关 |
| `kit/KitFeedback.kt` (原 `Capsule.kt`, #549) | 进场 `snappy` + 自底部 slideIn + `fadeIn`, 退场 `fadeOut` | 已按 §2 提示胶囊 |
| `kit/Alert.kt` | 进出都 `Springs.snappy`, alpha 取同一个弹簧值再截断 | alpha 挂在会过冲的弹簧上 (§1.3 禁止); 退场应 `smooth` + `fadeOut` |
| `kit/Sheet.kt` | 进场 `page`, 退场与回弹 `snappy` | 退场应 `page` (或带手势速度); 未松手前的回弹用 `snappy` 可以 |
| `kit/HomeShell.kt` `DRAWER_SPRING` (0.92 / 520) | 抽屉开合用弹簧 | 私有常量, 约 response 0.28s; 换成 `page`; 菜单箭头/显隐用 `tween(MENU_ENTER_MS = 160, FastOutSlowInEasing)` |
| `ui/chat/ChatMotion.kt` `sendIn()` | `tween(240, FastOutSlowInEasing)`, alpha 0->1, 上移固定 48px, scale 0.92 | px 不随密度; 不是弹簧; 从 alpha 0 起, 像浮现而非从输入栏升起; 距离写死而不是实测 |
| `ui/chat/ChatMotion.kt` `NewMessagesChip` | 直接 `if` 显示, 实心主色 + 阴影 | 无进出动画, 计数变化不动, 非玻璃; 见 3.10 |
| `ui/ChatThread.kt` | `animateItem()` 默认参数; 来消息在底部时 `animateScrollToItem(0)`; 本地行状态文字 "发送中" / "上传中 N%" / "发送失败, 点击重发" | 状态立即显示 (没有 200ms 延迟); 状态文字切换无动画; 失败无图标无抖动; 本地行 -> 服务端行 key 同为 `c<cid>` 但 `contentType` 取行的类, 子树重建, 状态行会突然消失; 已贴底时还额外 `animateScrollToItem` |
| `ui/ChatBubble.kt` 高亮 `animateColorAsState` 默认 | 颜色过渡 | 应走 `color` token |
| `ui/chat/ChatPresence.kt`, `ChatRoomBar.kt`, `bus/BusRows.kt` | "X 正在输入…" 文字替换副标题/预览, 按 `until` 过期 | 无线程内打字气泡; 文字直接替换无 `crossfade`; 没有 300ms 延迟与 1000ms 最短显示 |
| `ui/cloudagent/CaAvatar.kt` | 转圈 900ms 一圈; 环 2600ms; bob 单程 950ms (来回 1.9s); 三点单程 550ms, `tween(delayMillis = i * 150)` | `infiniteRepeatable(tween)` 魔法数字; 转圈与 kit `Spinner` (800ms) 不一致; bob 持续摆动, 列表里多头像同时晃; 三点的延迟写在 tween 里, 每圈都加, 三个点周期不同会逐渐错乱 (应 `StartOffset`); 不受减弱模式控制 |
| `ui/cloudagent/CaMessages.kt`, `CaChatParts.kt` | 工具卡状态标签 "执行中/完成/出错", "正在工作中…" 文字, `FailedNote` | 全部直接替换无过渡; 无流式光标; 错误条无进场; 状态不是单一胶囊而是散落文字; `CaThread.typing()` 为空 |
| `kit/Card.kt` 按下 | `tween(AioaMotion.PRESS_MS, easeOut)` scale 0.97 | 应为 `press` 弹簧 |
| `kit/Card.kt` 数字 `AnimatedContent` | 整串上滑 + 淡入 200/150 | 整串而不是按位; 不分增减方向; 不是弹簧 |
| `kit/Card.kt` `Skeleton` | alpha 0.4<->1, 单程 700ms (一圈 1.4s) | 骨架 -> 内容无 `crossfade`; 无 200ms 延迟; 不走 token |
| `kit/HomeBlocks.kt` 开关 | 轨道色 + 拇指 `tween(AioaMotion.STATE_MS)` | 拇指应 `snappy` 带微回弹, 应可拖 |
| `kit/HomeSidebar.kt`, `ui/GithubFold.kt` | 箭头旋转 tween / 默认, `AnimatedVisibility` 默认 expand+fade | 默认参数各处不一; 改 `smooth` + chevron `snappy` |
| `kit/AnimatedItems.kt`, `ui/hxoa/Hxoa.kt` (`tween(FADE_MS, index * STAGGER_MS)`) | 进场 expand + fade / 错峰淡入上移 | 错峰无上限; 应 30ms x 最多 6 |
| `ui/feed/FeedCard.kt`, `ui/todo/TodoBoard.kt`, `ui/chat/MailDetail.kt` 等 | `animateContentSize()` 默认 | 改 `smooth` token |
| `ui/settings/MeHost.kt`, `ui/chat/MailView.kt` | 推入: `slideIn/Out + fade`, `tween(SLIDE_MS)` (240 / 260) | 只有这两处有页面推入动画; 不是弹簧; 无返回手势跟手 |
| `ui/Shell.kt` | `when (tab)` 直接切换; `BackHandler` 返回 | 标签切换和页面栈都没有转场; 不支持预测返回 |
| `kit/GhCharts.kt`, `kit/HomeCharts.kt`, `kit/Chart.kt`, `kit/RadialCharts.kt` | 描线 tween + FastOutSlowIn; 光点/脉冲 (如 `LiveDot` 1400ms) 无限循环 | 循环不受减弱模式; 描线应 `gentle`; 一屏多个脉冲同时跑 |
| `ui/MessageBanner.kt` | `slideInVertically + fadeIn` 默认, Material `Surface` 阴影 6dp | 无上滑关闭手势; 非玻璃; 同会话新消息会重新进场 |
| `ui/SpaceManage.kt` | 已换成 kit `kitToast` (#549) | - |
| material3 `AlertDialog` (51 处) / `ModalBottomSheet` (1) / `DropdownMenu` (6), 共 33 个文件 | Material 默认动效 | 动效不是本规范的; 按 `android-components.md` §5 换成 kit 弹层; 菜单起点不在触发点 |
| `ui/chat/MailList.kt`, `ui/ChatGroupList.kt` | Material `PullToRefreshBox` | 指示器是 Material 圆; 列表不随手下移 |
| `kit/Glass.kt` | `Modifier.glass(state, radius, weight, tint)` 静态 | 没有进度参数, 玻璃只能整体 alpha 出现; 没有变形能力 |
| 全仓 | 0 处读 `ANIMATOR_DURATION_SCALE` 或减弱设置 | 无减弱动态效果支持; 无限循环在系统关动画时行为未验证 |

### 6.2 落地顺序建议

1. kit: `Springs` 之外补淡入/颜色/循环 token 与 `LocalHxReduceMotion`, 把 `HxUiTokens.Duration/Easing` 与 `AioaMotion` 收进同一处 (旧名保留为过渡别名); 修 `Capsule` `Alert` `Sheet` 的偏差 (§6.1); `Glass` 加 `progress`。
2. 聊天线程: `sendIn` 改实测距离 + 弹簧; 状态行组件 (3.2); 打字气泡 (3.6); 回到底部玻璃按钮 (3.10)。
3. Agent: 单一状态胶囊 + 流式光标 + 工具卡过渡 (3.7); 去掉头像 bob, 三点改 `StartOffset`。
4. 弹层: dialog / menu 换 kit 件, 逐步替换 Material 默认。
5. 页面栈与标签: Shell 层转场 + 预测返回。
6. 图表与骨架: 循环受减弱开关控制, 骨架延迟与 `crossfade`。

---

## 待定 (需要主人决定)

1. `android-components.md` §4 (按下 120ms 不回弹, 发送/切页不加动画) 与本规范冲突: 是否以本规范为准并同步改那份与 `Spec.kt` 注释。
2. token 的家: 继续用 `Springs` + 新增一个淡入对象, 还是按原计划合并为一个 `HxMotion`; `README.md` 令牌表的动效一行 (150/250/500, ease-out (0.22, 1, 0.36, 1)) 跟着改成哪套。
3. 已送达/已读, 编辑, 表情回应三项要协议支持, 是否排进协议计划; 不排就从本规范删掉 3.2 后两行与 3.4, 3.11。
4. 列表里多个工作中的 Agent 头像环同时转, 是否计入 "一屏不超过 2 个循环"; 若计入, 列表行改静止环, 只在标题栏转。
5. App 内 "减少动态效果" 开关是否要做 (只靠系统 "移除动画" 也可以, 但系统开关会关掉全部动画而不是降级)。
