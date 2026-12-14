package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 群顶状态行, 与 Web collab.check.ts 的 typingLine 同输入同输出 (#474)。 */
class PresenceLineTest {
    @Test
    fun 本地Agent写工作中_人写正在输入() {
        val typing = listOf("ctx:ctx_xm01" to "小明的助手", "user:u_xh" to "小红")
        assertEquals("小明的助手 工作中 · 小红 正在输入", PresenceLine.of(typing, emptyList()))
        assertEquals("小明的助手 工作中", PresenceLine.of(typing.take(1), emptyList()))
        assertEquals("小红 正在输入", PresenceLine.of(typing.drop(1), emptyList()))
    }

    @Test
    fun 没人输入才写监听_都没有为空() {
        assertEquals("oa_1 正在监听", PresenceLine.of(emptyList(), listOf("k1" to "oa_1")))
        assertEquals("小红 正在输入", PresenceLine.of(listOf("user:u_xh" to "小红"), listOf("k1" to "oa_1")))
        assertNull(PresenceLine.of(emptyList(), emptyList()))
    }

    @Test
    fun 桥接Agent_工作中出错超时_同Web的typingLine() {
        val hark = "ctx:ctx_hk1" to "Hark"
        val local = "ctx:ctx_xm01" to "小明的助手"
        val working = mapOf(hark.first to CtxWork(CtxWork.WORKING, due = 1000L))
        assertEquals("Hark, 小明的助手 工作中", PresenceLine.of(listOf(hark, local), emptyList(), working, 999L))
        assertEquals("Hark 超时: ${CtxWork.TIMEOUT_REASON} · 小明的助手 工作中", PresenceLine.of(listOf(hark, local), emptyList(), working, 1000L), "到截止自己翻成超时, 排在工作中前面")
        val failed = mapOf(hark.first to CtxWork(CtxWork.FAILED, "网关没送到"))
        assertEquals("Hark 出错: 网关没送到 · 小红 正在输入", PresenceLine.of(listOf(hark, "user:u_xh" to "小红"), emptyList(), failed, 0L))
        assertEquals(CtxWork(CtxWork.FAILED, "r", 5L), CtxWork.parse(JSONObject("{\"state\":\"failed\",\"reason\":\"r\",\"due\":5}")))
        assertNull(CtxWork.parse(JSONObject("{\"state\":\"x\"}")), "认不出的状态不要")
        assertEquals(mapOf("working" to "工作中", "failed" to "出错", "timeout" to "超时"), CtxWork.LABEL, "同协议 CTX_WORK_LABEL")
        assertEquals("31 分钟没等到网关回调, 网关可能离线, 可以再 @ 一次", CtxWork.TIMEOUT_REASON, "同协议 MENTION_REASON.timeout")
    }

    @Test
    fun 人多时只写前两个() {
        val people = listOf("user:a" to "甲", "user:b" to "乙", "user:c" to "丙", "user:c2" to "丙")
        assertEquals("甲, 乙 等 3 个 正在输入", PresenceLine.of(people, emptyList()))
    }
}
