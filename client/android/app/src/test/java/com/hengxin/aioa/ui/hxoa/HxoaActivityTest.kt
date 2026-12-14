package com.hengxin.aioa.ui.hxoa

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class HxoaActivityTest {
    private val agent = """
        {"id":"c3d4:impl","ws":"HX-AIOA","home":false,"tok":"c3d4","label":"hark","agent":"impl","state":"working",
         "current":{"op":"exec","target":"npm test","since":"2026-12-05T13:58:00Z"},
         "plan":{"steps":["协议","服务端","界面"],"done":1,"at":"2026-12-05T13:40:00Z"},
         "ckpt":{"phase":"verify","decision":"单测通过","at":"2026-12-05T13:55:00Z"},
         "ops":42,"writes":7,"files":["a.ts"],"repos":["apps/HX-AIOA"],"started":"2026-12-05T13:30:00Z","last":"2026-12-05T13:59:50Z",
         "recent":[{"id":41,"at":"2026-12-05T13:59:50Z","op":"exec","target":"npm test","dur":1200,"ok":false},{"at":"2026-12-05T13:59:00Z","op":"write","target":"a.ts"}],
         "spark":[0,1,2],"ckpts":3,"fails":2,
         "attention":[{"kind":"exec_failed","at":"2026-12-05T13:59:50Z","text":"npm test"},{"kind":"future_kind","at":"2026-12-05T13:59:50Z","text":"x"}],
         "last_err":{"kind":"gate_failed","at":"2026-12-05T13:50:00Z","text":"lint, test"}}
    """.trimIndent()

    @Test
    fun keepsFieldsFromHxoad2145() {
        val a = parseHxoaActivity(JSONObject("""{"now":"2026-12-05T14:00:00Z","agents":[$agent]}""")).agents.single()
        assertEquals("hark/impl", a.name)
        assertEquals("服务端", a.plan?.next)
        assertEquals(3, a.ckpts)
        assertEquals(2, a.fails)
        assertEquals(listOf(HxoaAttn("exec_failed", "2026-12-05T13:59:50Z", "npm test")), a.attention, "认不出的 kind 丢掉")
        assertEquals(HxoaAttn("gate_failed", "2026-12-05T13:50:00Z", "lint, test"), a.lastErr)
        assertEquals(41L, a.recent[0].id)
        assertEquals(false, a.recent[0].ok)
        assertNull(a.recent[1].id)
        assertNull(a.recent[1].dur)
    }

    @Test
    fun oldHxoadStillParses() {
        val o = JSONObject(agent).apply { listOf("ckpts", "fails", "attention", "last_err", "current", "plan", "ckpt").forEach { remove(it) } }
        val a = parseHxoaActivity(JSONObject().put("now", "2026-12-05T14:00:00Z").put("agents", org.json.JSONArray().put(o))).agents.single()
        assertEquals(0, a.ckpts)
        assertEquals(0, a.fails)
        assertEquals(emptyList(), a.attention)
        assertNull(a.lastErr)
        assertNull(a.current)
        assertNull(a.plan)
    }

    @Test
    fun stateKeepsLastIpAndBehind() {
        val s = parseState(JSONObject("""{"server":"hxoad/2.14.5","publicUrl":"https://h.example","workspaces":[{"id":"a1b2","name":"ai-dev","path":"/x","workers":true,"exec":true,"git":true,"online":1,
            "tokens":[{"id":"c3d4","label":"hark","online":true,"lastSeen":"t","lastIp":"1.2.3.4","ops":7,"worker":{"exists":true,"branch":"hxoa/hark-c3d4","ahead":"1","behind":"3"}},{"id":"b9b0","label":"x","online":false,"ops":0}]}]}"""))
        val (t, bare) = s.workspaces.single().tokens
        assertEquals("1.2.3.4", t.lastIp)
        assertEquals("3", t.behind)
        assertNull(bare.lastIp)
        assertNull(bare.behind)
    }
}
