# 元素生命周期动效 (Presence): 出现, 更新, 定位, 消失, 驻扎

> 状态: 设计稿 (2026-12-02), 未落代码。与 `motion.md` 的关系: 那份给 token 与逐场景数值 (权威), 本文给 "每类元素在生命周期每个阶段用哪个预设", 一套 Kotlin API, 以及插件 / Agent 经协议驱动动效的白名单。本文不新定数值; 标 "提议值" 的是 `motion.md` 里还没有的, 评审通过后先写进 `motion.md` 与 kit token, 再落代码。关联 `hx-ktui.md` (件), `layouts.md` (骨架), `visual-principles.md`, `protocol/README.md` 与 `protocol/src/v1/`; 协议缺口与 `../product/ia.md` §6 (G 项) 和 §7 (D 项) 对齐, 那边已有的决定本文不重复开。

## 1. 模型

每个元素的动效按五个阶段定义, 每个阶段再按 "谁触发" (cause) 选预设。

| 阶段 | 定义 | 什么时候算 | 什么时候不算 |
| --- | --- | --- | --- |
| 1 出现 APPEAR | 元素在本屏第一次出现, 且它是 "新的" | 实时新增 (收到, 发送, 插件刷新多了一行), 弹层打开, 首次进屏的卡片 (错峰) | 缓存秒出的首帧, 滚动回到视野, 翻页 / 补拉的一批 (只最后一条算), 从后台回来 |
| 2 更新 UPDATE | 已在屏上的元素内容变了 | 值, 文本, 状态, 尺寸, 追加 (流式) | 只是重组 (值没变) |
| 3 定位 LOCATE | 用户或系统要 "带人看它" | 点引用, 搜索结果, 通知深链 (`NavTarget` 带 `seq`), 跳到 @我 / 未读, 插件或 Agent 请求 (`focus`, 见 §4) | 元素自己出现 (那是 APPEAR) |
| 4 消失 EXIT | 元素离开 | 用户删除, 远端删除, 撤回, 到期, 被后继替换 (打字泡 -> 气泡) | 滚出视野, 页面整体离开 (随页面走) |
| 5 驻扎 RESIDENT | 在屏上时自己会不会动 | 循环: 打字点, 转圈, 流式光标, 思考光带, 骨架 | 默认一律静止 |

cause 四种: `User` (本人亲手), `Remote` (服务端推来的别人的变化), `System` (本机状态: 网络, 到期, 补拉), `External` (插件 / Agent 经协议请求, 只能请求意图, 见 §4)。同一阶段按 cause 可以不同, 如列表行删除: User 用 `X.shrink`, Remote 用 `X.fade` (`motion.md` §2)。

### 1.1 更新: 瞬时还是带效果

按顺序判断, 先命中先用:

1. 首帧, 缓存, 批量补拉, 视野外的变化 -> `U.instant` (回到视野时不补播)。
2. 变化频率超过 1 次/秒 (`motion.md` §2 数字变化) 或由键盘逐字驱动 (搜索过滤) -> `U.instant`。
3. 纯装饰性刷新 ("3 分钟前" 走秒, 时钟) -> `U.instant`。
4. 状态语义变化 (发送中 -> 已发送, 思考 -> 工具, 正常 -> 出错) -> 带效果, 原位替换, 不两段跳 (`motion.md` §5 第 10 条)。
5. 视野内的远端值变化 -> 带效果 (眼睛要知道 "变了"), 数字 `U.roll`, 文本 `U.fade`。
6. 减弱动态效果打开 -> 预设的减弱形 (§3.4)。

### 1.2 驻扎预算

一屏同时最多 2 个非静止驻扎 (`motion.md` §5 第 14 条); 离屏或 App 后台即停; 超出预算的按优先级降为 `R.still`: 正在用户焦点处的 (输入中, 当前回复) > 线程内 > 列表行 > 装饰。转圈 (`R.spin`) 与列表头像环是否计入见 `motion.md` 待定 4, 本文跟随。

## 2. 预设与分类表

### 2.1 预设 (引用 `motion.md` token; 那边没有的标 "提议值" 或 "本文 (提议)")

出现 `A.*`

| 预设 | 内容 | 出处 |
| --- | --- | --- |
| `A.none` | 直接出现 | §1 "不算" 的情形, 随容器 |
| `A.fade` / `A.fadeM` | alpha `fadeInFast` 120 / `fadeIn` 180 | §1.3 |
| `A.pop(s, origin)` | scale s->1 `snappy` + `fadeInFast`; s 只取 0.9 (芯片, 菜单) / 0.6 (角标, 失败点); `bouncy` 仅限 §1.2 列出场景 | §2 芯片, 角标 |
| `A.rise(d)` | translateY d->0 `smooth` + `fadeIn`; d = 8 (空态, 小件) / 12 (卡片) | §2 卡片, 空状态 |
| `A.grow(f)` | `expandVertically(smooth)` + f; f 缺省 `fadeInFast` (状态行, 输入框错误文字), 工具卡与错误条用 `A.grow(fadeIn)` | §3.2 状态行, §2 输入框, §3.7 工具卡 / 错误条 |
| `A.insert` | `animateItem(fadeIn 180, placement smooth)` + 项内 scale 0.98->1 `snappy` | §2 列表插入 |
| `A.bubble` | scale 0.92->1 `snappy` 起点尾角 + translateY 8dp `smooth` + `fadeInFast`; 替换打字泡时 scale 0.85->1, 无位移 | §3.3, §3.6 被替换 |
| `A.send` | 从输入框文字处升起 (实测距离) | §3.1 |
| `A.typing` | 300ms 门槛后 scale 0.6->1 `snappy` 起点 (0, 1) | §3.6 |
| `A.overlay(kind)` | kind = sheet / dialog / menu / capsule / banner / page, 各按 §2 对应行 | §2 |
| `A.glass` | 材质凝结 (模糊 `gentle`, 内容延后 40ms, 外形 0.96->1) | §4.1 |
| `A.draw` | 0 -> 值 `gentle`, 延迟 100ms | §2 进度, §1.2 图表描线 |
| `A.image` | 占位 -> alpha `fadeIn`, 不缩放; 缓存命中 `A.none` | §2 图片 |
| `A.skeleton` | 等待 200ms 后才出骨架, 内容到达 `crossfade` | §2 骨架 |
| `+stagger` | 修饰: 30ms x 前 6 项, 只在首次进屏 | §1.3 |

