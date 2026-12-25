package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

private const val TAG = "content"

/** 侧栏手势 (#121): 子页里划不出; 拖到一半松手必须吸附到开或关, 不停在中间。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class HomeShellTest {

    private fun drag(gestures: Boolean, dx: Float, steps: Int): Float {
        val state = HomeShellState()
        var result = -1f
        runDesktopComposeUiTest(400, 800) {
            setContent {
                AioaTheme(Appearance(dark = false)) {
                    HomeShell(state, sidebar = {}, gestures = gestures) { Box(Modifier.fillMaxSize().testTag(TAG)) }
                }
            }
            onNodeWithTag(TAG).performTouchInput {
                down(Offset(20f, 400f))
                repeat(steps) { moveBy(Offset(dx / steps, 0f), delayMillis = 40) }
                up()
            }
            waitForIdle()
            mainClock.advanceTimeBy(2_000)
            waitForIdle()
            result = state.fraction
        }
        return result
    }

    @Test
    fun 慢拖过半松手_吸附到开() = assertEquals(1f, drag(true, 220f, 20))

    @Test
    fun 慢拖不到一半松手_吸附到关() = assertEquals(0f, drag(true, 60f, 20))

    @Test
    fun 拖一半停住再松手_不停在中间() {
        val f = drag(true, 150f, 30)
        assertTrue(f == 0f || f == 1f, "停在了 $f")
    }

    @Test
    fun 子页里划不出() = assertEquals(0f, drag(false, 260f, 10))

    // #167: 侧栏收起时, 点内容里的空白 (顶栏空白处) 不能落到下面侧栏的账号头上 (以前会直接跳进 "我的")
    @Test
    fun 侧栏收起时_点内容空白不落到侧栏() {
        var hit = 0
        runDesktopComposeUiTest(400, 800) {
            setContent {
                AioaTheme(Appearance(dark = false)) {
                    HomeShell(HomeShellState(), sidebar = { Box(Modifier.fillMaxSize().pointerTap { hit++ }) }) {
                        Box(Modifier.fillMaxSize().testTag(TAG))
                    }
                }
            }
            onNodeWithTag(TAG).performTouchInput { down(Offset(120f, 30f)); up() }
            waitForIdle()
        }
        assertEquals(0, hit)
    }
}

