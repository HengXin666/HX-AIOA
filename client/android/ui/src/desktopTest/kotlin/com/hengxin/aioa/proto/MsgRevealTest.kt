package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 跳到原消息 (#2126): 与协议 revealStep, Web reveal.check.ts 读同一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/msg-reveal/cases.json").readText())

private fun place(o: JSONObject?): RevealPlace? = o?.let { RevealPlace(it.getString("channel"), if (it.has("topic")) it.getLong("topic") else null) }

private fun want(o: JSONObject): RevealStep = when (o.getString("kind")) {
    "flash" -> RevealStep.Flash
    "go" -> RevealStep.Go(place(o.getJSONObject("to"))!!)
    "page" -> RevealStep.Page(o.getInt("limit"))
    "limit" -> RevealStep.Limit
    else -> RevealStep.Gone(o.getString("why"))
}

class MsgRevealTest {
    @Test
    fun 共用样例逐条相同() {
        val base = FX.getJSONObject("base")
        val cases = FX.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val x = JSONObject(base.toString()).also { b -> c.getJSONObject("in").let { o -> o.keys().forEach { k -> b.put(k, o.get(k)) } } }
            val l = x.getJSONObject("local")
            val local = RevealLocal(l.getBoolean("has"), l.getBoolean("more"), if (l.has("oldest")) l.getLong("oldest") else null, if (l.has("cleared")) l.getLong("cleared") else null)
            val got = MsgReveal.step(place(x.getJSONObject("here"))!!, place(x.optJSONObject("at")), local, x.getLong("target"), x.getInt("pages"))
            assertEquals(want(c.getJSONObject("out")), got, c.getString("name"))
        }
    }

    @Test
    fun 每种找不到都有一句话() {
        assertTrue(MsgReveal.TEXT.keys.containsAll(listOf(MsgReveal.GONE, MsgReveal.CLEARED)))
    }
}
