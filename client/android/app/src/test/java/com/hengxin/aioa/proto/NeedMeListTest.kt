package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 服务端 GET /need-me 的解析 (#2502): 两端读同一份, 安卓按 id 对上本机快照。 */
class NeedMeListTest {
    @Test
    fun 解出各件并跳过不合法的() {
        val body = JSONObject("""{"items":[{"id":"t:1","kind":"task","title":"要不要合","at":5,"channel":"g1"},{"id":"","kind":"event"},{"id":"g:7","kind":"gate","title":"议题","at":3,"topic":7}],"total":2}""")
        val items = NeedMeList.parse(body)!!
        assertEquals(listOf("t:1", "g:7"), items.map { it.id })
        assertEquals("1", items[0].raw)
        assertEquals("g1", items[0].channel)
        assertEquals(7, items[1].topic)
        assertNull(items[1].channel)
    }

    @Test
    fun 没有items时回落本机() {
        assertNull(NeedMeList.parse(JSONObject("""{"error":"没有这个接口"}""")))
        assertNull(NeedMeList.parse(null))
    }
}
