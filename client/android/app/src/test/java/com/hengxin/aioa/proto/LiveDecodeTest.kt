package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 插件实时通知 (#223): data.live 与按钮的 act 按协议解出来, 坏的进度不连累整条。 */
class LiveDecodeTest {
    private fun ev(data: String, actions: String = "[]") = V1Decode.envelope(
        JSONObject("""{"id":"e1","seq":3,"ts":1,"kind":"event","source":{"id":"system:hengxin666.metro","name":"地铁"},"dedupeKey":"k","actions":$actions,"data":$data}"""),
    )

    @Test
    fun 解出进度倒计时与按钮() {
        val e = ev(
            """{"title":"车上","live":{"ongoing":true,"progress":{"value":2,"max":9},"until":1800000000000,"silent":true}}""",
            """[{"id":"stop","label":"结束行程","style":"danger","act":{"plugin":"hengxin666.metro","view":"main","args":{"id":"r1"}}}]""",
        )
        assertEquals(LiveInfo(ongoing = true, value = 2, max = 9, until = 1_800_000_000_000L, silent = true), e.live)
        val a = e.actions.single()
        assertEquals(NoticeAct("hengxin666.metro", "main", """{"id":"r1"}"""), a.act)
        assertEquals("stop", a.id)
    }

    @Test
    fun 坏进度当没有进度_没有live就是普通消息() {
        val bad = ev("""{"title":"x","live":{"ongoing":false,"progress":{"value":5,"max":3}}}""")
        assertEquals(LiveInfo(ongoing = false, value = null, max = null, until = null, silent = false), bad.live)
        val plain = ev("""{"title":"x"}""", """[{"id":"a","label":"看看","url":"https://a.com"}]""")
        assertNull(plain.live)
        assertNull(plain.actions.single().act)
    }
}
