package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.THEME_SERIES
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 进度卡 (#636): 解码与显示模型照协议 progressFace, 与 Web progress-card.check.ts 读同一份样例
private val FX = JSONArray(File("../../../protocol/fixtures/progress-card/faces.json").readText())

private fun line(l: FaceLine) = JSONObject().put("text", l.text).apply {
    l.label?.let { put("label", it) }
    l.note?.let { put("note", it) }
    l.tone?.let { put("tone", it) }
    l.at?.let { put("time", JSONObject().put("at", it).put("fmt", "ago")) }
}

/** 显示模型写成协议 ProgressFace 的 JSON 形状 (没有的字段不写), 好与样例逐字比。 */
private fun ProgressFace.toJson(): JSONObject = JSONObject().apply {
    prefix?.let { put("prefix", it) }
    put("title", title)
    put("state", JSONObject().put("label", state.text).put("tone", state.tone))
    put("series", series)
    plan?.let { put("plan", JSONObject().put("i", it.i).put("n", it.n).put("step", it.step)) }
    ckpt?.let { put("ckpt", line(it)) }
    now?.let { put("now", line(it)) }
    err?.let { put("err", line(it)) }
    put("facts", JSONArray(facts.map { JSONObject().put("label", it.label).put("value", it.value) }))
    put("links", JSONArray(links.map { JSONObject().put("label", it.label).put("url", it.url) }))
}

class ProgressCardTest {
    @Test
    fun 显示模型与协议样例逐字相同() {
        for (i in 0 until FX.length()) {
            val c = FX.getJSONObject(i)
            val card = ProgressCards.parse(c.getJSONObject("card"))!!
            val want = c.getJSONObject("face")
            val got = ProgressCards.face(card).toJson()
            assertTrue(got.similar(want), "${c.getString("name")}: $got != $want")
        }
    }

    @Test
    fun 只有状态词的检查点不显示() {
        assertNull(ProgressCards.ckptHuman("step", "start"))
        assertEquals("进展" to "读出 hxoad 字段", ProgressCards.ckptHuman("step", "读出 hxoad 字段"))
    }

    @Test
    fun 系列色个数与主题一致() = assertEquals(THEME_SERIES.size, ProgressCards.SERIES_COUNT)

    @Test
    fun 认不出的卡退回普通消息() {
        assertNull(ProgressCards.parse(JSONObject("""{"issue":1,"agent":"x","state":"bogus"}""")))
        assertNull(ProgressCards.parse(JSONObject("""{"issue":-1,"agent":"x","state":"done"}""")))
        assertNull(ProgressCards.parse(JSONObject("""{"issue":1,"state":"done"}""")))
        val c = ProgressCards.parse(JSONObject("""{"issue":3,"agent":"x","state":"working","origin":"?","step":{"done":5,"total":2},"pr":{"number":"x"}}"""))!!
        assertEquals(ProgressCards.ORIGIN_GROUP, c.origin)
        assertEquals(ProgressStep(2, 2), c.step)
        assertNull(c.pr)
    }
}
