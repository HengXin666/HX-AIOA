package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals

/** 外接令牌实例设置的读法, 与服务端颁发时取默认有效期的规则一致 (#474)。 */
class CtxInstanceTest {
    // #661: 显示名默认就是主人起的名称, 前缀要显式打开 (同协议 ctxPrefixOn)
    @Test
    fun 缺省是关前缀与90天() {
        assertEquals(CtxInstance(prefix = false, ttlDays = 90), CtxInstance.of(null, null))
    }

    @Test
    fun 前缀只有true才开() {
        assertEquals(true, CtxInstance.of(true, null).prefix)
        assertEquals(false, CtxInstance.of(false, null).prefix)
        assertEquals(false, CtxInstance.of("true", null).prefix)
    }

    @Test
    fun 有效期取整夹到1到365_非正数按默认() {
        assertEquals(30, CtxInstance.of(null, 30).ttlDays)
        assertEquals(7, CtxInstance.of(null, 7.9).ttlDays)
        assertEquals(1, CtxInstance.of(null, 0.5).ttlDays)
        assertEquals(365, CtxInstance.of(null, 9999).ttlDays)
        assertEquals(45, CtxInstance.of(null, "45").ttlDays)
        assertEquals(90, CtxInstance.of(null, 0).ttlDays)
        assertEquals(90, CtxInstance.of(null, -3).ttlDays)
        assertEquals(90, CtxInstance.of(null, "abc").ttlDays)
    }

    @Test
    fun 菜单档位含当前值且有序() {
        assertEquals(listOf(7, 30, 90, 180, 365), CtxInstance().ttlChoices())
        assertEquals(listOf(7, 30, 45, 90, 180, 365), CtxInstance(ttlDays = 45).ttlChoices())
        assertEquals("45 天", CtxInstance.ttlLabel(45))
    }
}