更新 `U.*`

| 预设 | 内容 | 出处 |
| --- | --- | --- |
| `U.instant` | 直接换 | §1.1 |
| `U.fade` | `crossfade` 200 (`AnimatedContent`) | §1.3 |
| `U.swap` | 旧上移 6dp + `fadeOut`, 新自下 6dp + `fadeIn`, 位移 `snappy`; 每个状态至少停 400ms, 积压只显示最后一个 + 计数 | §3.7 |
| `U.roll` | 按位滚动, 增大向上, `snappy`, 宽度 `animateContentSize(snappy)` | §2 数字变化 |
| `U.tint` | `color` 180 | §1.3 |
| `U.resize(s)` | `animateContentSize`; s = `smooth` (卡, 气泡, 弹层) / `snappy` (角标, 胶囊) | §2 |
| `U.value` | 进度 / 图表值 `smooth`, 不重描 | §2 进度 |
| `U.receipt` | 旧字 scale 1->0.96 出 85ms, 新字 0.96->1 `snappy` + `fadeIn`, 起点行尾 | §3.2 |
| `U.stream` | 50ms 合批, 末块 alpha 120ms, 增高 > 2 行才 `smooth` | §3.7 |
| `U.morph` | 单块玻璃 bounds 与圆角连续插值, 内容 85 出 / 150 + 50 入 | §4.2 |
| `U.recall` | 原位换成系统行: 旧 ->0.96 + `fadeOut`, 新 `fadeIn`, `SizeTransform(smooth)` | §3.5 |

定位 `L.*` (三步: 展开容器 -> 滚动 -> 强调)

| 预设 | 内容 | 出处 |
| --- | --- | --- |
| `L.reveal` | 先让目标可见: 切到所在标签, 展开所在折叠段 / 树节点, 列表未加载就按页加载 (现有 `ChatGroups.jumpTo` 的做法) | 本文 |
| `L.scroll` | 距离 < 3 屏 `animateScrollToItem`; 更远先 `scrollToItem` 到离目标一屏处再动画滚完; 目标停在可视区约 1/3 高处 (提议值), 可视区按 `contentPadding` 扣掉玻璃顶栏与输入栏 (`layouts.md` §2.5) | §3.10 的距离规则 |
| `E.flash` | 所在行底色 主色 12% `color` 入, 停留, `color` 出; 总长沿用现有 `ChatThread.kt` `HIGHLIGHT_MS` 1600 (提议值, 写进 `motion.md`); 现 `ChatBubble.kt` `HIGHLIGHT_ALPHA` 0.18 改为 §3.4 的 12% | §3.4 编辑高亮 |
| `E.ring` | 卡片 / 瓷砖: 主色描边 alpha `color` 入出, 时长同 `E.flash`; 不缩放卡片 | 本文 (提议) |
| `E.bump` | 小件一次 scale 1->1.2->1, 两段 `snappy` | §3.8 上线点 |
| `E.none` | 只滚动不强调 | 本文 |

消失 `X.*`

| 预设 | 内容 | 出处 |
| --- | --- | --- |
| `X.none` | 随容器 / 离屏 | - |
| `X.fade` | `fadeOut` (85 配 fadeInFast, 125 配 fadeIn) | §1.3 |
| `X.shrink` | 两段删除: scale ->0.96 + alpha ->0 (120ms) 后再删数据, 其余 placement `smooth` 补位 | §2 列表, §3.5 |
| `X.pop(s)` | scale ->s `snappy` + `fadeOut` 85 | §2 芯片, 角标 |
| `X.collapse` | `shrinkVertically(smooth)` (胶囊用 `shrinkHorizontally`) + `fadeOut` | §3.2, §3.7 |
| `X.typing` | scale ->0.8 `smooth` + `fadeOut` 120 | §3.6 |
| `X.handoff` | 被后继同帧替换, 自己 `fadeOut` 85, 不让列表回落 | §3.6 被替换 |
| `X.dismiss` | 手势跟手, 松手继承速度 | §2 sheet, 横幅, 胶囊 |
| `X.expire(ms)` | 到期自动退场 (胶囊 2s / 长文 3.5s, 横幅 4s) | §2 |
| `X.overlay(kind)` | 各弹层退场行 | §2 |

驻扎 `R.*`: `R.still` (默认), `R.breathe` (打字点, §3.6), `R.spin` (800 / 不确定进度 1400 / 头像环 2600), `R.cursor` (流式光标 1000 跳变), `R.sheen` (思考光带 1600 + 间隔 600), `R.skeleton` (alpha 0.5<->1, 1200)。kit `LiveDot` 现在是 1400ms 光晕脉冲, 改为 `R.still` 的 "实心点 + 静止光圈" (`android-components.md` §4 不用脉冲圆点, `motion.md` §3.8 不持续脉冲)。

### 2.2 元素 x 阶段

格内写 "User / Remote" 时两个 cause 不同; 只写一个即都用它。

