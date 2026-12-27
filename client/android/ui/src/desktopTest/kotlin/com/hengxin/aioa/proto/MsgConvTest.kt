package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 内联对话 (#861): 引用链, 并成对话, 折叠; 与 Web msg-conv.check.ts 读同一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/msg-card/convs.json").readText())
// 群流顺序 (#904): 与 Web msg-conv.check.ts 读同一份样例
private val ORDER = JSONArray(File("../../../protocol/fixtures/msg-card/order.json").readText())
// 我那条收进回合卡 (#28146): 与 Web msg-conv.check.ts 读同一份样例
private val ASKS = JSONArray(File("../../../protocol/fixtures/msg-card/turn-asks.json").readText())
private val MOVED = JSONArray(File("../../../protocol/fixtures/msg-card/turn-moved.json").readText())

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

    @Test
    fun 群流按时间折叠只在原地() = objs(ORDER).forEach { c ->
        val name = c.getString("name")
        val bridge = strs(c.getJSONArray("bridge")).toSet()
        val msgs = objs(c.getJSONArray("msgs")).map { ConvMsg(it.getLong("seq"), it.getLong("ts"), it.getBoolean("mine"), it.getString("from"), strs(it.optJSONArray("mentions")), replyOf(it), it.optBoolean("deleted")) }
        val r = MsgConv.chatConvs(msgs) { it in bridge }
        val want = objs(c.getJSONArray("threads")).map { BridgeThread(it.getLong("root"), it.getString("agent"), longs(it.getJSONArray("replies"))) }
        assertEquals(want, r.threads.values.flatten(), name)
        assertEquals(longs(c.getJSONArray("hidden")), r.hidden.sorted(), name)
        val roots = objs(c.getJSONArray("roots")).map { Triple(it.getLong("root"), it.getString("agent"), it.getLong("anchor") to it.getInt("n")) }
        assertEquals(roots, r.roots.flatMap { (root, l) -> l.map { Triple(root, it.agent, it.anchor to it.n) } }, name)
        // 不变量: 画出来的行严格按 seq, 框锚在首条, 非桥接框是原地连着的一段
        val seqs = msgs.map { it.seq }
        val shown = seqs.filter { it !in r.hidden }
        assertEquals(shown.sorted(), shown, "$name: 主流按 seq")
        r.threads.forEach { (anchor, l) -> l.forEach { t -> assertTrue(t.replies.first() == anchor && t.replies.all { it >= anchor }, "$name: 框锚在首条") } }
        r.threads.forEach { (anchor, l) ->
            val t = l.first()
            if (t.agent in bridge) return@forEach
            val at = seqs.indexOf(anchor)
            assertEquals(t.replies, seqs.subList(at, at + t.replies.size), "$name: 非桥接框原地连着")
        }
    }

    @Test
    fun 根下已回复几条() {
        assertEquals("已回复 3 条", MsgConv.rootReplyLine("Hark", 3, false))
        assertEquals("Hark 已回复 3 条", MsgConv.rootReplyLine("Hark", 3, true))
    }

    @Test
    fun 只艾特一个才收进回合卡() = objs(ASKS).forEach { c ->
        val name = c.getString("name")
        val msgs = objs(c.getJSONArray("msgs")).map { ConvMsg(it.getLong("seq"), it.getLong("ts"), it.getBoolean("mine"), it.getString("from"), strs(it.optJSONArray("mentions")), replyOf(it), it.optBoolean("deleted"), it.optBoolean("turn")) }
        val want = c.getJSONArray("asks").let { a -> (0 until a.length()).map { a.getJSONArray(it).let { p -> p.getLong(0) to p.getLong(1) } } }
        assertEquals(want, MsgConv.turnAsks(msgs).toList(), name)
        val r = MsgConv.chatConvs(msgs) { true }
        assertEquals(want, r.asks.toList(), "$name: chatConvs 带上")
        assertEquals(longs(c.getJSONArray("hidden")), r.hidden.sorted(), "$name: 群流不再单画")
        r.asks.values.forEach { assertTrue(it !in r.roots, "$name: 收进卡的那条不画已回复") }
    }

    @Test
    fun 补充移进回合卡不留外份() = objs(MOVED).forEach { c ->
        val name = c.getString("name")
        val msgs = objs(c.getJSONArray("msgs")).map { ConvMsg(it.getLong("seq"), it.getLong("ts"), it.getBoolean("mine"), it.getString("from"), strs(it.optJSONArray("mentions")), replyOf(it), it.optBoolean("deleted"), it.optBoolean("turn"), it.optJSONArray("ins")?.let { a -> longs(a) }.orEmpty()) }
        val want = c.getJSONArray("moved").let { a -> (0 until a.length()).map { a.getJSONArray(it).let { p -> p.getLong(0) to p.getLong(1) } } }
        assertEquals(want, MsgConv.turnMoved(msgs).toList(), name)
        val r = MsgConv.chatConvs(msgs) { true }
        assertEquals(want, r.moved.toList(), "$name: chatConvs 带上")
        assertEquals(longs(c.getJSONArray("hidden")), r.hidden.sorted(), "$name: 原位不留")
        r.moved.keys.forEach { assertTrue(it !in r.roots, "$name: 移进卡的那条不画已回复") }
    }
}
