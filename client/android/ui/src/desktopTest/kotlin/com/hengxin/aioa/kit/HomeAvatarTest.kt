package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

private const val W = 412
private const val H = 56
private const val KEY = "u1"
private const val MASCOT_TAG = "mascot:$KEY"

/** 首页右上角头像 (#256): 有账号头像图就画它, 没有就画吉祥物, 不出首字或图标占位。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class HomeAvatarTest {
    private fun solid(color: Color) = ImageBitmap(8, 8).also { Canvas(it).drawRect(0f, 0f, 8f, 8f, Paint().apply { this.color = color }) }

    @Test
    fun 有账号头像时画账号头像() = runDesktopComposeUiTest(W, H) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                CompositionLocalProvider(LocalMascot provides { k, s -> Box(Modifier.size(s).testTag("mascot:$k")) }) {
                    HomeTopBar("今天", {}, solid(Color.Red), KEY)
                }
            }
        }
        onNodeWithTag(MASCOT_TAG, useUnmergedTree = true).assertDoesNotExist()
        val px = onNodeWithTag(HOME_AVATAR_TAG).captureToImage().toPixelMap()
        assertEquals(Color.Red, px[px.width / 2, px.height / 2])
    }

    @Test
    fun 没有账号头像时画吉祥物() = runDesktopComposeUiTest(W, H) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                CompositionLocalProvider(LocalMascot provides { k, s -> Box(Modifier.size(s).testTag("mascot:$k")) }) {
                    HomeTopBar("今天", {}, null, KEY)
                }
            }
        }
        onNodeWithTag(MASCOT_TAG, useUnmergedTree = true).assertExists()
    }

    @Test
    fun 顶栏截图_真实头像() = runDesktopComposeUiTest(W, H) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                CompositionLocalProvider(LocalMascot provides { k, s -> ConvAvatar(mascot(k.hashCode() and 0xFF), k, size = s) }) {
                    HomeTopBar("今天", {}, null, KEY)
                }
            }
        }
        onNodeWithTag(HOME_AVATAR_TAG).captureRoboImage("build/outputs/roborazzi/home_avatar_mascot.png")
    }
}