| 元素 | 1 出现 | 2 更新 | 3 定位 | 4 消失 | 5 驻扎 |
| --- | --- | --- | --- | --- | --- |
| 文本 (标题, 说明) | `A.none` | 语义替换 `U.fade`, 其余 `U.instant` | 强调所在容器 | `X.none` | still |
| 数字 / 主数字 | `A.none` (首值直接出) | `U.roll` (> 1/s 时 `U.instant`) | 所在卡 `E.ring` | `X.none` | still |
| 角标 / 计数 | `A.pop(0.6, 中心)` | `U.roll` + `U.resize(snappy)`; 99+ 不滚 | `E.bump` | `X.pop(0.6)`; 打开会话时延到返回列表再播 | still |
| 标签 / 芯片 / 徽章 | `A.pop(0.9)` | 选中 `U.tint`, 文字 `U.fade` | `E.bump` | `X.pop(0.9)` | still |
| 头像 | `A.image` | 换图 `U.fade`; 离线 alpha `U.tint` | `E.bump` | `X.none` | still; Agent 工作中 `R.spin` 环 2600 (`KitWorkingRing`, 环色只取令牌 info / chart-4 / chart-3, 大头像带三个跳点, 减弱动效时环静止), 不做 bob |
| 在线点 | `A.none` (首屏直接是当前态) | `U.tint`; 标题栏里另加一次 `E.bump`, 3s 内反复只变色 | - | `X.none` | still |
| 列表行 (`KitRow`, 会话行, 设置行) | `A.insert`; 首进屏 `A.none` | 次行 / 值 `U.fade` / `U.roll`, 高度 `U.resize` | `E.flash` | User `X.shrink` / Remote `X.fade` / 滑删 `X.dismiss` | still |
| 会话行预览 | 随行 | 新预览 `U.fade`; 正在输入 `U.fade` 成强调色 "正在输入…" | 随行 | 随行 | still |
| 消息气泡 (我方) | `A.send` | 编辑 (若开放, `ia.md` D7) `U.fade` + `U.resize`; 撤回 `U.recall`; 合并尾巴圆角 `smooth` | `E.flash` | User `X.shrink`; 多选同时退场不错峰 | still |
| 消息气泡 (对方) | 在底部 `A.bubble`; 不在底部 `A.none` + 回到底部计数 | 同上 | `E.flash` | Remote 删除 `X.fade` / 撤回 `U.recall` | still |
| 气泡内引用块 | 随气泡 | 原消息撤回 -> "原消息已撤回" `U.fade` | 点它 = 定位原消息 (`L.reveal` 翻页) | 随气泡 | still |
| 回执状态行 | `A.grow`, 200ms 内回执则不出现 | `U.receipt`; 连跳多级直接到最新 | - | `X.collapse` (移到新的最后一条, 同帧) | 发送中: 延迟转圈 |
| 失败标记 "!" | `A.pop(0.6, bouncy)` + 气泡错误抖动 (仅刚发的) | 重发 `U.fade` 成转圈 | - | `X.fade` | still |
| 打字泡 | `A.typing` (300ms 门槛, 最少留 1000ms) | - (多人也只一个泡) | - | `X.typing`; 被真气泡替换 `X.handoff` | `R.breathe` |
| Agent 状态胶囊 | `A.pop(0.9, 起点左)` | `U.swap` (400ms 最短, 积压合并 + 计数); 出错打断一切 | 定位到所属回复 `E.flash` | 首段正文到达 `X.handoff`; 完成 `X.collapse` (横向) | 思考中 `R.sheen` |
| 流式正文 | 首段 `A.fadeM` (胶囊同时 `X.handoff`) | `U.stream`; 代码块闭合后原位 `U.fade` 成富文本 | `E.flash` | `X.none` | `R.cursor`, 完成时光标 `X.fade` 125 |
| 工具调用卡 | `A.grow(fadeIn)` | 标签 `U.tint`, 转圈 -> 勾 `U.fade` + 勾 `A.pop(0.6, bouncy)`, 折叠 `U.resize` | `E.flash` | `X.collapse` | 执行中 `R.spin` (延迟转圈) |
| Agent 错误条 | `A.grow(fadeIn)`, 不抖 | 重试 `U.fade` 回状态胶囊 | - | `X.collapse` | still |
| 审批卡 (`TaskCard` 选项, Agent GUI 权限请求) | `A.grow` | 已处理 -> 结果行 `U.fade` (按下处理方 by) | `E.ring` | 别处已处理: `U.fade` 成结果, 不直接消失 | still |
| Agent 间消息 (A -> B) | 同对方气泡 | 同上 | `E.flash` | 同上 | still |
| 被替代 / 被浓缩的原消息 (`ia.md` G2, G4) | 随气泡 | 原位 `U.fade` 成 "已被新版本替代" 或折叠行 (`ia.md` D6), 高度 `U.resize` | 点它 = 定位新版本 (`L.reveal` + `E.flash`) | 随气泡 | still |
| 摘要卡 (日报 / 周报 / report) | `A.rise(12)` | 重新生成 `U.fade` | `E.ring` | `X.fade` | still |
| 提示胶囊 (`kitToast`, #549) | `A.overlay(capsule)` | 新替旧 `U.morph`, 不排队 | - | `X.expire` / `X.dismiss` | still |
| 横幅 (应用内通知) | `A.overlay(banner)` + `A.glass` | 同会话新消息 `U.fade`, 不重新进场 | - | `X.dismiss` / `X.expire` | still |
| Sheet | `A.overlay(sheet)` | 档位与内容高度 `U.resize(smooth)` | 内部元素各自 | `X.overlay(sheet)` / `X.dismiss` | still |
| 对话框 (`AlertDialog`) | `A.overlay(dialog)` (唯一中心起点) | `U.fade` + `U.resize` | - | `X.overlay(dialog)` | still |
| 菜单 / 长按菜单 | `A.overlay(menu)` 起点触发角, 项不错峰 | 子菜单 `U.fade` + 外壳 `U.resize` | - | `X.overlay(menu)` | still |
| 卡片 / 瓷砖 | 首进屏 `A.rise(12)` `+stagger`; 后来新增 `A.fadeM` | 内容 `U.fade`, 展开 `U.resize`, chevron `snappy` | `E.ring` | `X.fade` | still |
| 图表 | `A.draw` | `U.value` (不重描); 换时间范围 `U.fade` | 所在卡 `E.ring` | `X.fade` | still (`LiveDot` 也静止) |
| 进度条 / 环 | `A.draw` | `U.value` | 所在卡 `E.ring` | `X.fade` | 不确定进度 `R.spin` 1400 |
| 图片 | `A.image` | `U.fade` | `E.ring` | `X.none` | still |
| 骨架 | `A.skeleton` | - | - | 内容到达 `X.handoff` (`crossfade`, 同尺寸) | `R.skeleton` |
| 空状态 | `A.rise(8)`, 文字晚 40ms | - | - | `X.fade`, 列表按 `A.insert` 进 | still |
| 回到底部按钮 | `A.pop(0.9, 底部中心)` + 上移 12dp | 圆 -> 胶囊 `U.morph`, 计数 `U.roll` | - | `X.pop` | still |
| 表情回应徽章 (待协议) | 自己选: 飞入 `bouncy`; 对方: `A.pop(0.6)` | 计数 `U.roll` | `E.bump` | `X.pop(0.6)` | still |
| 输入栏上方引用 / 编辑条 | `A.grow` | `U.fade` | 编辑中被编辑气泡 `E.flash` 保持 (不自动退) | `X.collapse` | still |
| 插件视图节点 | 按映射到的 Kit 件取上面同类行; 无 `id` 的节点只用 `A.none` / `U.fade` | 刷新按 id 对比 (§4.3) | 按件 | 按件 | 插件不能开驻扎 |
| 页面 | `A.overlay(page)` | 大标题 -> 小标题 `U.fade` + 4dp | - | `X.overlay(page)`, 预测返回跟手 | - |

## 3. Kotlin API (kit 新文件 `Presence.kt`, 与 `Motion.kt` 同目录; 文档示意)

### 3.1 规格与预设

```kotlin
enum class Cause { User, Remote, System, External }

sealed interface Appear {
    data object None : Appear
    data class Fade(val medium: Boolean = false) : Appear
    data class Pop(val from: Float = 0.9f, val origin: TransformOrigin = TransformOrigin.Center, val bouncy: Boolean = false) : Appear
    data class Rise(val dy: Dp = 12.dp) : Appear
    data object Grow : Appear
    data object Insert : Appear
    data class Bubble(val mine: Boolean) : Appear
    data object Draw : Appear
    data object Image : Appear
    // Send, Typing, Overlay(kind), Glass 由对应件自己实现, 规格里只记名字, 便于表驱动与审计
    data class Owned(val name: String) : Appear
}
sealed interface Update { /* Instant Fade Swap(minHoldMs = 400) Roll Tint Resize(snappy) Value Receipt Stream Morph Recall */ }
enum class Emphasis { None, Flash, Ring, Bump }
data class Locate(val emphasis: Emphasis = Emphasis.Flash, val scroll: Boolean = true)
sealed interface Exit { /* None Fade Shrink Pop(to) Collapse(horizontal) Typing Handoff Dismiss Expire(ms) Owned(name) */ }
enum class Resident { Still, Breathe, Spin, Cursor, Sheen, Skeleton }

@Immutable
data class PresenceSpec(
    val appear: Appear,
    val update: Update,
    val locate: Locate,
    val exit: Exit,
    val resident: Resident = Resident.Still,
    val remote: PresenceSpec? = null, // Remote / External 触发时的变体, 空 = 同一套
) {
    fun of(cause: Cause): PresenceSpec = if (cause == Cause.User || cause == Cause.System) this else remote ?: this
}

object Presence { // §2.2 每行一个, 页面只挑名字, 不拼参数
    val Row = PresenceSpec(Appear.Insert, Update.Fade, Locate(Emphasis.Flash), Exit.Shrink,
        remote = PresenceSpec(Appear.Insert, Update.Fade, Locate(Emphasis.Flash), Exit.Fade))
    val Badge = PresenceSpec(Appear.Pop(0.6f), Update.Roll, Locate(Emphasis.Bump), Exit.Pop(0.6f))
    val Tile = PresenceSpec(Appear.Rise(12.dp), Update.Fade, Locate(Emphasis.Ring), Exit.Fade)
    val Typing = PresenceSpec(Appear.Owned("typing"), Update.Instant, Locate(Emphasis.None, scroll = false), Exit.Typing, Resident.Breathe)
    // Text Number Chip Avatar Bubble(mine) Receipt AgentCapsule StreamText ToolCall Summary Chart Progress Image ...
}
```

`Presence.Row` 等预设名对应 §2.2 的行; 同一元素在不同页面不另起参数。规格只是数据: 画廊 "动效" 页遍历 `Presence` 的全部预设出对照表, 单测断言每个预设在减弱模式下的解析结果 (§3.4), 评审只看名字。

### 3.2 每屏一个控制器

```kotlin
@Immutable data class PresenceKey(val scope: String, val id: String) // "msg:<channel>" + seq, "row:<plugin>/<view>" + rowId, "tile" + itemId

@Stable
class PresenceController internal constructor(private val scope: CoroutineScope, private val reduce: () -> ReduceMotion) {
    private val seen = LruSet<PresenceKey>(4096)              // 活在屏级, 不随 Lazy 项销毁丢失
    private val emphasis = mutableStateMapOf<PresenceKey, Emphasis>()
    private val exiting = mutableStateMapOf<PresenceKey, Exit>()
    private val locators = mutableMapOf<String, Locator>()   // 按 key.scope 注册, 一个列表一个
    internal val budget = MotionBudget(loops = 2, bouncy = 1)
    var userBusyUntil by mutableLongStateOf(0L); internal set  // 最近一次触摸 / 滚动 + 3s (提议值)

    fun isNew(key: PresenceKey): Boolean = key !in seen && entered
    fun batch(keys: Iterable<PresenceKey>) { seen += keys }   // 补拉, 翻页: 只记已见, 不动画
    fun emphasisOf(key: PresenceKey): Emphasis? = emphasis[key]

    suspend fun locate(key: PresenceKey, cause: Cause = Cause.User, how: Locate? = null): LocateResult {
        if (cause == Cause.External && now() < userBusyUntil) return LocateResult.Deferred // 不抢用户的手
        val target = locators[key.scope]?.reveal(key) ?: return LocateResult.NotFound      // L.reveal: 切标签, 展开, 翻页
        cancelCurrentLocate()                                                               // 新目标顶掉旧的, 旧强调 85ms 淡出
        if (how?.scroll != false) target.bringIntoView(reduce().jump)                       // L.scroll; 减弱模式直接跳
        flash(key, how?.emphasis ?: Emphasis.Flash)                                         // 停留后自动清除
        return LocateResult.Done
    }
    fun emphasize(key: PresenceKey, e: Emphasis) = flash(key, e)
    suspend fun exit(key: PresenceKey, cause: Cause) { /* 标记 exiting, 等对应 Exit 的感知时长, 调用方再删数据 */ }
}

fun interface Locator { suspend fun reveal(key: PresenceKey): Revealed? }
sealed interface Revealed {
    suspend fun bringIntoView(jump: Boolean)
    class Lazy(val state: LazyListState, val index: Int) : Revealed       // 项可能还没组合, 只能按 index 滚
    class Composed(val requester: BringIntoViewRequester) : Revealed      // 普通 Column / 卡片里
}
enum class LocateResult { Done, NotFound, Deferred, Denied }

val LocalPresence = staticCompositionLocalOf<PresenceController?> { null }
@Composable fun rememberPresenceController(): PresenceController // 每个导航条目一个, 读 LocalHxReduceMotion
```

- 示意里的 `LruSet`, `MotionBudget`, `now()`, `entered`, `cancelCurrentLocate`, `flash` 是要自建的内部件, 不是 Compose API。`isNew` 读到 true 的同时把 key 记为已见, 同一 key 只播一次出现。
- 控制器随导航条目重建 (旋转, 进程恢复) 时 "已见" 清空; 重建后首帧前对可见项 `batch()`, 不会重播出现。
- 用户手势打断程序滚动不用自己写: `LazyListState` 的滚动带 `MutatePriority`, 用户拖动 (`UserInput`) 会取消进行中的 `animateScrollToItem`; 控制器只需在 `isScrollInProgress` 由用户触发时刷新 `userBusyUntil`。

### 3.3 元素侧

```kotlin
// 非懒加载: 出现 (isNew 时), 强调, 驻扎预算, 并注册 BringIntoViewRequester 作为定位器
// 实现: ModifierNodeElement + Modifier.Node (LayoutModifierNode 用 placeWithLayer 读 Animatable 的 scale / alpha / 位移,
// CompositionLocalConsumerModifierNode 用 currentValueOf(LocalPresence) 取控制器, onAttach 里在 coroutineScope 启动入场);
// 定位器可在链上拼 Modifier.bringIntoViewRequester, 不必在 Node 里自己实现
fun Modifier.presence(key: PresenceKey, spec: PresenceSpec, cause: Cause = Cause.Remote): Modifier

// 条件显示的元素 (状态行, 错误条, 胶囊): 用 spec.appear / spec.exit 生成 EnterTransition / ExitTransition
@Composable fun PresenceVisibility(visible: Boolean, key: PresenceKey, spec: PresenceSpec, content: @Composable () -> Unit)

// 内容更新: Update.Instant 直接画; 其余映射到 AnimatedContent / animate*AsState; 视野外 (未组合) 自然是 instant
@Composable fun <T> PresenceContent(value: T, spec: PresenceSpec, content: @Composable (T) -> Unit)

// 懒列表: 统一出口, 页面不再直接写 animateItem()
fun LazyItemScope.presenceItem(key: PresenceKey, spec: PresenceSpec): Modifier =
    Modifier.animateItem(fadeInSpec = /* 由 spec.appear 定 */, placementSpec = /* smooth, 带 IntOffset.VisibilityThreshold */, fadeOutSpec = /* 由 spec.exit 定 */)
        .presence(key, spec)
```

`animateItem` 的三个参数都是 `FiniteAnimationSpec?`, 传 null 即关掉该项。`HxMotion.smooth(threshold)` 带可选 `visibilityThreshold`, 给 placement 用时传上 (`motion.md` §1.2 自建 spring 规则)。

### 3.4 减弱动态效果

经 `LocalHxReduceMotion` (`motion.md` §1.4) 解析, 两档:
- 系统 "移除动画": Compose 动画自动跳终态; 控制器额外保证: `E.flash` / `E.ring` 仍按停留时长显示 (颜色态不是动画, 信息不能丢), 循环全部停为静止终态。
- App 开关: 按下表降级; 表里没列的预设保留结构, 但其中的弹簧一律 bounce 归 0 (`snappy` / `bouncy` -> `smooth`, `motion.md` §1.4)。

| 预设 | 减弱形 |
| --- | --- |
| `A.pop` `A.rise` `A.bubble` `A.send` `A.typing` `A.insert` 的缩放位移 | 只留 alpha (`A.fade` / `A.fadeM`) |
| `A.glass` | 模糊直接取终值, 整体 `fadeIn` |
| `A.draw` | 直接画终值, `fadeIn` |
| `U.roll` `U.swap` `U.receipt` `U.morph` | `U.fade` |
| `U.resize` | 尺寸直接跳 |
| `L.scroll` | `scrollToItem` 直接跳 |
| `E.bump` | `E.flash` |
| `X.shrink` `X.pop` `X.typing` | `X.fade` |
| 错误抖动 | 红色描边 + 文字 |
| `R.*` | `R.still` 的静止形: 三点 alpha 0.6, 光标常亮, 无光带, 骨架静止, 头像环静止; 只有等待转圈 (`Spinner` 800) 照转 |
| 不确定进度 (`R.spin` 1400) | 静止 + 文字 (`motion.md` §2 进度条) |

### 3.5 打断规则

统一原则 (`motion.md` §1.2): 以当前值与速度转向, 不排队; 下表补阶段之间的优先级, 高的打断低的: EXIT > LOCATE > UPDATE > APPEAR; RESIDENT 不打断别人。

| 进行中 | 新来 | 处理 |
| --- | --- | --- |
| 出现 | 消失 | 原地反向 (`AnimatedVisibility` 同一个 state); 列表项走消失本身的规则 |
| 出现 | 更新 | 内容立即换, 外框入场继续, 不重播出现 |
| 出现 | 定位 | 入场不重播; 强调在入场的感知时长到点时开始 (不等弹簧停) |
| 更新 | 更新 | 转向最新值; `U.swap` 遵守 400ms 最短停留, 积压合并 |
| 定位 | 定位 (新目标) | 取消旧滚动, 旧强调 `X.fade` 85ms, 去新目标 |
| 定位 | 用户触摸 / 滚动 | 立即停止程序滚动, 强调保留到期; 用户手势永远赢 |
| 任意 | 消失 | 强调与驻扎立即停, 播消失; 消失中来的更新丢弃 |
| 撤回替换中 (`U.recall`) | 删除 | 直接走删除 (`motion.md` §3.0) |
| 用户删除 (`X.shrink`, 120ms) | 任何 | 不可打断, 播完再删数据 (`motion.md` §3.0) |
| 可见性型消失 (`X.typing`, `X.collapse`, `X.pop`) | 同 key 又出现 (对方又开始输入) | 原地反向回显示, 不重播出现 |
| 本地行 | 服务端行 (同 `c<cid>`) | key 与 `contentType` 都不变, 不算出现 (`motion.md` §3.2) |

### 3.6 懒列表的限制与对策

| 限制 (Compose `animateItem`) | 对策 |
| --- | --- |
| 只管 alpha 与 placement, 不能缩放 / 位移 / 定起点 | 项内另用 `Animatable` (`graphicsLayer`), 首次组合时 `isNew(key)` 才播 |
| 项滚出即销毁, 项内状态丢失 | "已见", 强调, 正在退场都存在控制器里, 项重组时读回 |
| 移除只能淡出, 且只对可见区内被删的项 | User 删除走 `X.shrink` 两段: `controller.exit(key)` 播完再删数据; Remote 删除用 `fadeOutSpec` |
| `contentType` 变化会重建子树 | 本地行与服务端行用同一 `contentType` 与同一组件 |
| 首次布局是否给初始项播淡入, 各版本行为要实测 | 不依赖它: 首帧前 `batch()` 把初始 key 全记为已见 |
| 定位的目标可能还没加载 / 没组合 | 列表的 `Locator` 负责翻页 (沿用 `ChatGroups.jumpTo` 逻辑, 最多 N 页) 并返回 index; 强调读控制器, 项后组合也能亮 |
| 一次来很多 (回前台补拉, 翻页) | `batch()` 全记已见, 只对最后一条做出现 (`motion.md` §3.3) |
| `reverseLayout` 下在 index 0 插入 | placement 自然上推; 已贴底时不再额外 `animateScrollToItem` (现代码要去掉) |
| 首进屏错峰 | 控制器记 `entered`, 首帧可见项 index < 6 才错峰, 之后的进入都不错峰 |

## 4. 外部驱动 (插件, Agent)

### 4.1 原则

1. 外部只能表达意图, 不能指定动画: 没有弹簧名, 时长, 循环, 抖动, 触觉, 声音。客户端按元素类别把意图映射成 §2 的预设。
2. 只能降, 不能升: 任何来源都可以要 "安静" (不播出现); 想更醒目只能走 `focus` 与插件自己视图里的 `flash`, 都受下表限频; 消息信封上不能要强调 (否则任何发消息的来源都能让自己的消息闪)。
3. 定位只是请求: 目标不在当前页时绝不自动跳页, 只出一个带 "查看" 的提示胶囊; 在当前页但用户 3s 内碰过屏 (提议值) 也一样; 用户点了才按 `Cause.User` 定位。
4. 两道闸: 服务端解析时裁剪与限频 (不合法字段丢掉, 同 `parseNavTarget` 风格), 来源身份 (`from`) 由服务端按调用的 key 填, 不信请求体; 客户端控制器再按预算与用户设置兜底。服务端闸省流量与防刷, 客户端闸是安全边界。
5. `quiet` 只管界面动效与触觉; 通知, 未读, "需要我" 仍由规则引擎按 `priority` / `severity` 决定, 外部改不了。

### 4.2 白名单

按 `positioning.md` §2 的三类插件: 看类只能动自己的视图; 输出类只能让自己的消息安静; 自动化类 (Agent) 多一个 `focus` 与执行状态。

| 意图 | 取值 | 谁能发 | 映射 | 限制 |
| --- | --- | --- | --- | --- |
| `quiet` | `true` | 任何来源 (信封 `ui`, `PluginView`) | 出现 `A.none`, 不触觉, 更新 `U.instant` | 无 |
| `flash` | 视图里的 id 列表 | 看类插件, 只在自己视图的 `ViewReply` 里 (用户刚点了它的动作) | 按元素类别取 `E.flash` 或 `E.ring` | 每次回复最多 3 个 id; 同一 id 10s 内只亮一次 (提议值) |
| `focus` | `NavTarget` (+ `item`) | 自动化插件的 Agent, 定时巡群的群密钥, 云 Agent | §4.1 第 3 条 | 见下 |
| 执行状态 | §4.3 e 的枚举 | 定时巡群的群密钥 | Agent 状态胶囊 `U.swap` | 状态变化每 key 每群最多 1 次 / 400ms (对齐 `U.swap` 最短停留), 同状态续期最多 1 次 / `TYPING_THROTTLE_MS`, 过期 `TYPING_TTL_MS` |

`focus` 的限制:
- 目标只允许 `to: "chat"` 与 `to: "plugin"`; `url` 与 `agent-gui` 一律拒 (外部不能替用户打开网页或会话)。
- `chat`: 来源 key 能读该群 (`reads` 或群成员), 收件人必须是该群成员; `plugin`: 只能是来源自己的插件 id。
- 频率: 每来源每收件人 1 次 / 10s, 每收件人所有来源合计 1 次 / 3s (都是提议值); 超出直接丢, 回 429。
- 用户可在插件详情 / Agent 资料页关 "允许请求定位"; 关了服务端直接拒。

不在表里的一律忽略, 包括未知值; 客户端不认识的字段不报错 (旧客户端兼容)。

### 4.3 协议增补 (提议, 全部可选字段)

帧名沿用现有小写下划线 (`agent_active`, `chat_read`), 路径常量放 `paths.ts` 或所属模块 (同 `presence.ts` 里的 `PATH_CHAT_TYPING`)。

a) 信封提示 (`event.ts` `Common`): 只有安静, 不给强调。

