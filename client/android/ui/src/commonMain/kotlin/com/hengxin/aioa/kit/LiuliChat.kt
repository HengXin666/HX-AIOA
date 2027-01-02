// HX-UI: 无对应件。琉璃聊天气泡 (qqnt-liuli-theme assets/bubbles.css §9 §18, renderer/index.js 分组与 llAnimateEnter, renderer/color-roles.js, assets/markdown.css): 连发分组, 圆角加尾巴, 两种气泡色, 级联入场。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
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
import com.hengxin.hxui.*
import com.materialkolor.palettes.CorePalette

/** 一条在连发组里的位置 (bubbles.css §9 data-liuli-g): 头像在上 (data-liuli-avatar-position='top', 同 QQ / 微信), 名字, 头像与尾巴都只在组首与单条。 */
enum class ChatGroup {
    Single, First, Mid, Last;

    val showsName: Boolean get() = this == Single || this == First
    val showsAvatar: Boolean get() = this == Single || this == First
}

/** 时间分隔: 插件给了就照写 ("" 不画), 否则隔 gapMin 分钟以上的那条出 time; first 为真时第一条也出 (静排法不出, #2567)。 */
fun chatDividers(msgs: List<ChatMsg>, gapMin: Int = TIME_GAP_MIN, first: Boolean = true): List<String?> = msgs.mapIndexed { i, m ->
    // 跨过零点时差值为负, 补一天再比
    val gap = (minutesOf(m.time) - minutesOf(msgs.getOrNull(i - 1)?.time ?: m.time)).let { if (it < 0) it + DAY_MIN else it }
    val auto = (i == 0 && first) || (i > 0 && gap >= gapMin)
    m.divider ?: m.time.takeIf { auto }
}

/**
 * 分组 (index.js groupMessages): 相邻两条同一发言方才连成组; 系统行, 回合卡与中间有分隔行的断开。
 * 前后都连 = Mid, 只连后 = First, 只连前 = Last, 都不连 = Single。
 */
