// HX-UI: 无对应件。琉璃聊天气泡 (qqnt-liuli-theme assets/bubbles.css §9 §18, renderer/index.js 分组与 llAnimateEnter, renderer/color-roles.js, assets/markdown.css): 连发分组, 圆角加尾巴, 两种气泡色, 级联入场。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Dp
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.materialkolor.palettes.CorePalette

/** 一条在连发组里的位置 (bubbles.css §9 data-liuli-g): 名字只在组首与单条, 头像与尾巴只在组尾与单条。 */
enum class ChatGroup {
    Single, First, Mid, Last;

    val showsName: Boolean get() = this == Single || this == First
    val showsAvatar: Boolean get() = this == Single || this == Last
}

/** 时间分隔: 插件给了就照写 ("" 不画), 否则第一条与隔 5 分钟以上的那条出 time。 */
fun chatDividers(msgs: List<ChatMsg>): List<String?> = msgs.mapIndexed { i, m ->
    val auto = i == 0 || minutesOf(m.time) - minutesOf(msgs[i - 1].time) >= TIME_GAP_MIN
    m.divider ?: m.time.takeIf { auto }
}

/**
 * 分组 (index.js groupMessages): 相邻两条同一发言方才连成组; 系统行与中间有分隔行的断开。
 * 前后都连 = Mid, 只连后 = First, 只连前 = Last, 都不连 = Single。
 */
fun chatGroups(msgs: List<ChatMsg>, dividers: List<String?> = chatDividers(msgs)): List<ChatGroup> {
    fun joins(i: Int): Boolean {
        if (i <= 0 || i >= msgs.size) return false
        val a = msgs[i - 1]
        val b = msgs[i]
        return !a.notice && !b.notice && dividers[i].isNullOrEmpty() && a.who.id == b.who.id
    }
    return msgs.indices.map { i ->
        val prev = joins(i)
        val next = joins(i + 1)
        when {
            prev && next -> ChatGroup.Mid
            prev -> ChatGroup.Last
            next -> ChatGroup.First
            else -> ChatGroup.Single
        }
    }
}

private const val TIME_GAP_MIN = 5

private fun minutesOf(t: String): Int = t.split(":").let { (it.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (it.getOrNull(1)?.toIntOrNull() ?: 0) }

/** 气泡尺寸 (bubbles.css §1 §4 §18, CSS px 按 dp)。 */
object LiuliBubble {
    val radius = 16.dp
    val joined = 6.dp
    val padH = 13.dp
    val padV = 8.dp
    // 组间 margin-top 8px, 组内两条各 1px 上下内边距
    val groupGap = 8.dp
    val rowGap = 2.dp
    // §2 名字行: 12px / 500 / 行高 16, 下边距 3; 身份标签高 15, 内边距 0 5, 圆角 4, 字 10
    const val NAME_SP = 12
    val nameGap = 3.dp
    val tagHeight = 15.dp
    val tagPad = 5.dp
    val tagRadius = 4.dp
    const val TAG_SP = 10
    // §18 尾巴: 10 x 17 的 SVG, 外面 9 是尾巴, 里面 1 压进气泡
    const val TAIL_W = 10f
    const val TAIL_H = 17f
    const val TAIL_OUT = 9f
    // 对方: 深色亚克力 0.86, 不模糊 (§18 气泡去掉 backdrop-filter)
    const val OTHER_ALPHA = 0.86f
    // box-shadow 0 1px 2px shadow 0.16
    val shadow = Shadow(2.dp, Color.Black.copy(alpha = 0.16f), offset = DpOffset(0.dp, 1.dp))
}

private val TAIL = androidx.compose.ui.graphics.vector.PathParser().parsePathString("M10 0V17H1Q0 17 .8 16.4C5.3 15.8 8.5 12.1 9 8V0Z")

/** 四角半径, 顺序 左上 右上 右下 左下 (§18 表)。 */
private fun corners(g: ChatGroup, mine: Boolean): List<Float> {
    val r = LiuliBubble.radius.value
    val j = LiuliBubble.joined.value
    val other = when (g) {
        ChatGroup.First -> listOf(r, r, r, j)
        ChatGroup.Mid -> listOf(j, r, r, j)
        ChatGroup.Last -> listOf(j, r, r, 0f)
        ChatGroup.Single -> listOf(r, r, r, 0f)
    }
    // 自己的气泡左右镜像
    return if (mine) listOf(other[1], other[0], other[3], other[2]) else other
}

/** 气泡外形: 按组位置的圆角, 组尾与单条在底部靠头像一侧接一条 TG 尾巴 (与圆角合成一条路径, 半透明底不会叠出一道线)。 */
class LiuliBubbleShape(private val group: ChatGroup, private val mine: Boolean) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val k = density.density
        val (tl, tr, br, bl) = corners(group, mine).map { it * k }
        val body = Path().apply {
            addRoundRect(RoundRect(0f, 0f, size.width, size.height, CornerRadius(tl), CornerRadius(tr), CornerRadius(br), CornerRadius(bl)))
        }
        if (!group.showsAvatar) return Outline.Generic(body)
        val tail = TAIL.toPath()
        val m = androidx.compose.ui.graphics.Matrix()
        val top = size.height - LiuliBubble.TAIL_H * k
        if (mine) {
            m.translate(size.width - 1f * k + LiuliBubble.TAIL_W * k, top)
            m.scale(-k, k)
        } else {
            m.translate(-LiuliBubble.TAIL_OUT * k, top)
            m.scale(k, k)
        }
        tail.transform(m)
        return Outline.Generic(Path.combine(PathOperation.Union, body, tail))
    }
}

