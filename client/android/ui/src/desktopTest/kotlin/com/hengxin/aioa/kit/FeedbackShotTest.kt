package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

// 反馈与复制 (#549): 复制 Agent 接入命令 (对勾 + "已复制"), 改群名失败 (回滚 + 原因 + 重试); 出图参数同 AppShotsCtxTest
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val FRAME_MS = 50L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f
// 点复制钮: 框右上角往里一点 (按钮在行尾, 顶部对齐)
private const val HIT_DP = 20f
// AgentConnectView 复制钮的字
private const val COPY_LABEL = "复制"
// 点了以后看 "已复制" 的时刻, 与按钮复原后的时刻 (KIT_COPIED_MS 是 1.5 秒)
private const val COPIED_PEEK_MS = 300L
private const val RESTORE_MS = 3000L

private class FakeClip : ClipboardManager {
    var copied: AnnotatedString? = null
    override fun getText(): AnnotatedString? = copied
    override fun setText(annotatedString: AnnotatedString) { copied = annotatedString }
}

@OptIn(ExperimentalTestApi::class)
class FeedbackShotTest {
    @AfterTest fun clear() { KitToastState.current = null }

    private fun scene(clip: ClipboardManager, page: @Composable () -> Unit): ImageComposeScene {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        return ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalClipboardManager provides clip) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
    }

    private fun ImageComposeScene.run(from: Long, to: Long): Long { var t = from; while (t < to) { render(t * 1_000_000); t += FRAME_MS }; return t }
    private fun ImageComposeScene.save(name: String, at: Long) =
        File(File(OUT).apply { mkdirs() }, "$name-dark.png").writeBytes(render(at * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)

    @Test fun 复制接入命令() {
        val clip = FakeClip()
        var box: Rect? = null
        val s = scene(clip) { AgentConnectCopyShot(Modifier.onGloballyPositioned { box = it.boundsInRoot() }) }
        var t = s.run(0, 1200)
        val b = assertNotNull(box)
        val hit = Offset(b.right - HIT_DP * SCALE, b.top + HIT_DP * SCALE)
        s.sendPointerEvent(PointerEventType.Press, hit)
        s.sendPointerEvent(PointerEventType.Release, hit)
        t = s.run(t, t + 600)
        s.save("47-agent-copy", t)
        s.close()
        assertEquals(AGENT_LINE, clip.copied?.text)
        // KitCopy 只在按钮上给反馈 ("已复制", 框扫一次光), 不另弹 toast (#572)
        assertNull(KitToastState.current)
    }

    @Test fun 复制后按钮变已复制() = runDesktopComposeUiTest(W, H) {
        val clip = FakeClip()
        setContent { CompositionLocalProvider(LocalClipboardManager provides clip) { AioaTheme(Appearance(dark = true)) { AgentConnectCopyShot(Modifier) } } }
        // 复制框的 KitGlow once 是 1600ms 动画, 自动推进时钟会一直等到它放完, 越过 "已复制" 的 1.5 秒; 手动推进
        mainClock.autoAdvance = false
        onNodeWithText(COPY_LABEL).performClick()
        mainClock.advanceTimeBy(COPIED_PEEK_MS)
        onNodeWithText(KIT_COPIED).assertExists()
        assertEquals(AGENT_LINE, clip.copied?.text)
        assertNull(KitToastState.current)
        mainClock.advanceTimeBy(RESTORE_MS)
        onNodeWithText(COPY_LABEL).assertExists()
    }

    @Test fun 改群名失败回滚() {
        // 断网时 ChatDirectory.patch 退回旧名, 再报原因与重试 (这里直接发同一条 toast)
        kitToast("$KIT_SAVE_FAILED: 连不上服务端", error = true, retry = {})
        val s = scene(FakeClip()) { GroupSettingsShot() }
        s.save("47-groupname-fail", s.run(0, 1200))
        s.close()
        assertEquals(KIT_RETRY, KitToastState.current?.action)
    }
}
