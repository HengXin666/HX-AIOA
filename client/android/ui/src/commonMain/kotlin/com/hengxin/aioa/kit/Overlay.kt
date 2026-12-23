// HX-UI: Dialog / DropdownMenu 的琉璃底座。弹出物都在另一个窗口里: 遮罩 + WindowGlass 重画壁纸作源 + 面板; 材质档只取 LiuliWeight, 这里只定哪类弹出物用哪一档。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import kotlinx.coroutines.launch

private val DIALOG_MAX = 400.dp
private val DIALOG_INSET = 24.dp
// motion.md 2 Dialog: 进场从 0.95, 退场到 0.97; 菜单退场到 0.95
private const val DIALOG_FROM = 0.95f
private const val DIALOG_TO = 0.97f
private const val MENU_OUT_SCALE = 0.95f
// layout.css 1429-1470: 弹出菜单宽 176-260, 内边距 6, 项间 2
private val MENU_MIN_W = 176.dp
private val MENU_MAX_W = 260.dp
private val MENU_PAD = 6.dp
private val MENU_GAP = 2.dp
private val MENU_EDGE = 8.dp
// 菜单项按触控规范保留 48 高 (client/android/AGENTS.md 琉璃一节), 字 15, 图标 18
private val ITEM_H = 48.dp
private val ITEM_ICON = 18.dp
private const val ITEM_SP = 15
// 菜单分隔线: layout.css 右键菜单 on-glass 8%; 暗色琉璃上 8% 看不清, 加深到 16%
private const val SEP_ALPHA = 0.08f
private const val SEP_ALPHA_DARK = 0.16f
// 菜单停用项的字色透明度
private const val DISABLED_ALPHA = 0.45f

/**
 * 每类弹出物用材质的哪一档 (theme: 对话框卡 0.9 layout.css 1853, 抽屉 / 输入 blur 40 layout.css 1308-1344,
 * 浮动胶囊 0.82 layout.css 24, 菜单与浮层 = 界面同款 layout.css 775-838)。改档只改这里, 改数值只改 Liuli.kt。
 */
object OverlayTier {
    val dialog = LiuliWeight.Dialog
    val sheet = LiuliWeight.Heavy
    val input = LiuliWeight.Heavy
    val toast = LiuliWeight.Pill
    val menu = LiuliWeight.Standard
}

/** 同一窗口里的浮层 (截图, 画廊, 浮在页面上的选择卡): 浮层投影 + 琉璃材质。 */
@Composable
fun Modifier.overlayGlass(shape: Shape, weight: LiuliWeight = OverlayTier.menu): Modifier = liuliShadow(shape, float = true).liuli(shape, weight)

/**
 * 弹层窗口里的面板: 有壁纸时材质由 [WindowGlass] 画在下面, 面板透明; 没有时深色铺同档的不透明亚克力 (Liuli.opaque),
 * 浅色不做琉璃, 铺 popover 实色加细描边 (同 HomeBlocks 的 overlaySkin; 亚克力是暗色调, 浅色的字压在上面看不清, #666)。
 */
@Composable
internal fun Modifier.overlaySkin(shape: Shape, weight: LiuliWeight): Modifier = when {
    LocalWallpaper.current != null -> clip(shape)
    !Aioa.tokens.dark -> liuliShadow(shape, float = true).clip(shape).background(Aioa.colors.popover).border(HAIRLINE, Aioa.colors.border, shape)
    else -> liuliShadow(shape, float = true).liuliSolid(shape, weight)
}

/** 弹层里玻璃不叠玻璃 (liuli.css 169-185): 内容拿不到主窗口的取样源, 里面的玻璃件退成薄涂 (Modifier.liuli 看 LocalInOverlay)。 */
@Composable
internal fun OverlayContent(content: @Composable () -> Unit) = CompositionLocalProvider(LocalBackdrop provides null, LocalInOverlay provides true, content = content)

/**
 * 居中的琉璃对话框卡 (layout.css 1850-1859: 遮罩 0.36, acrylic x 0.9, 圆角 14; 进 0.95 -> 1 snappy + fadeIn, 退 -> 0.97 smooth + fadeOut)。内容自己排版与留白。
 * modifier 管卡的尺寸 (限宽, 限高), 放在材质之外。关闭先放退场动画再调 onDismiss; dismissible 为假时点外面与返回键都不关 (提交中)。
 */