/** 只要圆角不要尾巴的外形, 用来裁内容。 */
class LiuliBubbleClip(private val group: ChatGroup, private val mine: Boolean) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val (tl, tr, br, bl) = corners(group, mine).map { it * density.density }
        return Outline.Rounded(RoundRect(0f, 0f, size.width, size.height, CornerRadius(tl), CornerRadius(tr), CornerRadius(br), CornerRadius(bl)))
    }
}

/**
 * 聊天的一套颜色。对方 = 中性玻璃 (color-roles.js others 默认 surface); 自己 = 反相角色 (self inverse: 另一明暗的 primaryContainer 与 onPrimaryContainer, 链接取 tertiary),
 * 深色里就是浅底深字; 名字 = 第三色 (markdown.css); @我 = tertiaryContainer 底 + onTertiaryContainer 字; 身份标签 = surface-high 底 + 玻璃字。
 */
@Immutable
data class LiuliChatColors(
    val selfBg: Color,
    val selfFg: Color,
    val selfLink: Color,
    val otherBg: Color,
    val otherFg: Color,
    val link: Color,
    val name: Color,
    val atMeBg: Color,
    val atMeFg: Color,
    val tagBg: Color,
    val tagFg: Color,
    val tint: Color,
)

// liuli.css 亮色 --ll-acrylic 221,229,237
private val LIGHT_ACRYLIC = Color(0xFFDDE5ED)

/** 从当前主色重建 M3 色调行 (CorePalette 只取色相与彩度, 主色 tone 80 与源色同色相)。 */
@Composable
fun liuliChatColors(): LiuliChatColors {
    val c = Aioa.colors
    val dark = Aioa.tokens.dark
    return remember(c.accent, c.acrylic, c.text, c.tertiary, dark) {
        val core = CorePalette.of(c.accent.toArgb())
        fun tone(p: com.materialkolor.palettes.TonalPalette, t: Int) = Color(p.tone(t))
        // 反相: 深色时取亮色方案的 container (tone 90 / 10, 链接 tertiary 40), 亮色反之
        val selfBg = tone(core.a1, if (dark) 90 else 30)
        val selfFg = tone(core.a1, if (dark) 10 else 90)
        val selfLink = tone(core.a3, if (dark) 40 else 80)
        LiuliChatColors(
            selfBg = selfBg, selfFg = selfFg, selfLink = selfLink,
            otherBg = (if (dark) c.acrylic else LIGHT_ACRYLIC).copy(alpha = LiuliBubble.OTHER_ALPHA), otherFg = c.text,
            link = c.accent, name = c.tertiary,
            atMeBg = tone(core.a3, if (dark) 30 else 90), atMeFg = tone(core.a3, if (dark) 90 else 10),
            tagBg = if (dark) c.acrylic else LIGHT_ACRYLIC, tagFg = c.text,
            // liuli.css --ll-tint-rgb: 深色 255,255,255, 亮色取玻璃字色
            tint = if (dark) Color.White else c.text,
        )
    }
}

