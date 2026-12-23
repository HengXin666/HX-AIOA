package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.hengxin.aioa.proto.DM_PROJECT_ID
import com.hengxin.aioa.proto.DM_PROJECT_NAME
import com.hengxin.aioa.proto.switchTree
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 切换弹层的项目树 (#404): 点开工作区与更多后, 树里每个项目点一下都切进它, 当前项目跟着换
@OptIn(ExperimentalTestApi::class)
class WorkspaceTreeTest {
    private val names = SHOT_PROJECTS.projects.associate { it.id to it.name.ifEmpty { DM_PROJECT_NAME } }

    /** 同 App SwitchSheet: 树从 ProjectsView 算, 点项目 = 切过去 (当前跟着换)。 */
    @Composable
    private fun Host(picks: MutableList<String>, ws: MutableList<String>, longs: MutableList<String>) {
        var current by androidx.compose.runtime.remember { mutableStateOf(DM_PROJECT_ID) }
        Column {
            WorkspaceTree(
                SHOT_PROJECTS.switchTree(emptyMap(), current),
                onPick = { picks += it; current = it },
                onStar = {},
                onLong = { longs += it },
                onWorkspace = { ws += it },
            )
        }
    }

    @Test
    fun 展开之后每个项目点一下都切进去() = runDesktopComposeUiTest(412, 1600) {
        val picks = mutableListOf<String>()
        setContent { AioaTheme(Appearance(dark = true)) { Host(picks, mutableListOf(), mutableListOf()) } }
        onNodeWithText("更多 2 个").performClick()
        val all = SHOT_PROJECTS.projects.map { it.id }
        all.forEach { id ->
            onNodeWithText(names.getValue(id)).performClick()
            waitForIdle()
        }
        assertEquals(all, picks)
    }

    @Test
    fun 收起时只露星标当前与最近三个_更多点开全部_工作区可收起() = runDesktopComposeUiTest(412, 1600) {
        setContent { AioaTheme(Appearance(dark = true)) { Host(mutableListOf(), mutableListOf(), mutableListOf()) } }
        listOf("产品研发", "AI开发", "测试组", "文档组", "家里服务器").forEach { onNodeWithText(it).assertExists() }
        listOf("运维组", "设计组").forEach { onNodeWithText(it).assertDoesNotExist() }
        onNodeWithText("更多 2 个").performClick()
        listOf("运维组", "设计组").forEach { onNodeWithText(it).assertExists() }
        onNodeWithText("收起").performClick()
        onNodeWithText("运维组").assertDoesNotExist()
        onNodeWithText("HX-AIOA").performClick()
        listOf("产品研发", "AI开发", "更多 2 个").forEach { onNodeWithText(it).assertDoesNotExist() }
        onNodeWithText("家里服务器").assertExists()
        onNodeWithText("HX-AIOA").performClick()
        onNodeWithText("AI开发").assertExists()
    }

    @Test
    fun 页签与筛选在同一行_页签靠左筛选靠右() = runDesktopComposeUiTest(412, 400) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                KitTabs(WsTab.entries.map { KitTab(it.name, it.label) }, WsTab.PROJECTS.name, {}, trailing = { KitSegment(WsFilter.entries, WsFilter.ALL, { it.label }, {}) }) {}
            }
        }
        val tab = onNodeWithText("插件").getUnclippedBoundsInRoot()
        val seg = onNodeWithText("最近").getUnclippedBoundsInRoot()
        assertTrue(tab.top < seg.bottom && seg.top < tab.bottom, "页签 $tab 与筛选 $seg 不在同一行")
        assertTrue(tab.right < seg.left, "筛选应在页签右侧")
    }

    @Test
    fun 星标与最近筛选只留符合的_空了给空态() = runDesktopComposeUiTest(412, 1600) {
        var filter by mutableStateOf(WsFilter.STARRED)
        var tree by mutableStateOf(SHOT_PROJECTS.switchTree(mapOf("AI开发 总群" to 5L, "巡检" to 9L), SHOT_PROJECT))
        setContent { AioaTheme(Appearance(dark = true)) { Column { WorkspaceTree(tree, {}, {}, {}, {}, filter = filter) } } }
        listOf("AI开发", "家里服务器").forEach { onNodeWithText(it).assertExists() }
        listOf("产品研发", "测试组", "更多 2 个", DM_PROJECT_NAME).forEach { onNodeWithText(it).assertDoesNotExist() }
        filter = WsFilter.RECENT
        waitForIdle()
        listOf("AI开发", "家里服务器").forEach { onNodeWithText(it).assertExists() }
        onNodeWithText("文档组").assertDoesNotExist()
        tree = WsTree(emptyList(), emptyList())
        waitForIdle()
        onNodeWithText("最近没有活跃的项目").assertExists()
        filter = WsFilter.STARRED
        waitForIdle()
        onNodeWithText("还没有星标的项目, 点行尾的星收藏").assertExists()
    }

    @Test
    fun 工作区菜单与项目长按把设置入口交给宿主() = runDesktopComposeUiTest(412, 1600) {
        val ws = mutableListOf<String>()
        val longs = mutableListOf<String>()
        setContent { AioaTheme(Appearance(dark = true)) { Host(mutableListOf(), ws, longs) } }
        onNodeWithContentDescription("HX-AIOA 工作区菜单").performClick()
        onNodeWithText("家里").performTouchInput { longClick() }
        onNodeWithText("AI开发").performTouchInput { longClick() }
        assertEquals(listOf("w:hxoa", "w:home"), ws)
        assertEquals(listOf("j:ai"), longs)
        // 点 ⋯ 不顺带收起工作区
        onNodeWithText("AI开发").assertExists()
    }
}
