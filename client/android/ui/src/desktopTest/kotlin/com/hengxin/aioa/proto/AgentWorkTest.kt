package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 切点 ui.chat.agent.work (#789): 与协议 agentWorkOf 同输入同结果, 样例由 tools/gen-agent-work.mjs 跑协议实现生成
private val FX = JSONArray(File("../../../protocol/fixtures/progress-card/work.json").readText())
private const val RATIO_EPS = 1e-6

private fun JSONArray?.objects(): List<JSONObject> = this?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty()

private fun workOf(input: JSONObject): AgentWork? {
    val bot = input.getJSONObject("bot")
    val cards = input.optJSONArray("cards").objects().map { it.getString("from") to ProgressCards.parse(it.getJSONObject("card"))!! }
    return AgentWorks.of(bot.getString("id"), ProgressCards.parse(bot.optJSONObject("card")), ProgressCards.progress(bot.optJSONObject("progress")), cards, input.optString("live").ifEmpty { null })
}

/** 写成协议 AgentWork 的 JSON 形状 (没有的字段不写, ratio 另比), 好与样例逐字比。 */
private fun AgentWork.toJson(): JSONObject = JSONObject().apply {
    issue?.let { put("issue", it) }
    put("title", title)
    url?.let { put("url", it) }
    put("state", JSONObject().put("key", key).put("label", state.text).put("tone", state.tone))
    step?.let { put("step", it) }
    stepTitle?.let { put("stepTitle", it) }
    note?.let { put("note", it) }
    pr?.let { put("pr", JSONObject().put("number", it.number).put("url", it.url)) }
    put("line", line)
    put("at", at)
    if (fresh) put("fresh", true)
    if (todo.isNotEmpty()) put("todo", JSONArray(todo.map { JSONObject().put("text", it.text).put("state", it.state) }))
}

class AgentWorkTest {
    @Test
    fun 与协议样例逐例相同() {
        assertTrue(FX.length() > 0)
        for (c in FX.objects()) {
            val name = c.getString("name")
            val found = workOf(c.getJSONObject("input"))
            val want = c.optJSONObject("expect")
            if (want == null) {
                assertNull(found, name)
                continue
            }
            val got = assertNotNull(found, name)
            val ratio = want.opt("ratio") as? Number
            assertEquals(ratio == null, got.ratio == null, "$name: ratio 有无")
            if (ratio != null) assertEquals(ratio.toDouble(), got.ratio!!.toDouble(), RATIO_EPS, "$name: ratio")
            want.remove("ratio")
            assertTrue(want.similar(got.toJson()), "$name\n要: $want\n得: ${got.toJson()}")
            assertEquals(c.getBoolean("busy"), AgentWorks.busy(got), "$name: busy")
        }
    }

    @Test
    fun 卡收了回到原样() {
        val open = ProgressCard(12, "Codex", "working", step = ProgressStep(1, 4), at = 10)
        assertNotNull(AgentWorks.of("ctx:a", open, null, emptyList()))
        assertNull(AgentWorks.of("ctx:a", open, null, listOf("ctx:a" to open.copy(state = "done", at = 20))), "同一个 issue 合入收卡后不再显示")
        assertNull(AgentWorks.of("ctx:a", open.copy(state = "done"), null, emptyList()))
    }

    @Test
    fun 成员行次行与行尾标签() {
        val w = AgentWorks.of("ctx:a", ProgressCard(12, "Codex", "working", title = "标题", step = ProgressStep(2, 4), at = 1), null, emptyList())!!
        assertEquals("#12 · 第 3/4 步", AgentWorks.sub(w), "次行不再写状态词")
        assertEquals(0.75, w.fill!!.toDouble(), RATIO_EPS, "进度条按正在做的第 3/4 步填, 与文字一致")
        assertEquals("工作中", AgentWorks.badge(w, online = true)?.text)
        assertNull(AgentWorks.badge(w, online = false), "离线时不写工作中, 由行写离线")
        val b = AgentWorks.of("ctx:a", ProgressCard(3, "Codex", "blocked", blocker = "等你定配色", at = 1), null, emptyList())!!
        assertEquals("需要你看", AgentWorks.badge(b, online = false)?.text, "需要你看总显示")
        assertEquals("#3", AgentWorks.sub(b))
        val p = AgentWorks.of("ctx:a", null, AgentProgress("working", step = ProgressStep(1, 3, "跑单测"), at = 1), emptyList())!!
        assertEquals("第 2/3 步 · 跑单测", AgentWorks.sub(p), "没有 issue 时次行带当前那步")
        assertEquals(2.0 / 3, p.fill!!.toDouble(), RATIO_EPS, "第 2/3 步填三分之二")
        assertEquals("工作中", AgentWorks.badge(p, online = false)?.text, "此刻进度一直显示")
    }

    @Test
    fun 计划项画成ToDo() {
        val items = (1..10).map { "第 $it 项" }
        val w = AgentWorks.of("ctx:a", ProgressCard(827, "Codex", "working", step = ProgressStep(5, 10, items = items), at = 1), null, emptyList())!!
        assertEquals(List(5) { AgentWorks.TODO_DONE } + AgentWorks.TODO_NOW + List(4) { AgentWorks.TODO_TODO }, w.todo.map { it.state })
        val win = AgentWorks.window(w.todo)
        assertEquals(listOf("第 3 项", "第 4 项", "第 5 项", "第 6 项", "第 7 项", "第 8 项", "第 9 项"), win.items.map { it.text }, "只露正在做的前后 3 项")
        assertEquals(2, win.before, "上面收起已做 2 项")
        assertEquals(1, win.after, "下面收起还有 1 项")
        val short = AgentWorks.window(w.todo.take(4))
        assertEquals(0, short.before)
        assertEquals(0, short.after)
        val none = AgentWorks.of("ctx:a", ProgressCard(1, "Codex", "working", step = ProgressStep(1, 3), at = 1), null, emptyList())!!
        assertTrue(none.todo.isEmpty(), "没上报计划项时没有清单")
    }

    @Test
    fun 切点名与协议同词() {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
        assertTrue("POINT_AGENT_WORK = \"${AgentWorks.POINT}\"" in File(root, "protocol/src/v1/progress-card.ts").readText())
    }
}
