package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** "需要我" 分诊 (#2426): 与协议 need-me.ts 同键同上限, 用例同 server/test/converge-2426.test.ts。 */
class NeedMeTest {
    private fun root(): File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
    private fun protocol(): String = File(root(), "protocol/src/v1/need-me.ts").readText()

    @Test
    fun 设置键与上限逐字同协议() {
        val src = protocol()
        assertTrue(src.contains("NEED_ME_TRIAGE_SETTING = \"$NEED_ME_TRIAGE_SETTING\""))
        assertTrue(src.contains("NEED_ME_TRIAGE_MAX = $NEED_ME_TRIAGE_MAX;"))
        assertTrue(src.contains("event: \"$NEED_ME_EVENT_PREFIX\""))
    }

    @Test
    fun 一端处理掉另一端读到同一份就藏起来() {
        val web = NeedMeTriage.withDone(emptyMap(), listOf("${NEED_ME_EVENT_PREFIX}ev1"), 1000L)
        val wire = JSONObject(NeedMeTriage.toJson(web).toString())
        val phone = NeedMeTriage.parse(wire)
        assertTrue(NeedMeTriage.eventDone(phone, "ev1"))
        assertFalse(NeedMeTriage.eventDone(phone, "ev2"))
    }

    @Test
    fun 不合法的项丢掉_超上限留最新() {
        val raw = JSONObject().put("e:x", JSONObject().put("act", "nope").put("at", 1))
        assertEquals(emptyMap(), NeedMeTriage.parse(raw))
        val many = JSONObject().apply { repeat(310) { put("e:$it", JSONObject().put("act", "done").put("at", 1000L + it)) } }
        val t = NeedMeTriage.parse(many)
        assertEquals(NEED_ME_TRIAGE_MAX, t.size)
        assertFalse(t.containsKey("e:0"))
        assertTrue(t.containsKey("e:309"))
    }

    @Test
    fun 关卡与提问的画法同Web() {
        val src = protocol()
        assertTrue(src.contains("gate: \"g:\"") && src.contains("\"$NEED_ME_KIND_GATE\"") && src.contains("\"$NEED_ME_KIND_ASK\""))
        val gate = NeedMeView.remote(NeedMeItem("g:42", NEED_ME_KIND_GATE, "发布 v2", 1L, "g1", 42))
        assertEquals(NeedMeRemoteView("待评审: 发布 v2", NeedMeView.LOOK_TOPIC, 42L, false), gate)
        val ask = NeedMeView.remote(NeedMeItem("a:l:k1", NEED_ME_KIND_ASK, "反重力 要人: 删表", 1L, "g2"))
        assertEquals(NeedMeRemoteView("反重力 要人: 删表", NeedMeView.LOOK_CHAT, null, false), ask)
        assertEquals(null, NeedMeView.remote(NeedMeItem("a:l:k2", NEED_ME_KIND_ASK, "x", 1L)).look)
        assertTrue(NeedMeView.remote(NeedMeItem("e:e1", NEED_ME_KIND_EVENT, "x", 1L, "g3")).ignore)
    }

    @Test
    fun 回合blocked的Agent并进签名() {
        fun e(id: String, turn: String?) = PresenceEntry(id, id, 0L, turn?.let { CtxWork("working", turn = it) })
        val keys = NeedMeView.blocked(mapOf("g1" to listOf(e("ctx:k1", "blocked"), e("ctx:k2", "working"), e("user:u", null)), "g2" to listOf(e("ctx:k1", "blocked"))))
        assertEquals(listOf("g1:ctx:k1", "g2:ctx:k1"), keys)
        assertTrue(File(root(), "client/web/src/core/need-me-model.ts").readText().contains("e.work?.turn === \"blocked\""))
    }
}
