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
import kotlin.test.assertNotEquals

private const val W = 412
private const val H = 56
private const val KEY = "u1"

/** 首页右上角头像 (#256, #394): 有账号头像图就画它, 没有就画组件库自带的吉祥物图, 不出首字或图标占位。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class HomeAvatarTest {
    private fun solid(color: Color) = ImageBitmap(8, 8).also { Canvas(it).drawRect(0f, 0f, 8f, 8f, Paint().apply { this.color = color }) }

    @Test
    fun 有账号头像时画账号头像() = runDesktopComposeUiTest(W, H) {
        setContent { AioaTheme(Appearance(dark = true)) { HomeTopBar("今天", {}, solid(Color.Red), KEY) } }
        onNodeWithTag(MASCOT_TAG, useUnmergedTree = true).assertDoesNotExist()
        val px = onNodeWithTag(HOME_AVATAR_TAG).captureToImage().toPixelMap()
        assertEquals(Color.Red, px[px.width / 2, px.height / 2])
    }

    @Test
    fun 没有账号头像时画吉祥物() = runDesktopComposeUiTest(W, H) {
        setContent { AioaTheme(Appearance(dark = true)) { HomeTopBar("今天", {}, null, KEY) } }
        onNodeWithTag(MASCOT_TAG, useUnmergedTree = true).assertExists()
        // 是真图 (看板娘), 不是纯色圆: 头像里取几点颜色不全一样
        val px = onNodeWithTag(HOME_AVATAR_TAG).captureToImage().toPixelMap()
        val samples = listOf(px[px.width / 2, px.height / 2], px[px.width / 3, px.height / 3], px[px.width / 2, px.height * 2 / 3])
        assertNotEquals(1, samples.toSet().size)
    }

    @Test
    fun 会话行_聊天头像_Agent_没图都是吉祥物或品牌() = runDesktopComposeUiTest(W, H * 2) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                androidx.compose.foundation.layout.Row {
                    ConvAvatar(null, "开发群")
                    ChatAvatar(Who("p1", "小明", WhoKind.Person, Color.Gray))
                    ChatAvatar(Who("a1", "巡检", WhoKind.Agent, Color.Gray))
                    OrbitAvatar(Who("a2", "某 Agent", WhoKind.Agent, Color.Gray), CONV_AVATAR, running = false)
                    KitAvatar("codex", CONV_AVATAR, brand = AgentBrand.CODEX)
                }
            }
        }
        assertEquals(4, onAllNodesWithTag(MASCOT_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun 两端同一个哈希选吉祥物() {
        // 与 Web client/web/src/ui/kit/avatar.check.tsx 的 PARITY 同一组种子与结果
        assertEquals(listOf(3, 2, 0, 0, 10), listOf("u1", "开发群", "codex", "小明", "p1").map(::mascotIndex))
    }

    @Test
    fun 顶栏截图_真实头像() = runDesktopComposeUiTest(W, H) {
        setContent { AioaTheme(Appearance(dark = true)) { HomeTopBar("今天", {}, null, KEY) } }
        onNodeWithTag(HOME_AVATAR_TAG).captureRoboImage("build/outputs/roborazzi/home_avatar_mascot.png")
    }
}