```ts
export type UiHint = { quiet?: true };
// Common 增加: ui?: UiHint   解析: parseUiHint 只留白名单内的值
```

b) 定位帧 (`frames.ts`), 由 `POST /api/v1/focus` 产生, 服务端按 §4.2 校验后只推给收件人的前台连接:

```ts
export const PATH_FOCUS = `${API_V1}/focus`;
export type FocusRequest = { user: string; target: NavTarget; emphasis?: "flash" | "ring" | "none"; reason?: string };
export type FocusFrame = { t: "focus"; target: NavTarget; emphasis?: "flash" | "ring" | "none"; from: SourceRef; reason?: string; ts: number }; // from 由服务端填
export const FOCUS_REASON_MAX = 60;      // 纯文本, 提示胶囊里显示 "<来源>: <reason> · 查看"
export const FOCUS_MIN_INTERVAL_MS = 10_000;
export const FOCUS_USER_MIN_INTERVAL_MS = 3_000;
```

c) 跳转目标细化 (`nav.ts`): `{ to: "plugin"; plugin; path?; item?: string }`, `item` 是视图里行 / 树节点 / 标签 / 带 id 的 section 的 id, 长度同 `NAV_SEG_MAX`; `chat` 已有 `seq`, 不变。`navHref` 的 Web 形如 `.../plugins/<id>/<path>?item=<id>`。与 `ia.md` G9 的 `ctx` (从消息带上下文打开插件) 是两件事, 可以并存。

