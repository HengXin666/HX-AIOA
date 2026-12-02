package com.hengxin.aioa.kit

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

private const val TURN_MS = 800
private const val TRACK_ALPHA = 0.2f
private const val ARC = 90f
private const val FULL = 360f

/** HX-UI Spinner: 细环转圈, 用在按钮里与短等待; 内容加载用 Skeleton。 */
@Composable
fun Spinner(size: Dp = 20.dp, color: Color = Aioa.colors.text, modifier: Modifier = Modifier) {
    val turn by rememberInfiniteTransition().animateFloat(0f, FULL, infiniteRepeatable(tween(TURN_MS, easing = LinearEasing)))
    Canvas(modifier.size(size)) {
        val w = (size.toPx() / 10f).coerceAtLeast(1.5.dp.toPx())
        drawArc(color.copy(alpha = TRACK_ALPHA), 0f, FULL, false, style = Stroke(w))
        drawArc(color, turn, ARC, false, style = Stroke(w, cap = StrokeCap.Round))
    }
}

/** 等待超过 200ms 才出现, 出现后至少留 300ms, 免得一闪而过。 */
@Composable
fun DelayedSpinner(busy: Boolean, size: Dp = 20.dp, color: Color = Aioa.colors.text) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(busy) {
        if (busy) {
            delay(AioaMotion.SPINNER_DELAY_MS)
            shown = true
        } else if (shown) {
            delay(AioaMotion.SPINNER_HOLD_MS)
            shown = false
        }
    }
    if (shown) Spinner(size, color)
}
