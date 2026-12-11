package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 与 protocol/src/v1/ctx-filter.ts 同一套规则: 预览要和 CLI 读到的一致。 */
class CtxFilterTest {
    private fun msg(from: String = "u1", text: String = "我的手机 13800138000", quote: CtxQuote? = null) =
        CtxMsg(1, 0, "g1", from, "小明", CtxMsgKind.TEXT, text, quote = quote)

    private fun f(vararg rules: CtxRule) = CtxFilter("f", "f", rules.toList())

    @Test
    fun drop_整条去掉() {
        assertNull(CtxFilterEngine.apply(msg(), f(CtxRule.Drop(CtxMatch(from = listOf("u1"))))))
    }

    @Test
    fun mask_命中即停_后面的规则不再执行() {
        val out = CtxFilterEngine.apply(msg(), f(CtxRule.Mask(CtxMatch()), CtxRule.Drop(CtxMatch())))!!
        assertEquals(Ctx.MASK_TEXT, out.text)
        assertTrue(out.masked)
    }

    @Test
    fun redact_与_alias_叠加_引用摘要也过() {
        val q = CtxQuote(0, "u1", "小明", "回 13900139000")
        val out = CtxFilterEngine.apply(
            msg(quote = q),
            f(CtxRule.Redact(CtxMatch(), "1\\d{10}"), CtxRule.Alias(CtxMatch(from = listOf("u1")), "同事A")),
        )!!
        assertEquals("我的手机 ***", out.text)
        assertEquals("同事A", out.name)
        assertEquals(Ctx.ALIAS_PREFIX + "同事A", out.from)
        assertEquals("回 ***", out.quote?.text)
    }

    @Test
    fun 坏正则当不命中_替换串按_JS_解释() {
        assertEquals(msg(), CtxFilterEngine.apply(msg(), f(CtxRule.Drop(CtxMatch(text = "(")))))
        val out = CtxFilterEngine.apply(msg(), f(CtxRule.Redact(CtxMatch(), "(\\d{3})\\d{8}", "$1********")))!!
        assertEquals("我的手机 138********", out.text)
    }

    @Test
    fun json_往返() {
        val filter = f(CtxRule.Mask(CtxMatch(kinds = listOf(CtxMatchKind.FILE)), "[图]"), CtxRule.Alias(CtxMatch(rooms = listOf("g1")), "甲"))
        assertEquals(filter, CtxJson.filter(CtxJson.filterJson(filter)))
        val scope = CtxScope.Domain("d:x")
        assertEquals(scope, CtxJson.scope(CtxJson.scopeJson(scope)))
        val g = CtxJson.grant(org.json.JSONObject("""{"id":"ctx_1","name":"a","uid":"u1","scope":{"kind":"room","channel":"g1"},"perms":["listen"],"mention":{"mode":"list","users":["u2"]}}"""))!!
        assertTrue(ctxMentionAllows(g, "u2") && ctxMentionAllows(g, "u1") && !ctxMentionAllows(g, "u3") && !ctxMentionAllows(g, null))
    }
}