@Composable
fun GlassDialog(
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    dismissible: Boolean = true,
    dismissOnClickOutside: Boolean = dismissible,
    content: @Composable ColumnScope.() -> Unit,
) {
    val scope = rememberCoroutineScope()
    // motion.md 2 Dialog: 透明度只走补间 (fadeIn / fadeOut), 缩放走弹簧 (进 0.95 -> 1 snappy, 退 1 -> 0.97 smooth), 原点居中
    val fade = remember { Animatable(0f) }
    val grow = remember { Animatable(DIALOG_FROM) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    val still = LocalReduceMotion.current
    LaunchedEffect(Unit) {
        if (still) { fade.snapTo(1f); grow.snapTo(1f); return@LaunchedEffect }
        launch { grow.animateTo(1f, HxMotion.snappy()) }
        fade.animateTo(1f, HxMotion.fadeIn())
    }
    val dismiss: () -> Unit = {
        scope.launch {
            if (!still) {
                launch { grow.animateTo(DIALOG_TO, HxMotion.smooth()) }
                fade.animateTo(0f, HxMotion.fadeOut())
            }
            onDismiss()
        }
    }
    val shape = RoundedCornerShape(Liuli.radius)
    val outsideOk = dismissible && dismissOnClickOutside
    Dialog({ if (dismissible) dismiss() }, DialogProperties(dismissible, outsideOk, usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val outside = if (outsideOk) Modifier.clickable(remember { MutableInteractionSource() }, null, onClick = dismiss) else Modifier
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = fade.value }.background(MatColor.shade.copy(alpha = Liuli.DIALOG_SCRIM)).then(outside))
            WindowGlass(bounds, shape, OverlayTier.dialog)
            // 缩放与透明度只挂在卡上; 透明度按 ModulateAlpha 直接乘到每次绘制, 不开离屏层, 淡入时投影不被裁成方角
            Column(
                Modifier.padding(horizontal = DIALOG_INSET).then(modifier).widthIn(max = DIALOG_MAX).fillMaxWidth()
                    .graphicsLayer { alpha = fade.value; scaleX = grow.value; scaleY = grow.value; compositingStrategy = CompositingStrategy.ModulateAlpha }
                    .onGloballyPositioned { bounds = it.boundsInRoot() }
                    .overlaySkin(shape, OverlayTier.dialog)
                    .clickable(remember { MutableInteractionSource() }, null) {},
            ) { OverlayContent { content() } }
        }
    }
}

/**
 * 锚在调用处父布局上的琉璃浮层 (layout.css 775-838 浮层 + 850-871 右键菜单): 从贴锚点的角 0.9 -> 1 snappy 弹出 + fadeInFast, 收起 -> 0.95 + fadeOutFast (motion.md 2 菜单)。
 * place 拿锚点与浮层的窗口坐标与大小, 返回浮层左上角; 点外面或返回键调 onDismiss。
 */
@Composable
internal fun GlassPopup(
    visible: Boolean,
    onDismiss: () -> Unit,
    place: (anchor: IntRect, size: IntSize, window: IntSize) -> IntOffset,
    modifier: Modifier = Modifier,
    weight: LiuliWeight = OverlayTier.menu,
    content: @Composable ColumnScope.() -> Unit,
) {
    var anchor by remember { mutableStateOf(IntRect.Zero) }
    Spacer(Modifier.onGloballyPositioned { lc ->
        val r = (lc.parentLayoutCoordinates ?: lc).boundsInWindow()
        anchor = IntRect(r.left.toInt(), r.top.toInt(), r.right.toInt(), r.bottom.toInt())
    })
    // motion.md 2 菜单: 进 scale 0.9 -> 1 snappy + fadeInFast, 退 -> 0.95 + fadeOut 85ms; 缩放原点是贴着锚点的那个角
    val fade = remember { Animatable(0f) }
    val grow = remember { Animatable(HxMotion.POP_SCALE) }
    val still = LocalReduceMotion.current
    LaunchedEffect(visible) {
        if (still) { fade.snapTo(if (visible) 1f else 0f); grow.snapTo(1f); return@LaunchedEffect }
        if (visible) {
            if (fade.value == 0f) grow.snapTo(HxMotion.POP_SCALE)
            launch { grow.animateTo(1f, HxMotion.snappy()) }
            fade.animateTo(1f, HxMotion.fadeInFast())
        } else {
            launch { grow.animateTo(MENU_OUT_SCALE, HxMotion.fadeOutFast()) }
            fade.animateTo(0f, HxMotion.fadeOutFast())
        }
    }
    if (!visible && fade.value == 0f) return
    var bounds by remember { mutableStateOf(Rect.Zero) }
    var pivot by remember { mutableStateOf(TransformOrigin.Center) }
    val shape = RoundedCornerShape(Liuli.radius)
    Popup(popupPositionProvider = WindowOrigin, onDismissRequest = onDismiss, properties = PopupProperties(focusable = true)) {
        Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null, onClick = onDismiss)) {
            WindowGlass(bounds, shape, weight)
            // 缩放与透明度挂在铺满窗口的一层上, 原点换算到窗口里的那个角: 层比浮层大, 淡入时投影不被裁成方角
            Layout({
                Column(
                    modifier.onGloballyPositioned { bounds = it.boundsInRoot() }
                        .overlaySkin(shape, weight)
                        .clickable(remember { MutableInteractionSource() }, null) {},
                ) { OverlayContent { content() } }
            }, Modifier.graphicsLayer { alpha = fade.value; scaleX = grow.value; scaleY = grow.value; transformOrigin = pivot }) { ms, cs ->
                val p = ms.first().measure(cs.copy(minWidth = 0, minHeight = 0))
                layout(cs.maxWidth, cs.maxHeight) {
                    val at = place(anchor, IntSize(p.width, p.height), IntSize(cs.maxWidth, cs.maxHeight))
                    val x = at.x.coerceIn(0, (cs.maxWidth - p.width).coerceAtLeast(0))
                    val y = at.y.coerceIn(0, (cs.maxHeight - p.height).coerceAtLeast(0))
                    val o = popOrigin(anchor, x, y, p.width)
                    val at2 = TransformOrigin((x + o.pivotFractionX * p.width) / cs.maxWidth.coerceAtLeast(1), (y + o.pivotFractionY * p.height) / cs.maxHeight.coerceAtLeast(1))
                    if (at2 != pivot) pivot = at2
                    p.place(x, y)
                }
            }
        }
    }
}

