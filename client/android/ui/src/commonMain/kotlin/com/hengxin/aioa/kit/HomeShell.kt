package com.hengxin.aioa.kit

import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

private val DRAWER_MAX = 320.dp
private const val DRAWER_RATIO = 0.84f
private const val SCRIM_ALPHA = 0.32f
// 松手时速度超过这个值 (px/s) 就按方向开合, 否则看过没过一半
private const val FLING_VELOCITY = 800f
private const val HALF = 0.5f
private val DRAWER_SPRING = spring<Float>(dampingRatio = 0.92f, stiffness = 520f)
// 顶栏高度: 首页与各页 (聊天等) 共用, 换页时标题不跳
internal val BAR_HEIGHT = 56.dp
private val MENU_WIDTH = 248.dp
private const val MENU_ENTER_MS = 160
private const val MENU_FROM_SCALE = 0.92f

/** 首页侧边栏的开合进度 0..1: 拖动时同步跟手 (drag), 松手后由动画吸附到开或关。 */
@Stable
class HomeShellState(initial: Float = 0f) {
    internal val progress = Animatable(initial)
    private var drag by mutableFloatStateOf(initial)
    internal var dragging by mutableStateOf(false)
        private set
    internal var settling by mutableStateOf(false)
        private set
    val fraction: Float get() = if (dragging) drag else progress.value
    val isOpen: Boolean get() = if (dragging) drag > HALF else progress.targetValue > HALF
    suspend fun open() = progress.animateTo(1f, DRAWER_SPRING)
    suspend fun close() = progress.animateTo(0f, DRAWER_SPRING)
    suspend fun snapTo(value: Float) = progress.snapTo(value.coerceIn(0f, 1f))

    internal fun dragStart() {
        drag = progress.value
        dragging = true
    }

    internal fun dragBy(delta: Float) {
        if (!dragging) dragStart()
        drag = (drag + delta).coerceIn(0f, 1f)
    }

    /** 松手 / 手势被取消: 从当前位置按速度或过没过一半吸附, 任何结束路径都走这里。 */
    internal suspend fun settle(velocity: Float) {
        val from = fraction
        val open = if (abs(velocity) > FLING_VELOCITY) velocity > 0 else from > HALF
        settling = true
        try {
            progress.snapTo(from)
            dragging = false
            progress.animateTo(if (open) 1f else 0f, DRAWER_SPRING)
        } finally {
            settling = false
        }
    }

    /** 不在拖, 不在吸附也不在动画, 却停在半路。 */
    internal val stuck: Boolean get() = !dragging && !settling && !progress.isRunning && progress.value > 0f && progress.value < 1f
}

@Composable
fun rememberHomeShellState(initial: Float = 0f): HomeShellState = remember { HomeShellState(initial) }

/**
 * ChatGPT 式首页骨架: 左侧栏在内容下方, 打开时把内容整体推向右边并压暗 (不是盖住)。
 * gestures 为 true 时 (只在一级页面) 横向拖动能开合, 子页里划不出; 点被推开的内容收起。
 */
