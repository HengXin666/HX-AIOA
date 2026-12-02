// HX-UI: Sonner (toast)。顶部玻璃小胶囊: 从状态栏下方弹簧落下, 停留后上收淡出; 新消息顶替旧的。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.background
import kotlinx.coroutines.delay

private const val SHORT_MS = 2000L
private const val LONG_MS = 3500L
private val CAPSULE_DROP = 24.dp
private val CAPSULE_MAX = 320.dp

/** 全局提示: 任何线程调 [show]; 根上放一个 [CapsuleHost]。 */
object Capsule {
    internal data class Note(val text: String, val long: Boolean, val id: Long)
    internal var current by mutableStateOf<Note?>(null)
    private var seq = 0L

    fun show(text: String, long: Boolean = false) {
        current = Note(text, long, ++seq)
    }
}

@Composable
fun CapsuleHost() {
    val note = Capsule.current ?: return
    val shown = remember { Animatable(0f) }
    LaunchedEffect(note.id) {
        shown.snapTo(0f)
        shown.animateTo(1f, Springs.bouncy())
        delay(if (note.long) LONG_MS else SHORT_MS)
        shown.animateTo(0f, Springs.snappy())
        if (Capsule.current?.id == note.id) Capsule.current = null
    }
    val backdrop = LocalBackdrop.current
    val c = Aioa.colors
    Box(Modifier.fillMaxSize().statusBarsPadding().padding(top = 8.dp), contentAlignment = Alignment.TopCenter) {
        val drop = CAPSULE_DROP
        Box(
            Modifier.widthIn(max = CAPSULE_MAX)
                .graphicsLayer {
                    translationY = -(1f - shown.value) * drop.toPx()
                    alpha = shown.value.coerceIn(0f, 1f)
                    val k = 0.9f + 0.1f * shown.value
                    scaleX = k; scaleY = k
                }
                .clip(SquircleShape(CAPSULE))
                .then(if (backdrop != null) Modifier.glass(backdrop, CAPSULE) else Modifier.background(c.popover))
                .padding(horizontal = 16.dp, vertical = 10.dp),
        ) { Text(note.text, c.text, AppleType.SUBHEAD, maxLines = 2) }
    }
}