d) 插件视图 (`plugin-view.ts`):
- `section` 增加可选 `id` (现在行, 树节点, 标签, 表单有 id, section 没有); 没有 id 的节点刷新时只做 `U.fade` / `U.instant`, 不做出现与消失。
- `PluginView` 增加 `quiet?: true` (整页刷新一律瞬时, 适合高频轮询)。
- `ViewReply` 增加 `focus?: string` (动作完成后定位到新加的那行) 与 `flash?: string[]` (最多 3 个 id)。
- 刷新对比规则 (客户端): 按 id 对比前后两版, 新 id `A.insert`, 没了的 id Remote `X.fade`, 同 id 的 `value` 数字变化 `U.roll`, 其它字段变化 `U.fade`, `tone` 变化 `U.tint`; 首次渲染不对比。`refresh.everySec` 下限本就是 `MIN_VIEW_POLL_S` (5)。

e) 群里的 Agent 执行状态 (`presence.ts`, 即 `ia.md` G7): 不另起推送帧, 在现有 `PresenceFrame` 上加一组 `working`, 让 §2.2 的状态胶囊不只服务云 Agent; 群关了 "正在输入" (`hideTyping`) 时一并不推。

```ts
export const AGENT_STATES = ["thinking", "reading", "tool", "writing", "error"] as const;
export type WorkingEntry = PresenceEntry & { state: (typeof AGENT_STATES)[number]; step?: string };
// PresenceFrame 增加: working?: WorkingEntry[]   (结束 = 从 working 里消失, 或正文消息到达)
export type AgentStateFrame = { t: "agent_state"; channel: string; state: (typeof AGENT_STATES)[number]; step?: string }; // Agent -> 服务端, 同 TypingFrame 的路
export const PATH_CHAT_AGENT_STATE = `${API_V1}/chats/{channel}/agent-state`;
export const AGENT_STEP_MAX = 60;
export const AGENT_STATE_MIN_INTERVAL_MS = 400; // 提议值
```

