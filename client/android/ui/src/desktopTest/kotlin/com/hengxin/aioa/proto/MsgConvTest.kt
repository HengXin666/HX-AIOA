package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

// 内联对话 (#861): 引用链, 并成对话, 折叠; 与 Web msg-conv.check.ts 读同一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/msg-card/convs.json").readText())

private fun objs(a: JSONArray) = (0 until a.length()).map(a::getJSONObject)
private fun strs(a: JSONArray?) = a?.let { (0 until it.length()).map(it::getString) }.orEmpty()
private fun longs(a: JSONArray) = (0 until a.length()).map { a.getLong(it) }
private fun replyOf(o: JSONObject) = if (o.has("replySeq")) o.getLong("replySeq") else null

class MsgConvTest {
    @Test
    fun 引用链找到桥接Agent() = objs(FX.getJSONArray("chain")).forEach { c ->
        val by = objs(c.getJSONArray("msgs")).associate { it.getLong("seq") to ChainMsg(it.getString("from"), strs(it.optJSONArray("mentions")), replyOf(it)) }
        assertEquals(if (c.isNull("agent")) null else c.getString("agent"), MsgConv.chainAgent(c.getLong("quote"), { by[it] }), c.getString("name"))
    }

    @Test
    fun 桥接并成对话() = objs(FX.getJSONArray("convs")).forEach { c ->
        val msgs = objs(c.getJSONArray("msgs")).map { ConvMsg(it.getLong("seq"), it.getLong("ts"), it.getBoolean("mine"), it.getString("from"), strs(it.optJSONArray("mentions")), replyOf(it), it.optBoolean("deleted")) }
        val r = MsgConv.bridgeConvs(msgs)
        val want = objs(c.getJSONArray("threads")).map { BridgeThread(it.getLong("root"), it.getString("agent"), longs(it.getJSONArray("replies"))) }
        assertEquals(want, r.threads.values.flatten(), c.getString("name"))
        assertEquals(longs(c.getJSONArray("hidden")), r.hidden.sorted(), c.getString("name"))
    }

    @Test
    fun 折叠只露最新一段() = objs(FX.getJSONArray("fold")).forEach { f ->
        val v = MsgConv.fold(f.getInt("n"), f.getBoolean("open"))
        assertEquals(Triple(f.getInt("from"), f.getInt("hidden"), if (f.isNull("toggle")) null else f.getString("toggle")), Triple(v.from, v.hidden, v.toggle))
    }

    @Test
    fun 多艾特的开合行带名字() {
        assertEquals("Grok · 展开前面 2 条", MsgConv.threadFoldLine("展开前面 2 条", "Grok", true))
        assertEquals("收起", MsgConv.threadFoldLine("收起", "Grok", false))
    }

    @Test
    fun 卡片的段() {
        val c = MsgCards.parse(JSONObject("""{"state":"done","parts":[],"segs":[{"id":"ask","role":"user","who":{"name":"我"},"parts":[{"type":"markdown","text":"画只猫"}]},{"id":"x","role":"bot","parts":[]},{"id":"r1","role":"assistant","at":5,"who":{"name":"Hark"},"parts":[{"type":"markdown","text":"好"}]}]}"""))!!
        assertEquals(listOf("ask" to true, "r1" to false), c.segs.map { it.id to it.user })
        assertEquals(5L, c.segs[1].at)
        assertEquals(emptyList<MsgCardSeg>(), MsgCards.parse(JSONObject("""{"state":"done","parts":[]}"""))!!.segs, "旧卡片没有段")
    }
}
