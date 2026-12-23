package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.test.Test
import kotlin.test.assertTrue
import org.json.JSONObject

// 组件库两端截图的安卓一半 (#219): 读 npm run gen:kit-gallery 生成的组件库整页, 每个件的样例单独画在 400 宽的亮色底上截一张;
// tools/kit-shots.ts 再裁边拷到 docs/api/plugin-ui/android/。宿主专用件 (样例只是一段说明) 也截, 由工具挑要的
private const val PHONE = 400
private const val SHOT_H = 2000
private const val TAG = "shot"
private const val OUT = "build/outputs/roborazzi/kit-gallery"
private val GALLERY = File("../../../docs/api/plugin-ui/gallery.json")
private val ZONE = ZoneId.of("Asia/Shanghai")
private val FMT = mapOf("clock" to "HH:mm:ss", "date" to "MM-dd", "datetime" to "MM-dd HH:mm")

private class ShotHost(private val at: Long) : PvHost {
    override fun now() = at
    override fun local(ts: Long, fmt: String): String = DateTimeFormatter.ofPattern(FMT[fmt] ?: FMT.getValue("datetime")).format(Instant.ofEpochMilli(ts).atZone(ZONE))
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class KitGalleryShotsTest {
    @Test
    fun eachKit() {
        val raw = JSONObject(GALLERY.readText())
        val host = ShotHost(raw.getLong("now"))
        val tabs = PvJson.view(raw.getJSONObject("view")).nodes.firstOrNull() as? PvNode.Tabs
        val kits = tabs?.items?.firstOrNull()?.nodes.orEmpty().filterIsInstance<PvNode.Section>().filter { it.title?.startsWith("Kit") == true }
        assertTrue(kits.isNotEmpty(), "组件库数据里没有件: 先跑 npm run gen:kit-gallery")
        File(OUT).mkdirs()
        for (k in kits) shot(k, host)
    }

    private fun shot(k: PvNode.Section, host: PvHost) = runDesktopComposeUiTest(PHONE, SHOT_H) {
        setContent {
            AioaTheme(Appearance(dark = false)) {
                Adaptive(Modifier) {
                    Column(Modifier.width(PHONE.dp).background(Aioa.colors.background).padding(16.dp).testTag(TAG)) {
                        // 每段最后是 用在 / 别这样 / 节点 的说明格子, 截图只要样例
                        PluginViewBody(PluginView(null, k.nodes.dropLast(1)), host)
                    }
                }
            }
        }
        onNodeWithTag(TAG).captureRoboImage("$OUT/${k.title}.png")
    }
}