@Composable
fun HomeShell(
    state: HomeShellState,
    sidebar: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    gestures: Boolean = true,
    content: @Composable () -> Unit,
) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    // 兜底: 不在拖也不在动画却停在半路 (手势节点被拆掉等), 吸附到最近的一边
    LaunchedEffect(state) {
        snapshotFlow { state.stuck }.collect { if (it) scope.launch { state.settle(0f) } }
    }
    BoxWithConstraints(modifier.fillMaxSize().background(c.sidebar)) {
        val width: Dp = minOf(maxWidth * DRAWER_RATIO, DRAWER_MAX)
        val widthPx = with(LocalDensity.current) { width.toPx() }
        val p = state.fraction
        val drag = rememberDraggableState { delta -> state.dragBy(delta / widthPx) }
        val dragModifier = Modifier.draggable(
            drag, Orientation.Horizontal,
            enabled = gestures || p > 0f,
            onDragStarted = { state.dragStart() },
            // 动画放在外壳自己的作用域: 手势节点被拆掉也不会停在半路
            onDragStopped = { v -> scope.launch { state.settle(v) } },
        )
        Box(Modifier.fillMaxSize().then(dragModifier)) {
            // 侧栏比内容慢一点出来, 有层次但不晃
            Box(
                Modifier.width(width).fillMaxHeight()
                    .offset { IntOffset(((p - 1f) * widthPx * 0.3f).roundToInt(), 0) }
                    .graphicsLayer { alpha = 0.4f + 0.6f * p },
            ) { sidebar() }
            // 内容层挡住下面的侧栏 (#167): 内容里没有点击处理的空白 (如顶栏空白) 不登记命中, 点击会落到下面的侧栏账号头, 直接跳进我的。
            // 挂一个只听不消费的 pointerInput, 让整块内容都算命中, 子控件的点击照常
            Box(
                Modifier.fillMaxSize()
                    .offset { IntOffset((p * widthPx).roundToInt(), 0) }
                    .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } },
            ) {
                WallpaperFill(Modifier.matchParentSize())
                content()
                if (p > 0f) {
                    Box(
                        Modifier.fillMaxSize().background(c.scrim.copy(alpha = SCRIM_ALPHA * p))
                            .pointerTap { scope.launch { state.close() } },
                    )
                    // 推开后内容左缘一道细线, 深色下侧栏与内容才分得开
                    Box(Modifier.fillMaxHeight().width(1.dp).background(c.border.copy(alpha = p)))
                }
            }
        }
    }
}

/** 顶栏: 左边开侧栏 (dot 为有未读), 当前空间名 (点开切换), 右边圆圈打开菜单。只有右上这颗是圆的。 */
@Composable
fun HomeTopBar(
    title: String,
    titleOpen: Boolean,
    onMenu: () -> Unit,
    onTitle: () -> Unit,
    menuOpen: Boolean,
    onMore: () -> Unit,
    modifier: Modifier = Modifier,
    dot: Boolean = false,
) {
    val c = Aioa.colors
    val turn by animateFloatAsState(if (titleOpen) 180f else 0f, tween(MENU_ENTER_MS, easing = FastOutSlowInEasing))
    Row(modifier.fillMaxWidth().height(BAR_HEIGHT).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).pointerTap(onMenu), contentAlignment = Alignment.Center) {
            Icon("menu", c.text, 22.dp)
            if (dot) {
                Box(
                    Modifier.align(Alignment.TopEnd).padding(top = 9.dp, end = 8.dp).size(9.dp).clip(CircleShape)
                        .background(c.background).padding(1.5.dp).clip(CircleShape).background(c.danger),
                )
            }
        }
        Row(
            Modifier.clip(RoundedCornerShape(10.dp)).pointerTap(onTitle).padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(title, c.text, 18, weight = FontWeight.SemiBold)
            Icon("chevron-down", c.textSecondary, 18.dp, Modifier.graphicsLayer { rotationZ = turn })
        }
        Spacer(Modifier.weight(1f))
        TopBarRound("ellipsis", menuOpen, onMore)
    }
}

/** 顶栏右上的描边圆钮 (首页菜单, 聊天页更多): 44dp 触区里 36dp 的圆, active 时描边变实。各页顶栏只这一颗是圆的。 */
@Composable
fun TopBarRound(icon: String, active: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    val ring = if (active) c.text else c.border
    Box(Modifier.size(44.dp).pointerTap(onClick), contentAlignment = Alignment.Center) {
        Box(
            Modifier.size(36.dp).clip(CircleShape).border(1.dp, ring, CircleShape).background(c.surface),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, c.text, 18.dp) }
    }
}

/** 菜单里的一项; divider 为 true 时在它上面画分隔线。 */
data class MenuEntry(
    val key: String,
    val title: String,
    val icon: String,
    val hint: String = "",
    val danger: Boolean = false,
    val divider: Boolean = false,
    // 非空时在这一项上面先写一行小标题 (如 "插件")
    val label: String = "",
)

