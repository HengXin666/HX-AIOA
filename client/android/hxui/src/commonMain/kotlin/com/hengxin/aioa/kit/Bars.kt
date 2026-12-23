package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

// 从 HomeShell.kt 搬来 (#1107 仓内划界)
// 顶栏高度: 首页与各页 (聊天等) 共用, 换页时标题不跳
val BAR_HEIGHT = 56.dp

// 从 HomeShell.kt 搬来 (#1107 仓内划界)
/** 顶栏右上的圆钮 (首页菜单, 聊天页更多): 48dp 触区里 36dp 的圆; 深色是玻璃圆钮, 浅色描边; active 时描边变实。各页顶栏只这一颗是圆的。 */
@Composable
fun TopBarRound(icon: String, active: Boolean, label: String = iconLabel(icon), onClick: () -> Unit) {
    val c = Aioa.colors
    // 描边换色走 color 补间; 按下圆钮缩到 0.9 (press 弹簧, motion.md 2 图标按钮)
    val ring by animateColorAsState(if (active) c.text else c.border, hxSpec(HxMotion.color()), label = "round")
    var pressed by remember { mutableStateOf(false) }
    val skin = when {
        active -> Modifier.clip(CircleShape).border(1.dp, ring, CircleShape).background(c.surface)
        Aioa.tokens.dark -> Modifier.aioaSurface(AioaSurface.glass, CircleShape).clip(CircleShape)
        else -> Modifier.clip(CircleShape).border(1.dp, ring, CircleShape).background(c.surface)
    }
    Box(Modifier.size(BAR_BUTTON).iconButton(label, onClick).pressState({ pressed = it }, onClick), contentAlignment = Alignment.Center) {
        Box(
            Modifier.size(36.dp).hxPressed(pressed, HxMotion.ICON_SCALE).then(skin),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, c.text, 18.dp) }
    }
}
