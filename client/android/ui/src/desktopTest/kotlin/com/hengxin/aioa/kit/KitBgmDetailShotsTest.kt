package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.json.JSONObject

// 番剧详情改版 (#2204) 手机宽截图: 状态下拉, 我的评价与十星弹层 (底部弹出), 剧集格四态与讨论数, 插件主色;
// 样例与 Web ?pvmock&bgmdetail 同一份 (protocol/fixtures/plugin-view/bgm-detail.json, 服务端 bgm 详情真实生成)
private const val PHONE = 400
private const val SHOT_H = 1200
private const val TAG = "bgm-detail"
private const val OUT = "build/outputs/roborazzi/bgm-detail"
private const val STATUS = "● 在看 ▾"
private const val SHEET = "★ 改评分 / 短评"
private val FIXTURE = File("../../../protocol/fixtures/plugin-view/bgm-detail.json")

private object BgmHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = ""
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class KitBgmDetailShotsTest {
    private val view = PvJson.view(JSONObject(FIXTURE.readText()).getJSONObject("view"))

    @Test
    fun parsesFixture() {
        assertEquals("#ff88ff", view.accent)
        val mine = view.nodes.first() as PvNode.Section
        val status = (mine.nodes.first() as PvNode.Actions).items.first()
        assertEquals(STATUS, status.label)
        assertEquals(listOf("想看", "✓ 在看", "看过", "搁置", "抛弃", "取消收藏"), status.menu.map { it.label })
        val watched = status.menu[2]
        assertEquals("全部标看过", watched.yes)
        assertEquals("只改状态", watched.alt?.label)
        val review = (view.nodes[1] as PvNode.Section).nodes.last() as PvNode.Form
        assertEquals(SHEET, review.sheet)
        assertEquals("stars", review.fields.first().type)
        assertEquals(10, review.fields.first().max)
        val grid = (view.nodes[2] as PvNode.Section).nodes.first() as PvNode.Grid
        assertTrue(grid.items[0].on)
        assertTrue(grid.items[8].next)
        assertEquals("1.2k", grid.items[5].count)
        assertTrue(grid.items[11].dim && grid.items[11].action == null)
        assertEquals(5, grid.menu.size)
        assertEquals(Color(0xFFFF88FF), accentOf("#ff88ff"))
        assertEquals(null, accentOf("pink"))
    }

    @Test
    fun dark() = shot("detail-dark") {}

    @Test
    fun statusMenu() = shot("detail-menu") { onNodeWithText(STATUS).performClick() }

    @Test
    fun reviewSheet() = shot("detail-sheet") { onNodeWithText(SHEET).performClick() }

    private fun shot(name: String, step: androidx.compose.ui.test.ComposeUiTest.() -> Unit) = runDesktopComposeUiTest(PHONE, SHOT_H) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                Adaptive(Modifier) {
                    Column(Modifier.width(PHONE.dp).background(Aioa.colors.background).padding(16.dp).testTag(TAG)) { PluginViewBody(view, BgmHost) }
                }
            }
        }
        waitForIdle()
        step()
        waitForIdle()
        Thread.sleep(800)
        waitForIdle()
        File(OUT).mkdirs()
        // 下拉与弹层是另一个根, 取最上层的根截 (同 TopicRefShotTest)
        onAllNodes(isRoot()).onLast().captureRoboImage("$OUT/$name.png")
    }
}
