package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFace
import com.hengxin.hxui.*
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.proto.ProgressCard
import com.hengxin.aioa.proto.ProgressCkpt
import com.hengxin.aioa.proto.ProgressStep
import com.hengxin.aioa.ui.chat.WorkPillRow
import com.hengxin.aioa.ui.chat.WorkPillView
import com.hengxin.aioa.ui.pview.PvJson
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertTrue

// #879 验收: 工作中弹层与 Agent 活动页并排, 5 个在跑的 Agent 都写 "第 n/m 步 · 步骤名"; 同 Web ?mock=agentworkshot 一份样例 (tools/gen-step-shot.ts)
private val FX = JSONObject(File("../../../protocol/fixtures/progress-card/step-shot.json").readText())
private val NOW = FX.getLong("now")
private val VIEW = PvJson.view(FX.getJSONObject("view"))
private const val PANE = 412
private const val GAP = 16
private const val W = PANE * 2 + GAP * 3
private const val H = 1400
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/chat"

private val ROWS: List<WorkPillRow> = (0 until FX.getJSONArray("progress").length()).map { i ->
    val b = FX.getJSONArray("progress").getJSONObject(i)
    val p = b.getJSONObject("progress")
    val s = p.getJSONObject("step")
    val k = p.getJSONObject("ckpt")
    val card = ProgressCard(
        p.getInt("issue"), b.getString("name"), p.getString("state"), title = p.getString("title"), url = p.getString("url"),
        step = ProgressStep(s.getInt("done"), s.getInt("total"), s.getString("title")),
        ckpt = ProgressCkpt(k.getString("phase"), k.getString("text"), k.getLong("at")), at = p.getLong("at"),
    )
    val id = b.getString("id")
    WorkPillRow(id, b.getString("name"), "", AgentWorks.of(id, card, null, emptyList()), true, AgentFace(product = "codex"))
}

private class StepFxHost : PvHost {
    private val clock = SimpleDateFormat("HH:mm:ss").apply { timeZone = TimeZone.getTimeZone("Asia/Shanghai") }
    override fun now() = NOW
    override fun local(ts: Long, fmt: String): String = clock.format(ts)
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

class AgentStepShotTest {
    @Test
    fun 每行都写第几步加步骤名() {
        assertTrue(ROWS.size == 5)
        for (r in ROWS) {
            val step = r.work?.step.orEmpty()
            assertTrue(Regex("^第 \\d+/\\d+ 步 · \\S").containsMatchIn(step), "弹层行写第几步加步骤名: $step")
        }
    }

    private fun shot(dark: Boolean) {
        val out = File(OUT).apply { mkdirs() }
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark)) {
                    Box(Modifier.fillMaxSize().background(Aioa.colors.background).padding(GAP.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(GAP.dp)) {
                            Column(Modifier.width(PANE.dp)) { SectionTitle("工作中弹层 · 5 个 Agent 工作中"); WorkPillView(ROWS, {}, {}) }
                            Column(Modifier.width(PANE.dp)) { SectionTitle("Agent 活动页 · hx-arch"); PluginViewBody(VIEW, StepFxHost()) }
                        }
                    }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "879-step-side-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 并排截图() = listOf(true, false).forEach { shot(it) }
}
