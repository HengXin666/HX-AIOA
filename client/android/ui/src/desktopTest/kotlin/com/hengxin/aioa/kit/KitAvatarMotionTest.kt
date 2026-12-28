package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** 动图头像 (#2190, 同 Web #2177): 列表画首帧加 GIF 标 (24dp 以下不画), play (KitAvatarEdit) 画正在播的帧不画标; 静图与没给 motion 一律不画标。 */
private object NoPick : KitImageSource {
    override suspend fun pick(multiple: Boolean): List<KitSourceImage> = emptyList()
    override suspend fun encode(bitmap: ImageBitmap, format: KitImageFormat, quality: Int): ByteArray = ByteArray(0)
}

@OptIn(ExperimentalTestApi::class)
class KitAvatarMotionTest {
    private val still = ImageBitmap(8, 8)
    private val other = ImageBitmap(8, 8)
    private val playing = mutableListOf<ImageBitmap>()

    private val motion = object : KitAvatarMotion {
        override fun animated(photo: ImageBitmap) = photo === still

        @Composable
        override fun frame(photo: ImageBitmap): ImageBitmap {
            playing += photo
            return photo
        }
    }

    private fun tags(content: @Composable () -> Unit): Int {
        var n = -1
        runDesktopComposeUiTest(300, 120) {
            setContent { AioaTheme(Appearance(dark = false)) { KitImagePicker(NoPick) { content() } } }
            waitForIdle()
            n = onAllNodesWithTag(GIF_TAG).fetchSemanticsNodes().size
        }
        return n
    }

    @Test
    fun listShowsFirstFrameWithTagOnlyForGifsBigEnough() {
        val n = tags {
            CompositionLocalProvider(LocalKitAvatarMotion provides motion) {
                Row {
                    KitAvatar("a", 40.dp, Face.Person(still))
                    KitAvatar("b", 40.dp, Face.Agent(null, still))
                    KitAvatar("c", 20.dp, Face.Person(still))
                    KitAvatar("d", 40.dp, Face.Person(other))
                }
            }
        }
        assertEquals(2, n)
        assertTrue(playing.isEmpty(), "列表不播")
    }

    @Test
    fun editEntryPlaysWithoutTag() {
        val n = tags {
            CompositionLocalProvider(LocalKitAvatarMotion provides motion) {
                KitAvatarEdit(Face.Person(still), 64.dp, "头像", onSave = {})
            }
        }
        assertEquals(0, n)
        assertTrue(playing.isNotEmpty(), "资料卡与设置里的头像在播")
    }

    @Test
    fun withoutMotionEverythingIsStill() {
        assertEquals(0, tags { KitAvatar("a", 40.dp, Face.Person(still)) })
    }
}
