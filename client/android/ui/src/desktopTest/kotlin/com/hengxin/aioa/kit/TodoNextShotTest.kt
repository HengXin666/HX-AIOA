package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.TodoNextBoard
import com.hengxin.aioa.ui.todo.TodoAfterPick
import com.hengxin.aioa.ui.todo.TodoNextActs
import com.hengxin.aioa.ui.todo.todoNextItems
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 待办「接下来」(#1100): 画 pages 里的真视图 (todoNextItems, TodoAfterPick), 顶上分段与筛选同 App TodoBoard; 与 24-todo-board 同尺寸同目录, 前后对照
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val NOW = 1_766_400_000_000L
private const val HOUR = 3_600_000L
private const val GROUP = "plugin-todo"

private fun todo(id: String, title: String, state: String = TodoRow.STATE_OPEN, prio: Int = 2, after: List<String> = emptyList(), lead: String? = null, who: String? = null, issue: Int? = null, due: Long? = null, star: Boolean = false, created: Long = 0) =
    TodoRow(id, title, null, state, prio, null, NOW, created = NOW - created * HOUR, issue = issue, ghOpen = issue?.let { true }, channel = GROUP, due = due, star = star, lead = lead, who = who, after = after)

private val ROWS = listOf(
    todo("p1", "protocol 加 after 字段与 todoFlow", TodoRow.STATE_DOING, lead = "小茜", who = "Codex", issue = 1100, due = NOW + 3 * HOUR, created = 9),
    todo("p2", "安卓待办本地缓存, 打开先画", lead = "小茜", who = "安卓子 Agent", star = true, created = 8),
    todo("p3", "Web 接下来视图换 HX-UI", after = listOf("p1"), lead = "小茜", who = "Web 子 Agent", issue = 1100, created = 7),
    todo("p4", "合成 PR 附前后截图", after = listOf("p1", "p2"), lead = "小茜", created = 6),
    todo("p5", "交水电费", due = NOW + 50 * HOUR, created = 5),
    todo("p6", "给猫约体检", prio = 3, created = 4),
    todo("p7", "整理派活看板旧数据", TodoRow.STATE_HOLD, created = 3),
    todo("p8", "看板按派活方分组", TodoRow.STATE_DONE, lead = "小澪", created = 20),
    todo("p9", "额度预警同组切换", TodoRow.STATE_DONE, lead = "白泽", created = 30),
)

private val ACTS = TodoNextActs({}, {}, {})

/** 顶上同 App: 分段 接下来 / 派活方 / 看板 / 列表, 下面一排筛选 (接下来里没有 "已完成 隐藏")。 */
@Composable
private fun Header() {
    KitSegment(listOf("接下来", "派活方", "看板", "列表"), "接下来", { it }, {}, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), fill = true)
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Chip("全部分区", false, "layers") {}
        Chip("重点", false, "star") {}
        Chip("筛选", false, "sliders-horizontal") {}
    }
}

@Composable
fun TodoNextShot(unfold: Set<String> = emptySet()) {
    val board = TodoNextBoard.of(ROWS)
    Column(Modifier.fillMaxSize()) {
        Header()
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp)) { todoNextItems(board, NOW, unfold, {}, ACTS) }
    }
}

/** 编辑里的前置 (同 App TodoEdit 的 AfterRow): 展开后列同群没结束的, 已选的打勾; p4 等着 p1 与 p2。 */
@Composable
fun TodoAfterShot() {
    val me = ROWS.first { it.id == "p4" }
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("编辑待办", c.text, 17)
        Field(me.title, {}, Modifier.fillMaxWidth(), label = "要做什么")
        Paragraph("前置", c.textSecondary, 12, modifier = Modifier.padding(top = 6.dp))
        KitRowGroup {
            KitRow("等 ${me.after.size} 条做完", ROWS.filter { it.id in me.after }.joinToString("、") { it.title }, lead = { GlassGlyph("link") }, open = true, onClick = {})
            TodoAfterPick(ROWS.filter { !it.finished && it.id != me.id }, me.after) {}
        }
    }
}

class TodoNextShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun 接下来() = shot("24-todo-next") { TodoNextShot() }
    @Test fun 接下来_展开在等前置() = shot("24-todo-next-blocked") { TodoNextShot(setOf(com.hengxin.aioa.ui.todo.FOLD_BLOCKED)) }
    @Test fun 编辑_选前置() = shot("24-todo-edit-after") { TodoAfterShot() }
}
