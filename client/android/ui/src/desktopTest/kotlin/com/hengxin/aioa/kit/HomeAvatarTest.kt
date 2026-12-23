package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

private const val W = 412
private const val H = 56
private const val KEY = "u1"
private const val PHOTO = "photo"

/** 首页右上角与各处头像 (#256, #394, #462, #469): 有账号头像图就画它 (聊天里自己的消息也是); 没有画中性人形 (FACE_GLYPH), 不按哈希配吉祥物, 不出首字; 只有认不出品牌的 Agent 没图画内置二次元头像 (#757, AnimeFace)。 */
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
    fun 会话行_聊天头像_人与来源画人形_Agent画二次元头像或品牌() = runDesktopComposeUiTest(W, H * 2) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                androidx.compose.foundation.layout.Row {
                    KitAvatar("小明", CONV_AVATAR, Face.Person(null))
                    ChatAvatar(Who("p1", "小明", WhoKind.Person, Color.Gray))
                    KitAvatar("系统", CONV_AVATAR, Face.Other())
                    KitAvatar("1001", CONV_AVATAR, Face.Place(PlaceKind.GROUP))
                    ChatAvatar(Who("a1", "巡检", WhoKind.Agent, Color.Gray))
                    OrbitAvatar(Who("a2", "某 Agent", WhoKind.Agent, Color.Gray), CONV_AVATAR, running = false)
                    KitAvatar("codex", CONV_AVATAR, Face.Agent(AgentBrand.CODEX))
                }
            }
        }
        assertEquals(3, onAllNodesWithTag(FACE_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals(2, onAllNodesWithTag(ANIME_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals(0, onAllNodesWithTag(MASCOT_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun 人有账号头像画头像_没设才画人形() = runDesktopComposeUiTest(W, H) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                androidx.compose.foundation.layout.Row {
                    KitAvatar("小明", CONV_AVATAR, Face.Person(solid(Color.Red)), Modifier.testTag(PHOTO))
                    KitAvatar("阿杰", CONV_AVATAR, Face.Person(null))
                }
            }
        }
        assertEquals(Color.Red, center(PHOTO))
        assertEquals(1, onAllNodesWithTag(FACE_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun 聊天室里自己和别人的消息都画账号头像() = runDesktopComposeUiTest(W, H * 8) {
        val me = Who("u-me", "我", WhoKind.Me, Color.Gray)
        val peer = Who("u-2", "小红", WhoKind.Person, Color.Gray)
        val room = ChatRoomState(me) { "20:00" }.apply {
            append(ChatMsg("m1", peer, "在吗", "20:00"), animate = false)
            append(ChatMsg("m2", me, "在", "20:01"), animate = false)
        }
        // 同 App 的 GroupRoomParts / CaRoom: 每个人都按账号给头像图, 自己也是
        val photos = mapOf(me.id to solid(Color.Blue), peer.id to solid(Color.Green))
        val handler = object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, Face.Person(photos[who.id]), Modifier.testTag(who.id)) }
        }
        setContent { AioaTheme(Appearance(dark = true)) { ChatRoom(room, handler, "群") } }
        assertEquals(Color.Blue, center(me.id))
        assertEquals(Color.Green, center(peer.id))
        onNodeWithTag(FACE_TAG, useUnmergedTree = true).assertDoesNotExist()
    }

    private fun androidx.compose.ui.test.ComposeUiTest.center(tag: String): Color {
        val px = onNodeWithTag(tag, useUnmergedTree = true).captureToImage().toPixelMap()
        return px[px.width / 2, px.height / 2]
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
