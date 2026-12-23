package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

// 对标 QQ 的两个手势 (#689, 同协议 ctx.ts): 长按头像直接 @ 他; 消息左滑引用 (引用即 @)
const val POINT_AVATAR_LONG = "ui.chat.avatar.long"
const val POINT_MESSAGE_SWIPE = "ui.chat.message.swipe"
// 左滑多远算引用, 最多跟手多远 (dp), 同 Web SWIPE_QUOTE_AT / SWIPE_QUOTE_MAX
const val SWIPE_QUOTE_AT = 64f
const val SWIPE_QUOTE_MAX = 96f
private const val SNAP_DAMP = 3f
private val REPLY_KEY = 32.dp

/**
 * 输入框文字被外面改了 (选 @ 候选, 引用带的 @, 长按头像, 删 @ 实体) 后光标放哪 (#689): 去掉新旧文字的公共前缀与公共后缀,
 * 光标落在新文字里改动段的末尾; "" -> "@ABC " 是 5, "@AB" -> "@ABC " 也是 5。
 */
fun caretAfterEdit(old: String, new: String): Int {
    var p = 0
    val max = minOf(old.length, new.length)
    while (p < max && old[p] == new[p]) p++
    var s = 0
    while (s < max - p && old[old.length - 1 - s] == new[new.length - 1 - s]) s++
    return new.length - s
}

/** 左滑一步 (同 Web swipeStep): dx 左为负 (dp); 气泡跟手, 过阈值后阻尼, 不超过上限; armed 表示松手就引用。 */
data class SwipeStep(val offset: Float, val armed: Boolean)

fun swipeStep(dx: Float): SwipeStep {
    val pull = maxOf(0f, -dx)
    val off = if (pull <= SWIPE_QUOTE_AT) pull else minOf(SWIPE_QUOTE_MAX, SWIPE_QUOTE_AT + (pull - SWIPE_QUOTE_AT) / SNAP_DAMP)
    return SwipeStep(-off, pull >= SWIPE_QUOTE_AT)
}

/**
 * 切点 ui.chat.message.swipe 的手势: 按住一行向左拖, 整行跟手, 右侧露出回复图标, 过阈值震一下, 松手 onSwipe, 没过就弹回。
 * onSwipe 为空时原样画; 竖向滚动不受影响 (只认横向拖动)。
 */
@Composable
fun SwipeQuote(onSwipe: (() -> Unit)?, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    if (onSwipe == null) return Box(modifier) { content() }
    val fire by rememberUpdatedState(onSwipe)
    val density = LocalDensity.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var dx by remember { mutableFloatStateOf(0f) }
    val back = remember { Animatable(0f) }
    val step = swipeStep(dx)
    val shown = if (dx != 0f) step.offset else back.value
    Point(POINT_MESSAGE_SWIPE) {
        Box(
            modifier.pointerInput(Unit) {
                var armed = false
                detectHorizontalDragGestures(
                    onDragStart = { armed = false; scope.launch { back.snapTo(0f) } },
                    onDragEnd = {
                        val last = swipeStep(dx)
                        if (last.armed) fire()
                        scope.launch { back.snapTo(last.offset); dx = 0f; back.animateTo(0f) }
                    },
                    onDragCancel = { scope.launch { back.snapTo(swipeStep(dx).offset); dx = 0f; back.animateTo(0f) } },
                ) { change, amount ->
                    change.consume()
                    dx = minOf(0f, dx + with(density) { amount.toDp().value })
                    val now = swipeStep(dx).armed
                    if (now && !armed) haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                    armed = now
                }
            },
        ) {
            if (shown < 0f) {
                val c = Aioa.colors
                Box(
                    Modifier.align(Alignment.CenterEnd).padding(end = 4.dp).size(REPLY_KEY).alpha(minOf(1f, -shown / (SWIPE_QUOTE_AT * .75f)))
                        .clip(CircleShape).background(if (step.armed && dx != 0f) c.accent else c.text.copy(alpha = .1f)),
                    contentAlignment = Alignment.Center,
                ) { Icon("message-square-reply", if (step.armed && dx != 0f) c.onAccent else c.textSecondary, 16.dp) }
            }
            Box(Modifier.offset { IntOffset(with(density) { shown.dp.roundToPx() }, 0) }) { content() }
        }
    }
}
