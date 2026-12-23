package com.hengxin.aioa.kit

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.hengxin.hxui.*
import kotlin.test.Test

// 云 Agent 账号分组 (app AccountGroups) 的组合形状: app 的页面跑不了桌面单测, 这里照它的循环写一份, 点分组头只重组这一层
private data class LoopGroup(val id: String, val rows: List<String>, val collapsed: Boolean)

private val LOOP_GROUPS = listOf(
    LoopGroup("a", listOf("a1", "a2"), true),
    LoopGroup("b", listOf("b1", "b2", "b3"), false),
    LoopGroup("c", emptyList(), true),
    LoopGroup("u", listOf("u1"), false),
)
private val TOGGLES = listOf("a", "b", "c", "u", "b", "a", "c")
private const val ROUNDS = 3

@Composable
private fun LoopGroups(groups: List<LoopGroup>) {
    val c = Aioa.colors
    val shut = remember { mutableStateMapOf<String, Boolean>() }
    if (groups.isEmpty()) return Text("没有分组", c.text, 13)
    groups.forEach { g ->
        val hidden = g.rows.isEmpty() && g.id == "u"
        if (!hidden) key(g.id) {
            val closed = shut[g.id] ?: g.collapsed
            Text("分组 ${g.id}", c.text, 13, Modifier.clickable { shut[g.id] = !closed })
            if (!closed) ListGroup {
                if (g.rows.isEmpty()) Text("空分组", c.textSecondary, 12)
                g.rows.forEach { r -> key(r) { Text(r, c.text, 13) } }
            }
        }
    }
}

@OptIn(ExperimentalTestApi::class)
class GroupLoopTest {
    @Test
    fun 反复展开收起分组不崩() = runDesktopComposeUiTest(412, 1600) {
        setContent { AioaTheme(Appearance(dark = true)) { Column { LoopGroups(LOOP_GROUPS) } } }
        repeat(ROUNDS) {
            TOGGLES.forEach { id ->
                onNodeWithText("分组 $id").performClick()
                waitForIdle()
            }
        }
        onNodeWithText("b1").assertExists()
    }
}
