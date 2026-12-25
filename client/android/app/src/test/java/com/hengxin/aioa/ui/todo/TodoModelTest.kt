package com.hengxin.aioa.ui.todo

import com.hengxin.aioa.kit.TodoRow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 待办的提醒键与文案 (#105); 看板, 精简列表与重点卡在协议 (todo-board-model.ts, todo-list-view.ts), 由服务端单测核对 (#1309 #1311)。 */
class TodoModelTest {
    private val hour = 3_600_000L
    private val day = 24 * hour
    private fun row(id: String, area: String? = null, repo: String? = null, due: Long? = null, remind: Int? = null, star: Boolean = false, state: String = TodoRow.STATE_OPEN, lead: String? = null) =
        TodoRow(id, id, null, state, 2, null, 0, created = 1, repo = repo, channel = "plugin-todo", area = area, due = due, remind = remind, star = star, lead = lead, leadId = lead?.let { "tok-$it" })

    @Test
    fun 提醒键与服务端去重键一致_完成的不提醒() {
        val due = 10 * day
        val plan = alarmPlan(row("t-1", due = due, remind = 15))!!
        assertEquals("todo:plugin-todo:t-1:${due - 15 * 60_000}", plan.key)
        assertNull(alarmPlan(row("t-2", due = due, remind = 15, state = TodoRow.STATE_DONE)))
        assertNull(alarmPlan(row("t-3", due = due)))
    }

    @Test
    fun 周期文案与新建_id() {
        assertEquals("每月", everyText("month", 1))
        assertEquals("每 2 周", everyText("week", 2))
        assertTrue(newTodoId().startsWith("m-"))
    }
}
