package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// 群聊规则 (#528): 与协议 chat-rules.ts, Web chat-rules.check.ts, 服务端读同一批向量 protocol/test-vectors/chat/*.json
private val DIR = File("../../../protocol/test-vectors/chat")

private fun JSONObject.longOrNull(k: String): Long? = if (has(k) && !isNull(k)) getLong(k) else null
private fun JSONObject.strOrNull(k: String): String? = if (has(k) && !isNull(k)) getString(k) else null
private fun JSONArray?.strings(): List<String> = (0 until (this?.length() ?: 0)).map { this!!.getString(it) }
private fun JSONArray?.longs(): List<Long> = (0 until (this?.length() ?: 0)).map { this!!.getLong(it) }
private fun JSONArray?.objs(): List<JSONObject> = (0 until (this?.length() ?: 0)).map { this!!.getJSONObject(it) }

private fun seen(o: JSONObject) = SeenItem(o.getLong("seq"), o.optBoolean("mine"), o.optBoolean("gone"))
private fun gap(o: JSONObject?) = o?.let { UnreadGap(it.getLong("after"), it.getInt("n")) }
private fun state(o: JSONObject) = UnreadState(o.getInt("count"), o.longOrNull("first"), o.getBoolean("loaded"), o.getBoolean("exact"))
private fun runKey(o: JSONObject?) = o?.let { RunKey(it.getString("sender"), it.getLong("ts"), it.optBoolean("broken"), it.optBoolean("card")) }
private fun badgeMsg(o: JSONObject) = BadgeMsg(o.getLong("seq"), o.strOrNull("by"), o.has("deleted"), o.optJSONArray("mentions").strings())

private fun prefs(o: JSONObject): NotifyPrefs {
    val m = o.optJSONObject("modes") ?: JSONObject()
    return NotifyPrefs(o.optBoolean("all"), m.keys().asSequence().associateWith { k -> wireOf<NotifyMode>(m.getString(k))!! })
}

private fun alertMsg(o: JSONObject): AlertMsg {
    val src = o.getJSONObject("source")
    val remind = o.optJSONObject("data")?.has("remind") == true
    return AlertMsg(o.getString("kind"), src.getString("id"), src.strOrNull("type"), o.strOrNull("priority"), o.strOrNull("by"), o.optJSONArray("mentions")?.strings(), remind)
}

private fun alertCtx(o: JSONObject) = AlertCtx(o.getString("channel"), o.strOrNull("domain"), o.getString("uid"), o.getBoolean("owner"), prefs(o.getJSONObject("prefs")))

private fun stateOut(s: UnreadState): Map<String, Any> = buildMap {
    put("count", s.count); put("loaded", s.loaded); put("exact", s.exact); s.first?.let { put("first", it) }
}

private fun targetOut(t: OpenTarget): Map<String, Any> = when (t) {
    is OpenTarget.Focus -> mapOf("at" to "focus", "seq" to t.seq)
    is OpenTarget.Unread -> mapOf("at" to "unread", "seq" to t.seq)
    is OpenTarget.Fetch -> mapOf("at" to "fetch", "count" to t.count, "exact" to t.exact)
    OpenTarget.Bottom -> mapOf("at" to "bottom")
}

