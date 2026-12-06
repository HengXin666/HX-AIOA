package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

private const val W = 412
private const val H = 56
private const val KEY = "u1"

/** 首页右上角与各处头像 (#256, #394, #462): 有账号头像图就画它; 没有画中性人形 (FACE_GLYPH), 不按哈希配吉祥物, 不出首字。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class HomeAvatarTest {
    private fun solid(color: Color) = ImageBitmap(8, 8).also { Canvas(it).drawRect(0f, 0f, 8f, 8f, Paint().apply { this.color = color }) }

    @Test
    fun 有账号头像时画账号头像() = runDesktopComposeUiTest(W, H) {
        setContent { AioaTheme(Appearance(dark = true)) { HomeTopBar("今天", {}, solid(Color.Red), KEY) } }
        onNodeWithTag(FACE_TAG, useUnmergedTree = true).assertDoesNotExist()
        val px = onNodeWithTag(HOME_AVATAR_TAG).captureToImage().toPixelMap()
        assertEquals(Color.Red, px[px.width / 2, px.height / 2])
    }

    @Test
    fun 没有账号头像时画中性人形() = runDesktopComposeUiTest(W, H) {
        setContent { AioaTheme(Appearance(dark = true)) { HomeTopBar("今天", {}, null, KEY) } }
        onNodeWithTag(FACE_TAG, useUnmergedTree = true).assertExists()
        onNodeWithTag(MASCOT_TAG, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun 会话行_聊天头像_Agent_没图都是人形或品牌() = runDesktopComposeUiTest(W, H * 2) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                androidx.compose.foundation.layout.Row {
                    ConvAvatar(null, "小明")
                    ChatAvatar(Who("p1", "小明", WhoKind.Person, Color.Gray))
                    ChatAvatar(Who("a1", "巡检", WhoKind.Agent, Color.Gray))
                    OrbitAvatar(Who("a2", "某 Agent", WhoKind.Agent, Color.Gray), CONV_AVATAR, running = false)
                    KitAvatar("codex", CONV_AVATAR, brand = AgentBrand.CODEX)
                }
            }
        }
        assertEquals(4, onAllNodesWithTag(FACE_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals(0, onAllNodesWithTag(MASCOT_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun 两端同一个兜底图形() {
        // 与协议 ui-kit.ts FACE_GLYPH / PLACE_GLYPH 同值 (tools/check-avatars.ts 也核对源文件)
        assertEquals("user", FACE_GLYPH)
        assertEquals(listOf("building-2", "layers", "hash", "messages-square"), PlaceKind.entries.map { it.glyph })
    }

    @Test
    fun 云Agent账号形象两端同一个哈希() {
        // 与 Web client/web/src/ui/kit/avatar.check.tsx 的 PARITY 同一组种子与结果
        assertEquals(listOf(3, 2, 0, 0, 10), listOf("u1", "开发群", "codex", "小明", "p1").map(::mascotIndex))
    }

    @Test
    fun 顶栏截图_没有头像() = runDesktopComposeUiTest(W, H) {
        setContent { AioaTheme(Appearance(dark = true)) { HomeTopBar("今天", {}, null, KEY) } }
        onNodeWithTag(HOME_AVATAR_TAG).captureRoboImage("build/outputs/roborazzi/home_avatar_face.png")
    }
}