f) 他人已读 (`chat-ext.ts`, 即 `ia.md` G8): `{ t: "chat_read_by"; channel; reads: Record<string, number> }` (id -> 已读 seq), 只发给本群成员, 合并节流; 现有 `chat_read` 只同步本人设备 (`server/src/chat-sync.ts`), 不够画 "已读" 与 "3 人已读"。公开范围跟 `ia.md` D10 (建议只公开 Agent 已读, 即 `handled` 游标)。

g) 编辑 / 替代 (`ia.md` G2, D7), 群消息流式 (`ia.md` G12) 跟 `ia.md` 的决定走, 不在本文第一批。

每项落地按仓库惯例: 先改 `protocol/src/v1/` 与解析函数和单测, 同 PR 在 `client-caps.ts` 登记起始构建号, `docs/api/*.md` 与插件 skill 同步。

## 5. 消息与系统控件完整性 (对照 2026-12-02 工作区)

共 28 项; "缺" 的协议项各自指向 §4.3 或 `ia.md` 的 G / D 编号。 现状: 表情回应已落地 (#999, 协议 `protocol/src/v1/reaction.ts`, 帧 `reaction`); `Capsule` 已删, 提示走 `kitToast` (#549); 下表其余行仍是当时快照, 以代码为准。

| 控件 | 协议 | 安卓现状 | 呈现预设 | 缺口 / 提议 |
| --- | --- | --- | --- | --- |
| 发送 / 回执 (`sent`) | 有 (`cid`, `sent` 帧) | 本地行状态文字直接显示 | `A.send`, 状态行 `A.grow` + `U.receipt` | 200ms 延迟, 状态行组件, `sendIn` 改弹簧 (`motion.md` §6.1) |
| 失败 / 重发 | 有 (`err`, 本地重试) | "发送失败, 点击重发" 文字 | "!" `A.pop(0.6, bouncy)` + 抖动 | 图标, 抖动, 重发转圈 |
| 送达 / 已读 (他人, Agent) | 缺 (`chat_read` 只同步本人; Agent `handled` 只在服务端) | 无 | `U.receipt` | §4.3 f; 范围跟 `ia.md` D10 |
| 正在输入 | 有 (`presence` / `typing`, `until`) | 标题栏与列表预览文字, 无线程内泡 | `Presence.Typing` | 线程内打字泡, 300 / 1000ms 门槛 |
| 正在监听 (Agent) | 有 (`presence` 帧的 `listening`) | 标题副标题文字 (输入优先于监听) | 副标题 `U.fade` | 加 `crossfade` |
| 在线 / 离线 | 有 (`online`) | `chat/MemberPresence.kt` | 在线点行 | 变色动画, 首屏不播 |
| Agent 活跃 | 有 (`agent_active`, 只推主人) | `ChatDirectory.setAgentActive` 只改内存 | 头像 `U.tint` | 无 |
| 表情回应 | 缺 | 无 | 表情徽章行 | 协议与 UI 都缺 (`motion.md` 待定 3) |
| 引用回复 | 有 (`reply: MsgRef`) | 有, 点引用 `ChatGroups.jumpTo` 翻页定位 + 底色高亮 1600ms | 引用块行, `L.reveal` + `E.flash` | 定位改走控制器; 高亮 alpha 0.18 -> 12% |
| 编辑 / 替代 | 缺 (`ia.md` G2) | 无 | 替代: 原消息行 "被替代"; 编辑: 气泡 `U.fade` + "已编辑" | `ia.md` D7 (建议只做替代) |
| 撤回 / 删除 | 有 (`deleted`, `DELETE_MODES` recall / delete 墓碑) | 菜单有撤回 / 删除, `ChatThread.kt` 默认 `animateItem()` | `U.recall`, `X.shrink` / `X.fade` | 两段删除, 撤回原位替换 |
| 置顶消息 | 缺 (只有群置顶 `ChatMeta.pinned`, 群公告 `notice`) | 群置顶与公告条有 | 公告条 `A.grow`; 点置顶 = 定位 | 消息级置顶是否要做见待定 |
| @提醒 | 有 (`mentions`, `all`, `agent:`) | 输入候选, 列表 "[有人@我]" | 角标行 | 缺 "跳到 @我" 定位 (`L.reveal` 翻页 + `E.flash`) |
| 未读 / 跳到未读 | 有 (`ChatMeta.read`) | 计数, 回到底部计数 | 角标, 回到底部按钮行 | 缺 "从上次读到处继续" 分隔与定位 |
| 话题 / 线程 | 缺 (`ia.md` G6) | 无 | 不做时由引用块 + 定位覆盖 | `ia.md` D4 (建议先不做) |
| 转发 / 合并转发 | 有 (`fwd`, `bundle`) | 有 | 气泡行; 合并卡点开 = 页面 | 无 |
| 收藏 / 精选 (收录到日报) | 有 (`PATH_FAVORITES`, `ChatMeta.digest`) | 有, 长按菜单 "收藏" "精选" | 成功 `kitToast` | 无 |
| 多选 | 本地 | 有 | 选中 `U.tint`, 批量 `X.shrink` 不错峰 | 无 |
| 附件上传 | 有 (`files.ts`) | "上传中 N%" 文字 | 气泡内进度环 `U.value` | 换环, 不闪百分比 |
| 流式回复 | 云 Agent 有 (`CloudAgentStream.kt`); 群消息缺 (`ia.md` G12) | 云 Agent 有 live 块, 无光标 | `U.stream` + `R.cursor` | 群里的 Agent 流式跟 `ia.md` G12 |
| 工具调用 | 云 Agent 有 (`CaBlock.Tool` 状态); Agent GUI 有 (ACP, 安卓未接) | 状态标签直接换 | 工具卡行 | 过渡与单一状态胶囊 (`motion.md` §3.7) |
| Agent 状态 | 云 Agent 有; 群里的 Agent 只有 typing / listening (`ia.md` G7) | Web 已改 `KitWorkingRing`, 无 bob (#581); 安卓 `CaAvatar` 环 + bob | 状态胶囊行 | §4.3 e; 去掉 bob |
| 审批 | 有 (任务 `UserAction`; Agent GUI `perm_req` / `perm_done`) | 任务: kit `TaskCard` 选项 (`AgentPage.kt`, `OverviewV2.kt`); Agent GUI 审批安卓未接 | 审批卡行 | 别处已处理时原位变结果 |
| Agent 间 | 编排有 (`AgOrchChild`, #192); 群里 `mentions: agent:` | 无专门呈现 | 同对方气泡 + "A -> B" 头 | 头部样式 (`hx-ktui.md` Orchestra 系列) |
| 摘要 / 报告 | 有 (`kind: report`, `digest` 日 / 周) | 周报对话框, HTML 卡 | 摘要卡行 | 摘要卡件 (数据卡规范) |
| 通知横幅 | 规则引擎决定 | `MessageBanner` | 横幅行 | 上滑关闭, 玻璃, 不重进场 |
| 系统提示 | 插件 `ViewReply.toast` | 插件视图里显示成行内 `ErrorNote` (`pview/PvState.kt`, 成功提示也是它); 其余处 kit `kitToast` | 提示胶囊行 | `toast` 改走 `Capsule`, 出错才用行内条; 动作键 (撤销) 见 `hx-ktui.md` 待定 3 |
| 外部定位 | 缺 | 无 (`NavTarget` 只有会话 `seq`) | §4 | §4.3 b c d |

## 6. 落地顺序

1. kit `Presence.kt` (与 `motion.md` 待定 2 的 token 归属一起定, 不另开一处): `PresenceSpec` + `Presence` 预设 + 控制器 (已见, 强调, 预算, 减弱解析), 先接 `LocalHxReduceMotion`; 画廊 "动效" 页列全部预设, 桌面单测断言减弱形。
2. 聊天线程接入: `presenceItem` 替换 `animateItem()`, 引用跳转改 `controller.locate`, 两段删除, 打字泡, 状态行。
3. Agent: 状态胶囊, 工具卡, 流式光标 (云 Agent 先行), 再按 §4.3 e 接群里的 Agent。
4. 插件视图: 按 id 对比刷新, `section.id`, `ViewReply.focus/flash`, 然后 `FocusFrame` 与 `NavTarget.item`。
5. 棘轮: `tools/check-kit.ts` 安卓规则加 "页面里直接写 `animateItem()` / `AnimatedVisibility` 默认参数" 计数, 只减不增。

## 待定 (需要主人决定)

| 编号 | 问题 | 选项 | 建议 |
| --- | --- | --- | --- |
| P1 | 定位强调的样子 | A 行 `E.flash` 主色 12% 底 1600ms + 卡片 `E.ring` 描边; B 行卡都用底色; C 维持现在的 18% | A: 12% 与 `motion.md` §3.4 一致, 卡片上底色会盖住数据, 描边更干净; 定之前画廊出暗色对照截图 |
| P2 | Agent / 插件请求定位 (`focus`) 的默认行为 | A 只提示 (胶囊 + 查看), 点了才滚; B 当前页内且用户 3s 没碰屏时直接滚 | A: 用户的手永远优先, B 留作 Agent 资料页里的逐个开关 |
| P3 | §4.3 协议增补怎么分批 | A a c d (只改协议与客户端) 进 #230, b e f (要动服务端推送与权限) 另开 issue; B 全进 #230 | A: #230 是主题与动效, 服务端推送与他人已读另起更好评审; e f 还要等 `ia.md` G7 G8 与 D10 |
| P4 | 消息级置顶 | A 不做, 群公告 (`notice`) 覆盖 "置顶一条重要消息"; B 做, 消息加 `pinned`, 会话顶部置顶条点开 = 定位 | A: 总线以消息流为主, 公告已能承载; 不做就删 §5 该行 |

编辑 / 替代, 线程, 群消息流式, 他人已读范围分别跟 `ia.md` D7, D4, G12, D10, 不在这里重复; `motion.md` 待定 2 到 5 (token 归属, 协议排期, 头像环计入预算, App 内减弱开关) 本文跟随。
