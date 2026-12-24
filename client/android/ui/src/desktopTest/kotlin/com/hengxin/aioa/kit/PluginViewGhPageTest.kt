package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertTrue

// GitHub 页 (#1361): 仓库与 CI, Actions 额度, 今天, 选择仓库都由 github 插件出界面, 两端只画插槽; 样例是 server/test/github-page-view.test.ts 出的真界面
// GitHub 页与选择仓库两栏并排, 手机宽, 亮暗各一张
private const val PHONE = 412
private const val SHOT_W = PHONE * 2 + 8
private const val SHOT_H = 1900
private const val TAG = "ghp"
private const val OUT = "build/outputs/roborazzi/ghp"

@OptIn(ExperimentalTestApi::class)
class PluginViewGhPageTest {
    @Test fun ghpDark() = shot(true)
    @Test fun ghpLight() = shot(false)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(SHOT_W, SHOT_H) {
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Row(Modifier.testTag(TAG).background(Aioa.colors.background), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        Box(Modifier.width(PHONE.dp).height(SHOT_H.dp).background(Aioa.colors.page)) { GithubPluginPage() }
                        Box(Modifier.width(PHONE.dp).height(SHOT_H.dp).background(Aioa.colors.page)) { GithubPluginPickPage() }
                    }
                }
            }
        }
        waitForIdle()
        for (t in listOf("Actions 额度", "本月已用", "HX-AIOA", "CI 失败", "立即同步", "选择关注的仓库", "GitHub 今天", "已关注", "HengXin666/hx-notes")) {
            assertTrue(onAllNodesWithText(t, substring = true).fetchSemanticsNodes().isNotEmpty(), t)
        }
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/ghp-${if (dark) "dark" else "light"}.png")
    }
}
