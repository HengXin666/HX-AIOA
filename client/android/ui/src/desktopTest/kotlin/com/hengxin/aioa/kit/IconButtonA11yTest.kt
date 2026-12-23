package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.runDesktopComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals

private const val W = 412
private const val H = 400

/** 顶栏与 dock 的图标按钮 (#322): TalkBack 读得出中文名字, 双击 (语义点击) 能执行。 */
@OptIn(ExperimentalTestApi::class)
class IconButtonA11yTest {
    @Test
    fun 顶栏图标按钮都有中文名且可点() = runDesktopComposeUiTest(W, H) {
        val hits = mutableListOf<String>()
        setContent {
            AioaTheme(Appearance(dark = true)) {
                Column {
                    HomeTopBar("HX-AIOA", false, { hits += "menu" }, {}, false, { hits += "more" }, dot = true)
                    PageBar("群设置", { hits += "back" }, action = PageAction("刷新", "refresh-cw") { hits += "refresh" })
                    ChatHeader("开发群", 3, "在线", onMore = { hits += "chat" })
                    HomeTopBar("今天", { hits += "avatar" }, null, "u1")
                    IslandDock(IslandSpec("circle-plus", "新建"), IslandSpec("menu", "切换项目", text = "HX-AIOA"), IslandSpec("bell", "需要我知道的事", 2), null, { hits += it.name }, backdrop = null)
                }
            }
        }
        val labels = listOf("菜单, 有未读", "更多", "返回", "刷新", "会话设置", "我", "新建", "切换项目, HX-AIOA", "需要我知道的事, 2 条")
        labels.forEach { onNodeWithContentDescription(it).assertHasClickAction().performSemanticsAction(SemanticsActions.OnClick) }
        assertEquals(listOf("menu", "more", "back", "refresh", "chat", "avatar", "Start", "Switch", "Bell"), hits)
    }

    @Test
    fun 常用图标的默认读法() {
        assertEquals("返回", iconLabel("chevron-left"))
        assertEquals("更多", iconLabel("ellipsis"))
        assertEquals("按钮", iconLabel("没登记的图标"))
    }
}