fun chatGroups(msgs: List<ChatMsg>, dividers: List<String?> = chatDividers(msgs)): List<ChatGroup> {
    fun joins(i: Int): Boolean {
        if (i <= 0 || i >= msgs.size) return false
        val a = msgs[i - 1]
        val b = msgs[i]
        return !a.notice && !b.notice && !a.card && !b.card && !a.turn && !b.turn && dividers[i].isNullOrEmpty() && a.who.id == b.who.id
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
/** 静排法的时间分隔间隔 (#2567): 新稿 v5 一段对话里不出时间行。 */
const val STILL_GAP_MIN = 30
private const val DAY_MIN = 24 * 60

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
    // §2 名字行: 12px / 500; 在气泡外 (TIM 名称与标签置于气泡外), 下边距 4 (bubbles.css 1139-1150); 身份标签高 15, 内边距 0 5, 圆角 4, 字 10 (bubbles.css 348-360)
    const val NAME_SP = 12
    val nameGap = 4.dp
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
    // 其余身份标签: brand 18% 底 + brand 字 (bubbles.css 348-352)
    const val TAG_ALPHA = 0.18f
}

/** 群主 / 管理员标签的字样 (App 的 Who.role 照写这两个词); 分色照 lists.css 106-117。 */
const val ROLE_OWNER_LABEL = "群主"
const val ROLE_ADMIN_LABEL = "管理员"

private val TAIL = androidx.compose.ui.graphics.vector.PathParser().parsePathString("M10 0V17H1Q0 17 .8 16.4C5.3 15.8 8.5 12.1 9 8V0Z")

/** 四角半径, 顺序 左上 右上 右下 左下 (§18 表, 头像在上时 bubbles.css 1104-1115 改写: 组首与单条靠头像的上角 0 接尾巴, 组尾该角 6)。 */
private fun corners(g: ChatGroup, mine: Boolean): List<Float> {
    val r = LiuliBubble.radius.value
    val j = LiuliBubble.joined.value
    val other = when (g) {
        ChatGroup.First, ChatGroup.Single -> listOf(0f, r, r, r)
        ChatGroup.Mid -> listOf(j, r, r, j)
        ChatGroup.Last -> listOf(j, r, r, r)
    }
    // 自己的气泡左右镜像
    return if (mine) listOf(other[1], other[0], other[3], other[2]) else other
}

/** 气泡外形: 按组位置的圆角, 组首与单条在顶部靠头像一侧接一条上下翻转的 TG 尾巴 (bubbles.css 1116-1129; 与圆角合成一条路径, 半透明底不会叠出一道线)。 */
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
        // 上下翻转 (scale(x, -1)): 尖角朝上贴头像, 平边接气泡顶边
        val h = LiuliBubble.TAIL_H * k
        if (mine) {
            m.translate(size.width - 1f * k + LiuliBubble.TAIL_W * k, h)
            m.scale(-k, -k)
        } else {
            m.translate(-LiuliBubble.TAIL_OUT * k, h)
            m.scale(k, -k)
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
 * 聊天的一套颜色 (color-roles.js 默认角色)。对方 = 中性 acrylic 0.86 (others = surface); 自己 = primaryContainer + onPrimaryContainer, 链接 (@别人) 取 a3 tone 80, 跟深色气泡走, 亮暗主题同色;
 * 名字 = 第三色 (markdown.css); @我 = tertiaryContainer 底 + onTertiaryContainer 字; 身份标签: 群主 tertiaryContainer, 管理员 secondaryContainer, 其余 brand 18% 底 brand 字。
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
    val tint: Color,
) {
    /** 身份标签的底与字。 */
    @Composable
    fun tag(role: String): Pair<Color, Color> {
        val c = Aioa.colors
        return when (role) {
            ROLE_OWNER_LABEL -> c.tertiaryContainer to c.onTertiaryContainer
            ROLE_ADMIN_LABEL -> c.secondaryContainer to c.onSecondaryContainer
            else -> c.accent.copy(alpha = LiuliBubble.TAG_ALPHA) to c.accent
        }
    }
}

/** 从当前令牌取聊天配色 (只做暗色; 自己气泡的容器色从主色重建 a1 30 / 90, 有壁纸取色时与 primaryContainer 同值)。 */
@Composable
fun liuliChatColors(): LiuliChatColors {
    val c = Aioa.colors
    return remember(c) {
        val core = CorePalette.of(c.accent.toArgb())
        LiuliChatColors(
            // HX-UI-KT Ink 皮 (黑白): 自己的气泡走中性次要底, 不从白色重建色调
            selfBg = if (c.accent == HxKtSkin.Ink.brand) HxKt.self else Color(core.a1.tone(30)),
            selfFg = if (c.accent == HxKtSkin.Ink.brand) c.text else Color(core.a1.tone(90)),
            selfLink = if (c.accent == HxKtSkin.Ink.brand) c.text else Color(core.a3.tone(80)),
            otherBg = c.acrylic.copy(alpha = LiuliBubble.OTHER_ALPHA), otherFg = c.text,
            link = c.accent, name = c.tertiary,
            atMeBg = c.tertiaryContainer, atMeFg = c.onTertiaryContainer,
            // liuli.css --ll-tint-rgb: 深色 255,255,255
            tint = Color.White,
        )
    }
}


/** 一块气泡的材质: 底, 字, 链接 (@别人), 行内代码与剧透底的 tint。 */
@Immutable
data class LiuliBubbleMaterial(val bg: Color, val fg: Color, val link: Color, val tint: Color)

/**
 * 气泡材质的唯一入口, 气泡与正在输入都只从这里取。现在按壁纸取色派生 ([liuliChatColors]);
 * 琉璃控件引擎 (按控件身后的实际背景取样计算) 落地后只换这个函数。
 */
@Composable
fun liuliBubbleMaterial(mine: Boolean): LiuliBubbleMaterial {
    val c = liuliChatColors()
    return if (mine) LiuliBubbleMaterial(c.selfBg, c.selfFg, c.selfLink, c.selfFg) else LiuliBubbleMaterial(c.otherBg, c.otherFg, c.link, c.tint)
}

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
 * 缩放原点钉在头像那一侧的上角 (对方左上, 自己右上)。index 为 null 时不动 (翻历史出现的行)。
 */
fun Modifier.liuliMsgEnter(index: Int?, mine: Boolean): Modifier = composed {
    val still = LocalReduceMotion.current || LocalChatMotion.current == ChatMotion.Off
    // 只看首次组合时的序号: 之后列表重组会把它清成 null (播过了), 正在播的不能因此跳到终态
    val play = remember { index != null && index < LiuliMsgMotion.MAX && !still }
    val delay = remember { (index ?: 0) * LiuliMsgMotion.STEP_MS }
    val p = remember { Animatable(if (play) 0f else 1f) }
    LaunchedEffect(Unit) {
        if (play) p.animateTo(1f, tween(LiuliMsgMotion.ENTER_MS, delayMillis = delay, easing = LiuliMotion.ease))
    }
    if (!play) Modifier else Modifier.graphicsLayer {
        val k = p.value
        alpha = k
        val s = LiuliMsgMotion.SCALE + (1f - LiuliMsgMotion.SCALE) * k
        scaleX = s
        scaleY = s
        translationY = (1f - k) * LiuliMsgMotion.DROP.toPx()
        transformOrigin = if (mine) TransformOrigin(1f, 0f) else TransformOrigin(0f, 0f)
    }
}
