package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.TodoRow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

// 先后依赖与「接下来」(#1100): 与协议 todo-next.ts 的单测 (server/test/todo-next.test.ts) 读同一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/todo/next.json").readText())

private fun JSONArray?.strings(): List<String> = (0 until (this?.length() ?: 0)).map { this!!.getString(it) }

private fun rowOf(o: JSONObject, channel: String = "g") = TodoRow(
    id = o.getString("id"), title = o.getString("title"), note = null, state = o.getString("state"), prio = o.getInt("prio"), src = null,
    updated = o.getLong("updated"), created = o.getLong("created"), due = if (o.has("due")) o.getLong("due") else null,
    star = o.optBoolean("star"), after = o.optJSONArray("after").strings(), channel = channel,
)

private val ITEMS = FX.getJSONArray("items").let { a -> (0 until a.length()).map { rowOf(a.getJSONObject(it)) } }

class TodoNextTest {
    @Test
    fun 流转状态同协议() {
        val got = todoFlow(ITEMS)
        val want = FX.getJSONObject("flow")
        for (id in want.keys()) {
            val w = want.getJSONObject(id)
            assertEquals(TodoFlow(TodoFlowStatus.valueOf(w.getString("status").uppercase()), w.getJSONArray("waiting").strings(), w.getJSONArray("unlocks").strings()), got[id], id)
        }
        assertEquals(want.length(), got.size)
    }

    @Test
    fun 接下来的顺序同协议() {
        assertEquals(FX.getJSONArray("next").strings(), nextOrder(ITEMS, todoFlow(ITEMS)).map { it.id })
    }

    @Test
    fun 前置校验同协议() {
        val cases = FX.getJSONArray("afterError")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val want = if (c.isNull("error")) null else c.getString("error")
            assertEquals(want, afterError(ITEMS, c.getString("id"), c.getJSONArray("after").strings()), c.toString())
        }
    }

    @Test
    fun 跨群各算各的() {
        // 两个群里同 id 的待办互不影响: 群 g 的 c 等 a, 群 y 里没有 a 所以 c 能做
        val board = TodoNextBoard.of(ITEMS + ITEMS.filter { it.id == "c" }.map { it.copy(channel = "y") })
        assertEquals(listOf("y"), board.next.filter { it.id == "c" }.map { it.channel })
        assertEquals(listOf("g"), board.blocked.filter { it.id == "c" }.map { it.channel })
        assertEquals(listOf("待办 a"), board.waitingTitles(ITEMS.first { it.id == "c" }))
        assertEquals(ITEMS.count { it.finished }, board.done)
    }
}
