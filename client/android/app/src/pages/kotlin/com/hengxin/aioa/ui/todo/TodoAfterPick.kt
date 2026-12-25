package com.hengxin.aioa.ui.todo

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow

// 编辑待办里选前置 (#1100); 看板的「接下来」是待办插件的插件界面 (#1309)
private const val SEP = " · "

/** 谁派的, 谁在做: "小澪 派给 Codex" / "小澪 派" / "Codex 在做"。 */
fun todoPeople(r: TodoRow): String? = when {
    r.lead != null && r.who != null && r.who != r.lead -> "${r.lead} 派给 ${r.who}"
    r.lead != null -> "${r.lead} 派"
    r.who != null -> "${r.who} 在做"
    else -> null
}

/**
 * 编辑里选前置 (#1100): 同群没结束的待办一行一个, 选中的右边打勾; 会成环的 (以它为前置的后续) 不列。
 * pool 已按同群过滤, picked 是当前选的 id。
 */
@Composable
fun TodoAfterPick(pool: List<TodoRow>, picked: List<String>, onToggle: (TodoRow) -> Unit) {
    if (pool.isEmpty()) return KitQuiet("同群里没有别的没完成的待办可选", icon = "list-checks")
    Column {
        pool.forEach { r ->
            val on = r.id in picked
            KitRow(
                r.title, listOfNotNull(todoPeople(r), r.issue?.let { "#$it" }).joinToString(SEP),
                selected = on, end = { if (on) com.hengxin.hxui.Icon("check", Aioa.colors.accent, 16.dp) },
                onClick = { onToggle(r) },
            )
        }
    }
}
