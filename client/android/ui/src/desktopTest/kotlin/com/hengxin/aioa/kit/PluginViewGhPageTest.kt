package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import com.hengxin.aioa.ui.pview.PvJson
import org.json.JSONObject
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

// GitHub 插件界面 (#1361): 仓库与 CI, Actions 额度, 今天, 选择仓库由 github 插件出界面 (安卓 GitHub 页 #1776 起恢复手写, 不画这些插槽, 这里只验通用渲染); 样例是 server/test/github-page-view.test.ts 出的真界面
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

// GitHub 页 (#1361): 整页是 github 插件的界面, 宿主只画插槽外框 (同 App GithubPage 的 PluginSlotBlocks: 每个挂载一张 KitBlock);
// 样例是 server/test/github-page-view.test.ts 出的真界面 (protocol/fixtures/plugin-view/github-page.json), 不再复刻手写页
private val GH_PAGE_FX = JSONObject(File("../../../protocol/fixtures/plugin-view/github-page.json").readText())

private object GhPageNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-24"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

/** 插槽里的一个挂载: 外框标题与图标同 plugin.json 的挂载, 内容是样例里那份界面。 */
@Composable
private fun GhMount(title: String, icon: String, key: String) =
    KitBlock(title, icon = icon) { PluginViewBody(PvJson.view(GH_PAGE_FX.getJSONObject(key)), GhPageNoHost) }

/** GitHub 页: res.detail (Actions 额度, 仓库与 CI) 在上, overview.card (今天) 在下。 */
@Composable
private fun GithubPluginPage() {
    KitPage("GitHub", Modifier.fillMaxSize(), onBack = {}) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
            GhMount("Actions 额度", "gauge", "quota")
            GhMount("仓库", "github", "repos")
            GhMount("GitHub 今天", "github", "today")
        }
    }
}

/** 选择仓库: 本插件的 app.page (同 App PluginSlotPage: KitPage 标题 = 挂载 title, 说明 = summary)。 */
@Composable
private fun GithubPluginPickPage() {
    KitPage("选择仓库", Modifier.fillMaxSize(), subtitle = "勾选要在 GitHub 页显示的仓库", icon = "list-checks", onBack = {}) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            PluginViewBody(PvJson.view(GH_PAGE_FX.getJSONObject("pick")), GhPageNoHost)
        }
    }
}
