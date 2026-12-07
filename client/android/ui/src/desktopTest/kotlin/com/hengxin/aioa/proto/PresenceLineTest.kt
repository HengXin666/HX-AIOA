package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 群顶状态行, 与 Web collab.check.ts 的 typingLine 同输入同输出 (#474)。 */
class PresenceLineTest {
    @Test
    fun 本地Agent写处理中_人写正在输入() {
        val typing = listOf("ctx:ctx_xm01" to "小明的助手", "user:u_xh" to "小红")
        assertEquals("小明的助手 处理中 · 小红 正在输入", PresenceLine.of(typing, emptyList()))
        assertEquals("小明的助手 处理中", PresenceLine.of(typing.take(1), emptyList()))
        assertEquals("小红 正在输入", PresenceLine.of(typing.drop(1), emptyList()))
    }

    @Test
    fun 没人输入才写监听_都没有为空() {
        assertEquals("oa_1 正在监听", PresenceLine.of(emptyList(), listOf("k1" to "oa_1")))
        assertEquals("小红 正在输入", PresenceLine.of(listOf("user:u_xh" to "小红"), listOf("k1" to "oa_1")))
        assertNull(PresenceLine.of(emptyList(), emptyList()))
    }

    @Test
    fun 人多时只写前两个() {
        val people = listOf("user:a" to "甲", "user:b" to "乙", "user:c" to "丙", "user:c2" to "丙")
        assertEquals("甲, 乙 等 3 个 正在输入", PresenceLine.of(people, emptyList()))
    }
}
