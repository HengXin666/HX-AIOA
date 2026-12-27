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
import com.hengxin.aioa.ui.pview.PvJson
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertTrue

// #1739 活动页改前改后并排: 同一份真实 hxoad 活动回包, 改前旧画法 (页首), 改后一眼版整页; 同 Web ?mock=pvpage&pvsrc 一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/hxoa-activity-real.json").readText())
private val NOW = FX.getLong("now")
private val BEFORE = PvJson.view(FX.getJSONObject("before"))
private val AFTER = PvJson.view(FX.getJSONObject("after"))
private const val PANE = 412
private const val GAP = 16
private const val W = PANE * 2 + GAP * 3
private const val H = 3600
private const val SCALE = 1.5f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/hxoa"

private class ActFxHost : PvHost {
    private val clock = SimpleDateFormat("HH:mm:ss").apply { timeZone = TimeZone.getTimeZone("Asia/Shanghai") }
    override fun now() = NOW
    override fun local(ts: Long, fmt: String): String = clock.format(ts)
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

class HxoaActivityShotTest {
    @Test
    fun 改后按四组排每个Agent一行() {
        val titles = FX.getJSONObject("after").getJSONArray("nodes").let { ns -> (0 until ns.length()).map { ns.getJSONObject(it) }.filter { it.getString("t") == "group" }.map { it.getString("title") } }
        assertTrue(titles == listOf("需要你看", "在做", "等你", "已结束"), "分组: $titles")
    }

    private fun shot(dark: Boolean) {
        val out = File(OUT).apply { mkdirs() }
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark)) {
                    Box(Modifier.fillMaxSize().background(Aioa.colors.background).padding(GAP.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(GAP.dp)) {
                            Column(Modifier.width(PANE.dp)) { SectionTitle("改前 · 旧活动页 (页首)"); PluginViewBody(BEFORE, ActFxHost()) }
                            Column(Modifier.width(PANE.dp)) { SectionTitle("改后 · 一眼版"); PluginViewBody(AFTER, ActFxHost()) }
                        }
                    }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "1739-activity-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 并排截图() = listOf(true, false).forEach { shot(it) }
}