/** 浮层缩放的原点: 左右看浮层贴着锚点的哪一边, 上下看在锚点下面 (上角) 还是上面 (下角)。 */
private fun popOrigin(anchor: IntRect, x: Int, y: Int, w: Int): TransformOrigin {
    val left = kotlin.math.abs(x - anchor.left) <= kotlin.math.abs(x + w - anchor.right)
    val below = y >= anchor.top + anchor.height / 2
    return TransformOrigin(if (left) 0f else 1f, if (below) 0f else 1f)
}

/** 弹出窗口铺满整个窗口, 浮层自己按锚点摆 (这样 WindowGlass 重画的壁纸与主窗口对齐)。 */
private object WindowOrigin : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize) = IntOffset.Zero
}

/**
 * 下拉 / 长按菜单 (替代 material3 DropdownMenu): 放在锚点同一个父布局里, 默认贴锚点下沿左对齐, 放不下就翻到上方;
 * alignEnd 为真时右对齐。项用 [GlassMenuItem]。
 */
@Composable
fun GlassMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    alignEnd: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val density = androidx.compose.ui.platform.LocalDensity.current
    val edge = with(density) { MENU_EDGE.roundToPx() }
    GlassPopup(expanded, onDismiss, { a, s, w ->
        val x = if (alignEnd) a.right - s.width else a.left
        val below = a.bottom + s.height + edge <= w.height
        IntOffset(x.coerceIn(edge, (w.width - s.width - edge).coerceAtLeast(edge)), if (below) a.bottom else a.top - s.height)
    }) {
        Column(
            modifier.width(IntrinsicSize.Max).widthIn(MENU_MIN_W, MENU_MAX_W).verticalScroll(rememberScrollState()).padding(MENU_PAD),
            verticalArrangement = Arrangement.spacedBy(MENU_GAP),
        ) { content() }
    }
}

/** 菜单项 (layout.css .q-context-menu-item 1025-1031): 圆角 8, 可选图标, 按下铺 brand 14%; danger 红字。 */
@Composable
fun GlassMenuItem(
    label: String,
    onClick: () -> Unit,
    icon: String? = null,
    danger: Boolean = false,
    enabled: Boolean = true,
    hint: String = "",
    trailing: (@Composable () -> Unit)? = null,
) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val tint = liuliStateTint(pressed, Liuli.MENU_HOVER_ALPHA)
    val fg = when {
        // 停用项整行变淡, 不只靠右侧说明
        !enabled -> c.textSecondary.copy(alpha = DISABLED_ALPHA)
        danger -> c.danger
        else -> c.text
    }
    Row(
        Modifier.fillMaxWidth().height(ITEM_H).clip(RoundedCornerShape(Liuli.radiusItem)).background(tint)
            .then(if (enabled) Modifier.pressState({ pressed = it }, onClick) else Modifier).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        icon?.let { Icon(it, fg, ITEM_ICON) }
        Text(label, fg, ITEM_SP, Modifier.weight(1f))
        if (hint.isNotEmpty()) Text(hint, c.textSecondary, 13)
        trailing?.invoke()
    }
}

/** 菜单分组之间的分隔线。 */
@Composable
fun GlassMenuDivider() = Box(Modifier.padding(vertical = 4.dp).fillMaxWidth().height(1.dp).background(Aioa.colors.text.copy(alpha = if (Aioa.tokens.dark) SEP_ALPHA_DARK else SEP_ALPHA)))

/** 给画廊与截图用: 不弹窗直接画菜单那张卡。 */
@Composable
fun GlassMenuPreview(modifier: Modifier = Modifier, width: Dp = MENU_MIN_W, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(Liuli.radius)
    Column(modifier.width(width).overlayGlass(shape).padding(MENU_PAD), verticalArrangement = Arrangement.spacedBy(MENU_GAP)) { content() }
}