/**
 * 聊天用到的动效值 (motion.css: --ll-ease, --ll-ease-spring, --ll-dur-fast, --ll-dur, §3 按压)。
 * 首页分支另有一份动效令牌, 合并后换成同一份。
 */
object ChatMotionSpec {
    val ease = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
    val spring = CubicBezierEasing(0.3f, 1.35f, 0.45f, 1f)
    // CSS 关键字 ease
    val cssEase = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)
    const val FAST_MS = 140
    const val DUR_MS = 220
    const val PRESS_IN_MS = 80
    const val PRESS_OUT_MS = 180
    const val PRESS_SCALE = 0.9f
}

/** 减少动画时直接落到终态。 */
@Composable
fun <T> chatSpec(spec: FiniteAnimationSpec<T>): FiniteAnimationSpec<T> = if (LocalReduceMotion.current) snap() else spec

/** 按压回弹 (motion.css §3): 按下 80ms 缩到 0.9, 松开 180ms spring 回来。 */
fun Modifier.chatPress(onClick: () -> Unit): Modifier = composed {
    var pressed by remember { mutableStateOf(false) }
    val spec = if (pressed) tween<Float>(ChatMotionSpec.PRESS_IN_MS, easing = ChatMotionSpec.cssEase) else tween(ChatMotionSpec.PRESS_OUT_MS, easing = ChatMotionSpec.spring)
    val scale by animateFloatAsState(if (pressed) ChatMotionSpec.PRESS_SCALE else 1f, chatSpec(spec), label = "press")
    graphicsLayer { scaleX = scale; scaleY = scale }
        .pointerInput(onClick) { detectTapGestures(onPress = { pressed = true; tryAwaitRelease(); pressed = false }, onTap = { onClick() }) }
}

// CSS blur(σ) 是标准差; Compose / Skia 的模糊半径 r 换成 σ = 0.57735 r + 0.5
private const val SIGMA_SCALE = 0.57735f
private const val SIGMA_BIAS = 0.5f

/** CSS `blur(px)` 对应的模糊半径。 */
fun chatBlur(px: Float): Dp = ((px - SIGMA_BIAS) / SIGMA_SCALE).dp

/** 消息入场 (index.js llAnimateEnter + markdown.css ll-msg-enter)。 */
object LiuliMsgMotion {
    const val ENTER_MS = 260
    const val STEP_MS = 28
    // 一次最多 14 条 (LL_ENTER_MAX)
    const val MAX = 14
    const val SCALE = 0.98f
    val DROP = 10.dp
}

/**
 * 级联入场: index = 从最新一条往上数第几条 (越靠下越先出来), 晚 index x 28ms, 260ms 从下 10px 缩 0.98 浮入;
 * 缩放原点钉在头像那一侧的下角 (对方左下, 自己右下)。index 为 null 时不动 (翻历史出现的行)。
 */
fun Modifier.liuliMsgEnter(index: Int?, mine: Boolean): Modifier = composed {
    val still = LocalReduceMotion.current || LocalChatMotion.current == ChatMotion.Off
    // 只看首次组合时的序号: 之后列表重组会把它清成 null (播过了), 正在播的不能因此跳到终态
    val play = remember { index != null && index < LiuliMsgMotion.MAX && !still }
    val delay = remember { (index ?: 0) * LiuliMsgMotion.STEP_MS }
    val p = remember { Animatable(if (play) 0f else 1f) }
    LaunchedEffect(Unit) {
        if (play) p.animateTo(1f, tween(LiuliMsgMotion.ENTER_MS, delayMillis = delay, easing = ChatMotionSpec.ease))
    }
    if (!play) Modifier else Modifier.graphicsLayer {
        val k = p.value
        alpha = k
        val s = LiuliMsgMotion.SCALE + (1f - LiuliMsgMotion.SCALE) * k
        scaleX = s
        scaleY = s
        translationY = (1f - k) * LiuliMsgMotion.DROP.toPx()
        transformOrigin = if (mine) TransformOrigin(1f, 1f) else TransformOrigin(0f, 1f)
    }
}
