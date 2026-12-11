package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.proto.CtxMatchKind
import com.hengxin.aioa.proto.CtxRuleAction
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** "添加" 出来不填的规则不能存 (#398), 与服务端 ctxRuleProblem 一致。 */
class RuleDraftTest {
    @Test
    fun 新规则没有条件_不能存() {
        assertNotNull(RuleDraft().problem())
        assertNull(RuleDraft().rule())
        assertNotNull(RuleDraft(action = CtxRuleAction.DROP).problem())
        assertNotNull(RuleDraft(action = CtxRuleAction.ALIAS, alias = "同事A").problem())
        assertNotNull(RuleDraft(text = ".*").problem())
    }

    @Test
    fun 有条件或打码_可以存() {
        assertNull(RuleDraft(from = "u2").problem())
        assertNull(RuleDraft(kinds = setOf(CtxMatchKind.FILE)).problem())
        assertNull(RuleDraft(text = "工资").problem())
        assertNull(RuleDraft(action = CtxRuleAction.REDACT, pattern = "1\\d{10}").problem())
    }

    @Test
    fun 打码正则匹配空串_不能存() {
        assertEquals("打码的正则不能匹配空内容", RuleDraft(action = CtxRuleAction.REDACT, pattern = "x*").problem())
    }
}
