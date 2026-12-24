package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFace
import com.hengxin.aioa.proto.AgentProgress
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.proto.ProgressStep
import com.hengxin.aioa.ui.chat.WorkPill
import com.hengxin.aioa.ui.chat.WorkPillRow
import com.hengxin.aioa.ui.chat.WorkPillView
import com.hengxin.aioa.ui.groupinfo.agentKitFace
import com.hengxin.aioa.ui.groupinfo.agentSeed
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 工作中头像 (#1147): 服务端生成的种子, 设过的图, 定时巡群, 品牌; 消息里, 胶囊, 弹层三处同一张; 胶囊 1 / 2 / 3 / 5 个 Agent 并排; 412 dp 宽 2 倍, 亮暗各一张
private const val W = 412
private const val H = 900
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/chat"
private const val COL = 68
private const val NOW = 1765500000000L

private fun step(n: Int, m: Int, t: String) = AgentProgress("working", step = ProgressStep(n, m, t), at = NOW)
private fun row(id: String, name: String, face: AgentFace, running: Boolean = true, p: AgentProgress? = null) =
    WorkPillRow(id, name, "$name 工作中", p?.let { AgentWorks.of(id, null, it, emptyList()) }, running, face)

private val ROWS = listOf(
    row("ctx:hark1", "星野", AgentFace(product = "hark", seed = "s-hoshino-07"), p = step(1, 4, "复现头像问题")),
    row("ctx:hark2", "NeKo-PM", AgentFace(product = "hark", seed = "s-neko-pm-33")),
    row("agent:k1", "早报巡群", AgentFace(avatar = "p1")),
    row("ctx:codex", "Codex", AgentFace(product = "codex"), running = false, p = AgentProgress("blocked", step = ProgressStep(2, 3, "等你看图"), at = NOW)),
    row("ctx:x", "小助手", AgentFace()),
)
private fun photoOf(id: String?): ImageBitmap? = id?.let { samplePhoto(3) }

class AgentFaceShotTest {
    private fun shot(name: String, dark: Boolean, page: @Composable () -> Unit) {
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(OUT).mkdirs()
        File(OUT, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 工作中头像() = listOf(true, false).forEach { d ->
        shot("12-agent-face", d) {
            val c = Aioa.colors
            Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("消息里 (App AgentFaceAvatar 的种子与画法)", c.textSecondary, 12)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        ROWS.forEach { r ->
                            Column(Modifier.width(COL.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                KitAvatar(agentSeed(r.face, r.id), 32.dp, agentKitFace(r.face, photoOf(r.face.avatar)))
                                Text(r.name, c.text, 12)
                            }
                        }
                    }
                    Text("胶囊 1 / 2 / 3 / 5 个 Agent", c.textSecondary, 12)
                }
                listOf(1, 2, 3, 5).forEach { n -> WorkPill(ROWS.take(n), {}, photo = { photoOf(it) }) }
                WorkPillView(ROWS, {}, {}, photo = { photoOf(it) })
            }
        }
    }
}