/** 一条向量的实际结果, 换成与 JSON 同形的值 (数字统一成 Long 比) */
private fun run(fn: String, i: JSONObject): Any = when (fn) {
    "seenOf" -> i.getJSONObject("m").let { m -> ChatRules.seenOf(m.getLong("seq"), m.strOrNull("by"), m.has("deleted"), i.strOrNull("me")) }.let { mapOf("seq" to it.seq, "mine" to it.mine, "gone" to it.gone) }
    "isUnread" -> ChatRules.isUnread(seen(i.getJSONObject("m")), i.getLong("after"))
    "unreadState" -> stateOut(ChatRules.unreadState(i.getJSONArray("items").objs().map(::seen), i.getLong("read"), i.getBoolean("more"), gap(i.optJSONObject("gap"))))
    "newSince" -> ChatRules.newSince(i.getJSONArray("items").objs().map(::seen), i.getLong("seen"))
    "readAfterView" -> ChatRules.readAfterView(i.getLong("read"), i.getJSONArray("onScreen").longs())
    "openTarget" -> targetOut(ChatRules.openTarget(state(i.getJSONObject("st")), i.longOrNull("focus")))
    "badgeOf" -> {
        val alerting = i.optJSONArray("alerting").longs().toSet()
        val b = ChatRules.badgeOf(i.getJSONArray("msgs").objs().map(::badgeMsg), i.getLong("read"), i.strOrNull("me"), wireOf<NotifyMode>(i.getString("mode"))!!, { it.seq in alerting }, i.optBoolean("more"), gap(i.optJSONObject("gap")))
        mapOf("unread" to b.unread, "exact" to b.exact, "mention" to b.mention, "alerts" to b.alerts, "muted" to b.muted)
    }
    "badgeTotal" -> ChatRules.badgeTotal(i.getJSONArray("badges").objs().map { it.getInt("unread") to it.getBoolean("muted") })
    "alertOf" -> ChatRules.alertOf(alertMsg(i.getJSONObject("m")), alertCtx(i.getJSONObject("c")))
    "msgPerms" -> ChatRules.msgPerms(MsgPermsInput(i.getLong("seq"), i.getLong("ts"), i.getBoolean("mine"), i.getBoolean("hasFile"), i.strOrNull("role"), i.getBoolean("accountOwner"), i.getLong("now")))
        .let { mapOf("favorite" to it.favorite, "drive" to it.drive, "recall" to it.recall, "delete" to it.delete.wire) }
    "hasTag" -> ChatRules.hasTag(i.getString("text"), i.getString("tag"))
    "sentMentions" -> ChatRules.sentMentions(i.getString("text"), i.getJSONArray("picked").let { a -> (0 until a.length()).map { a.getJSONArray(it).let { p -> p.getString(0) to p.getString(1) } } })
    "sendExpired" -> ChatRules.sendExpired(i.getLong("sentAt"), i.getLong("now"))
    "retryCid" -> ChatRules.retryCid(i.getString("cid"))
    "startsRun" -> ChatRules.startsRun(runKey(i.optJSONObject("prev")), runKey(i.getJSONObject("cur"))!!)
    "dividerBefore" -> ChatRules.dividerBefore(i.longOrNull("prevTs"), i.getLong("ts"), i.getInt("tzMin"))
    "rowPreview" -> ChatRules.rowPreview(i.getBoolean("mention"), i.strOrNull("draft"), i.strOrNull("sender"), i.getString("text"), i.getBoolean("group")).let { mapOf("at" to it.at, "draft" to it.draft, "text" to it.text) }
    else -> error("向量里有没移植的函数 $fn")
}

private fun norm(v: Any?): Any? = when (v) {
    is JSONObject -> v.keys().asSequence().associateWith { norm(v.get(it)) }
    is JSONArray -> (0 until v.length()).map { norm(v.get(it)) }
    is Map<*, *> -> v.entries.associate { it.key.toString() to norm(it.value) }
    is List<*> -> v.map(::norm)
    is Int -> v.toLong()
    is Number -> v.toLong()
    else -> v
}

class ChatRulesTest {
    @Test
    fun 协议向量逐条相同() {
        val files = DIR.listFiles { f -> f.name.endsWith(".json") }.orEmpty().sortedBy { it.name }
        assertTrue(files.size >= 17, "向量目录 ${DIR.absolutePath} 少了文件: ${files.size}")
        var n = 0
        for (f in files) {
            val doc = JSONObject(f.readText())
            val fn = doc.getString("fn")
            for (c in doc.getJSONArray("cases").objs()) {
                assertEquals(norm(c.get("out")), norm(run(fn, c.getJSONObject("in"))), "${f.name} / ${c.getString("name")}")
                n++
            }
        }
        assertTrue(n >= 90, "向量条数 $n")
    }

    @Test
    fun 长名字不算短名字() {
        assertTrue(!ChatRules.hasTag("@小明的助手 看下", "@小明"))
        assertEquals(listOf("u9"), ChatRules.sentMentions("@小明的助手 看下", listOf("@小明" to "u1", "@小明的助手" to "u9")))
    }

    @Test
    fun 服务端未读基线_已读前进就不用_封顶1000() {
        // #529: 同 Web core/chats.ts unread(): 基线按的已读位置还是现在的才用, 加上 head 之后收到的
        val b = UnreadBase(read = 100, head = 120, unread = 7, mention = true)
        assertTrue(UnreadBases.usable(b, 100, 100))
        assertFalse(UnreadBases.usable(b, 101, 100))
        assertFalse(UnreadBases.usable(b, 100, 110))
        assertFalse(UnreadBases.usable(null, 0, 0))
        assertEquals(10, UnreadBases.total(b, 3))
        assertEquals(ChatRules.UNREAD_COUNT_MAX, UnreadBases.total(b.copy(unread = 999), 5))
        assertEquals(120, UnreadBases.from(b))
        assertEquals(130, UnreadBases.from(b.copy(read = 130)))
    }
}
