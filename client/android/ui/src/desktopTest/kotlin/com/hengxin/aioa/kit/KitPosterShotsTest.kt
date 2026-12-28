package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import java.net.URI
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.jetbrains.skia.Image
import org.json.JSONObject

// 海报墙 (#909 #915) 亮暗两张手机宽截图: 样例与协议单测, Web ?pvmock&posters 同一份 (protocol/fixtures/plugin-view/posters.json);
// 封面经 LocalKitImages 真取 (取不到的那张画占位), 没网时全部是占位, 版面不变
private const val PHONE = 400
private const val SHOT_H = 3400
private const val TAG = "posters"
private const val OUT = "build/outputs/roborazzi/posters"
private const val QUICK_W = PHONE
private const val QUICK_H = 640
private const val QUICK_LABEL = "看完第 5 集"
private val QUICK_POSTER = PvPoster(
    "302189", "86 -不存在的战区-", progress = PvPosterProgress(4, 11, "看到"),
    action = PvAction("open", "打开", mapOf("id" to "302189")), quick = PvAction("watched", QUICK_LABEL, mapOf("id" to "302189", "ep" to 5)),
)
private val FIXTURE = File("../../../protocol/fixtures/plugin-view/posters.json")

private object NoopHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = ""
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

// 先看 build/poster-covers/<文件名> (没网或要走代理的机器上预先放好), 再联网取
private val COVERS = File("build/poster-covers")
private val NetImages = KitImageLoader { url ->
    runCatching {
        val local = File(COVERS, url.substringAfterLast('/'))
        Image.makeFromEncoded(if (local.isFile) local.readBytes() else URI(url).toURL().readBytes()).toComposeImageBitmap()
    }.getOrNull()
}

@OptIn(ExperimentalTestApi::class)
class KitPosterShotsTest {
    private val view = PvJson.view(JSONObject(FIXTURE.readText()).getJSONObject("view"))

    @Test
    fun parsesFixture() {
        val posters = (view.nodes.first() as PvNode.Section).nodes.first() as PvNode.Posters
        assertEquals(7, posters.items.size)
        assertEquals(PvPosterProgress(9, 13, "看到"), posters.items[1].progress)
        assertEquals(PvPosterProgress(42, null, "读到"), posters.items[5].progress)
        assertTrue(posters.items[1].badge?.live == true)
        assertEquals("看完第 10 集", posters.items[1].quick?.label)
        assertEquals(null, posters.items[0].quick)
        assertEquals("看到 9/13", posterProgressText(KitPosterProgress(9, 13, "看到")))
        assertEquals("读到 42", posterProgressText(KitPosterProgress(42, null, "读到")))
        assertEquals(3, kitPosterCols(360f))
        assertEquals(3, kitPosterCols(300f))
        assertEquals(5, kitPosterCols(690f))
        // 第二版 (#2204): 状态标签, 右上角标, #标签, 提示, 封面细条
        val v2 = (view.nodes.last() as PvNode.Section).nodes.first() as PvNode.Posters
        assertEquals(PvPosterTag("在看", true), v2.items[0].tag)
        assertEquals("★ 7.6", v2.items[0].corner)
        assertEquals(listOf("历史", "冒险"), v2.items[0].tags)
        assertEquals("有新话", v2.items[0].hint?.text)
        assertTrue(v2.items[0].progress?.atCover == true)
        assertEquals(PvPosterTag("搁置", false), v2.items[2].tag)
    }

    // 快捷按钮 (#1069): 点它只执行 quick, 不触发整张的 action; 单张的截图看全宽按钮压在进度下面
    @Test
    fun quickOnlyRunsQuick() = runDesktopComposeUiTest(QUICK_W, QUICK_H) {
        val calls = mutableListOf<String>()
        val host = object : PvHost by NoopHost {
            override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) {
                calls += action.call
                done(true)
            }
        }
        val one = PluginView(null, listOf(PvNode.Posters(listOf(QUICK_POSTER))))
        setContent {
            AioaTheme(Appearance(dark = false)) {
                Column(Modifier.width(QUICK_W.dp).background(Aioa.colors.background).padding(16.dp).testTag(TAG)) { PluginViewBody(one, host) }
            }
        }
        waitForIdle()
        onNodeWithText(QUICK_LABEL).performClick()
        waitForIdle()
        assertEquals(listOf("watched"), calls)
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/poster-quick.png")
    }

    @Test
    fun light() = shot(dark = false)

    @Test
    fun dark() = shot(dark = true)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(PHONE, SHOT_H) {
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                CompositionLocalProvider(LocalKitImages provides NetImages) {
                    Adaptive(Modifier) {
                        Column(Modifier.width(PHONE.dp).background(Aioa.colors.background).padding(16.dp).testTag(TAG)) {
                            PluginViewBody(view, NoopHost)
                        }
                    }
                }
            }
        }
        waitForIdle()
        Thread.sleep(3000)
        waitForIdle()
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/posters-${if (dark) "dark" else "light"}.png")
    }
}
