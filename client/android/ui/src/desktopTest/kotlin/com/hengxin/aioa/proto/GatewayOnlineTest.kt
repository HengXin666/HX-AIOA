package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// 网关在线判定 (#861): 与协议 ctxOnlineOf, 服务端单测, Web rail.check.ts 读同一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/gateway-online/cases.json").readText())

class GatewayOnlineTest {
    @Test
    fun 共用样例逐条相同() {
        val now = FX.getLong("now")
        val cases = FX.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val x = c.getJSONObject("in")
            val typing = x.optJSONObject("typing")
            val working = typing != null && CtxWork.of(CtxWork.parse(typing.optJSONObject("work")), now).state == CtxWork.WORKING
            val got = GatewayOnline.of(working, x.optBoolean("listening"), CtxReach.parse(x.optJSONObject("reach")), now, x.optString("ws").ifEmpty { null }, x.optString("relink").ifEmpty { null })
            val want = c.getJSONObject("out")
            assertEquals(CtxOnline(want.getString("state"), want.getString("label"), want.optString("reason").ifEmpty { null }), got, c.getString("name"))
        }
    }

    @Test
    fun 额度刷新时机同协议() {
        val now = 10_000_000L
        assertTrue(QuotaRefresh.due(null, now, false), "没取过要取")
        assertFalse(QuotaRefresh.due(now - QuotaRefresh.WATCH_MS + 1, now, true))
        assertTrue(QuotaRefresh.due(now - QuotaRefresh.WATCH_MS, now, true), "在看的每 20 分钟")
        assertFalse(QuotaRefresh.due(now - QuotaRefresh.WATCH_MS, now, false))
        assertEquals(1_200_000L, QuotaRefresh.WATCH_MS, "#1495 #23241 在看 20 分钟, 同协议")
        assertEquals(1_800_000L, QuotaRefresh.STALE_MS, "#1495 不在看 30 分钟, 同协议")
        assertEquals(QuotaRefresh.SETTLE_MS, QuotaRefresh.settleDelay(null, now), "很久没读: 落定后 3 秒")
        assertEquals(QuotaRefresh.WATCH_MS - 60_000L, QuotaRefresh.settleDelay(now - 60_000L, now), "1 分钟前刚读: 顺延到满 20 分钟")
        assertEquals(setOf("c"), QuotaRefresh.stopped(setOf("b", "c"), setOf("a", "b")), "只有停下的算, 刚开始的不算")
    }
}
