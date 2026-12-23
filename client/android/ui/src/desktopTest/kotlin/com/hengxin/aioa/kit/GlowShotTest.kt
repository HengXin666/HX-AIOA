package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull

// 流光着色 KitGlow (#577): 常驻的品牌头像堆 + 大字, 复制框复制成功扫一次; 亮暗各出逐帧图 (做动图) 与中途一张
private const val W = 412
private const val H = 420
private const val SCALE = 2f
private const val FRAME_MS = 100L
private const val MID_MS = 900L
private const val OUT = "build/outputs/roborazzi/kit/glow"
private const val HIT_DP = 20f
private const val LINE = "帮我按照 https://oa.example.com/agent/setup?k=demo 严格操作"

private class GlowClip : ClipboardManager {
    var copied: AnnotatedString? = null
    override fun getText(): AnnotatedString? = copied
    override fun setText(annotatedString: AnnotatedString) { copied = annotatedString }
}

@Composable
private fun BrandPill() {
    Row(Modifier.clip(CircleShape).background(Aioa.colors.surfaceAlt).kitGlow(KitGlowTrigger.Always).padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
        listOf(AgentBrand.CLAUDE, AgentBrand.CODEX, AgentBrand.GEMINI).forEachIndexed { i, b -> BrandAvatar(b, 40.dp, Modifier.offset(x = (-10 * i).dp)) }
        Text("复制", Aioa.colors.text, 20, Modifier.padding(start = 4.dp, end = 14.dp), FontWeight.Medium)
    }
}

class GlowShotTest {
    @AfterTest fun clear() { KitToastState.current = null }

    private fun scene(dark: Boolean, clip: ClipboardManager, page: @Composable () -> Unit) =
        ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalClipboardManager provides clip) {
                AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.background).padding(16.dp)) { page() } }
            }
        }

    private fun ImageComposeScene.png(at: Long): ByteArray = render(at * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes
    private fun save(name: String, bytes: ByteArray) = File(File(OUT).apply { mkdirs() }, "$name.png").writeBytes(bytes)

    @Test fun 常驻扫过() {
        for (dark in listOf(false, true)) {
            val mode = if (dark) "dark" else "light"
            val s = scene(dark, GlowClip()) {
                Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    BrandPill()
                    KitGlow(trigger = KitGlowTrigger.Always) { Text("让我的本地 Agent 进群, 被 @ 时干活", Aioa.colors.text, 22, weight = FontWeight.SemiBold) }
                }
            }
            val frames = (0L..2200L step FRAME_MS).map { s.png(it) }
            frames.forEachIndexed { i, f -> save("always-$mode-%02d".format(i), f) }
            // 中途一张取扫到一半的那帧 (GIF 第 9 帧), 不另外渲染: 另渲染的时刻可能落在两次扫光之间
            save("always-$mode", frames[(MID_MS / FRAME_MS).toInt()])
            // 光真的在动: 中途与停顿时 (光已离开) 的画面不同
            assertNotEquals(frames[(MID_MS / FRAME_MS).toInt()].toList(), frames.last().toList())
            s.close()
        }
    }

    // 思考中 (#579 盲审): Agent 气泡的状态行用同一个 KitGlow 常驻扫光, 不再自带 ShimmerText; 亮暗各出逐帧图
    @Test fun 思考中状态行() {
        for (dark in listOf(false, true)) {
            val mode = if (dark) "dark" else "light"
            val who = Who("ca", "主力号", WhoKind.Agent, Color(0xFF5B8DEF))
            val s = scene(dark, GlowClip()) { ChatMessage(ChatMsg("m1", who, "", "21:28", streaming = true), status = remember { AgentStatus(AgentPhase.Thinking) }) }
            val frames = (0L..2200L step FRAME_MS).map { s.png(it) }
            frames.forEachIndexed { i, f -> save("thinking-$mode-%02d".format(i), f) }
            assertNotEquals(frames[0].toList(), frames[(MID_MS / FRAME_MS).toInt()].toList())
            s.close()
        }
    }

    @Test fun 复制框复制后扫一次() {
        for (dark in listOf(false, true)) {
            val clip = GlowClip()
            var box: Rect? = null
            val s = scene(dark, clip) { KitCopy(LINE, Modifier.fillMaxWidth().onGloballyPositioned { box = it.boundsInRoot() }, label = "复制", field = true, multiline = true) }
            s.png(0)
            val b = assertNotNull(box)
            val hit = Offset(b.right - HIT_DP * SCALE, b.top + HIT_DP * SCALE)
            s.sendPointerEvent(PointerEventType.Press, hit)
            s.sendPointerEvent(PointerEventType.Release, hit)
            var t = 0L
            while (t < 100) { s.render(t * 1_000_000); t += 50 }
            val mode = if (dark) "dark" else "light"
            val shots = listOf(300L, 700L, 1100L).map { at -> s.png(at).also { save("once-$mode-$at", it) } }
            val after = s.png(2400)
            s.close()
            assertEquals(LINE, clip.copied?.text)
            assertNotEquals(shots[1].toList(), after.toList())
        }
    }
}