/** 右上角菜单: 从圆圈按钮处缩放展开, 深色下是 ChatGPT 那种浮起的灰卡片。 */
@Composable
fun DropMenu(
    visible: Boolean,
    entries: List<MenuEntry>,
    onPick: (MenuEntry) -> Unit,
    onDismiss: () -> Unit,
    alignment: Alignment = Alignment.TopEnd,
    offset: IntOffset = IntOffset(0, 0),
    width: Dp = MENU_WIDTH,
    header: (@Composable () -> Unit)? = null,
) {
    val shown by animateFloatAsState(if (visible) 1f else 0f, tween(MENU_ENTER_MS, easing = FastOutSlowInEasing))
    if (shown == 0f && !visible) return
    val c = Aioa.colors
    val origin = if (alignment == Alignment.TopEnd) TransformOrigin(1f, 0f) else TransformOrigin(0.5f, 0f)
    Popup(alignment = alignment, offset = offset, onDismissRequest = onDismiss, properties = PopupProperties(focusable = true)) {
        Column(
            Modifier.padding(8.dp).width(width)
                .graphicsLayer {
                    alpha = shown
                    val s = MENU_FROM_SCALE + (1f - MENU_FROM_SCALE) * shown
                    scaleX = s; scaleY = s; transformOrigin = origin
                }
                .shadow(16.dp, RoundedCornerShape(16.dp))
                .clip(RoundedCornerShape(16.dp))
                .background(c.popover)
                .border(1.dp, c.border.copy(alpha = 0.5f), RoundedCornerShape(16.dp))
                .padding(vertical = 6.dp),
        ) {
            header?.invoke()
            entries.forEach { e ->
                if (e.divider) Box(Modifier.padding(vertical = 4.dp).fillMaxWidth().height(1.dp).background(c.border.copy(alpha = 0.6f)))
                if (e.label.isNotEmpty()) Text(e.label, c.textSecondary, 12, Modifier.padding(start = 16.dp, top = 4.dp, bottom = 2.dp))
                MenuRow(e) { onPick(e) }
            }
        }
    }
}

@Composable
private fun MenuRow(e: MenuEntry, onClick: () -> Unit) {
    val c = Aioa.colors
    val tint = if (e.danger) c.danger else c.text
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 6.dp).clip(RoundedCornerShape(10.dp)).pointerTap(onClick)
            .padding(horizontal = 10.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(e.icon, tint, 18.dp)
        Text(e.title, tint, 15, Modifier.weight(1f))
        if (e.hint.isNotEmpty()) Text(e.hint, c.textSecondary, 13)
    }
}

/** 置顶空间的横排切换条 (Telegram 文件夹式): 文字 + 数字, 选中项下面一道短线, 整条下面一道分隔线。 */
@Composable
fun SpaceTabs(spaces: List<HomeSpace>, selected: String, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            spaces.forEach { s ->
                val on = s.id == selected
                val k by animateFloatAsState(if (on) 1f else 0f, tween(MENU_ENTER_MS))
                Column(
                    Modifier.width(IntrinsicSize.Max).clip(RoundedCornerShape(8.dp)).pointerTap { onSelect(s.id) }
                        .padding(horizontal = 8.dp),
                ) {
                    Row(
                        Modifier.padding(top = 8.dp, bottom = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        // 每个标签带图标 (#139), 一眼分得清
                        Icon(s.icon, if (on) c.text else c.textSecondary, 16.dp)
                        Text(s.title, if (on) c.text else c.textSecondary, 15, weight = if (on) FontWeight.SemiBold else FontWeight.Normal)
                        if (s.badge > 0) CountChip(s.badge)
                    }
                    Box(Modifier.fillMaxWidth().height(2.dp).clip(RoundedCornerShape(1.dp)).background(c.text.copy(alpha = k)))
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.border.copy(alpha = 0.6f)))
    }
}

/** 数字角标: 小圆角块; strong 为需要处理 (红底)。 */
@Composable
fun CountChip(n: Int, strong: Boolean = false) {
    val c = Aioa.colors
    Box(
        Modifier.height(18.dp).clip(RoundedCornerShape(6.dp)).background(if (strong) c.danger else c.surfaceAlt)
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(if (n > 99) "99+" else n.toString(), if (strong) androidx.compose.ui.graphics.Color.White else c.textSecondary, 11, weight = FontWeight.SemiBold)
    }
}
