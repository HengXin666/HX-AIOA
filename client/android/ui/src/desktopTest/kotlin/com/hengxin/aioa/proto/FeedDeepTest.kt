package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

// 信息流条目的依据 (#666): 解码与文字照协议 feed.ts, 与服务端单测, Web 读同一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/feed/cards.json").readText())
private fun item(feed: Int, i: Int) = FX.getJSONArray("feeds").getJSONObject(feed).getJSONArray("items").getJSONObject(i)

class FeedDeepTest {
    @Test fun 价格走势的数与文字() {
        val o = item(0, 0)
        val s = assertNotNull(FeedDeep.series(o.getJSONObject("series")))
        val st = FeedDeep.stats(s)
        assertEquals("¥980", FeedDeep.valueText(s, st.last))
        assertEquals("¥860", FeedDeep.valueText(s, st.min))
        assertEquals("¥1,241", FeedDeep.valueText(s, st.max))
        assertEquals("+9%", FeedDeep.pct(st.change))
        assertEquals("warning", FeedDeep.changeTone(st.change))
        assertEquals("90 天低点", s.low?.label)
        val stamps = assertNotNull(FeedDeep.stamps(s, TimeZone.getTimeZone("Asia/Shanghai")))
        assertEquals(s.values.size, stamps.size)
        assertEquals(s.to, FeedDeep.times(s)?.last())
    }

    @Test fun 判词与详情() {
        val v = assertNotNull(FeedDeep.verdict(item(0, 0).getJSONObject("verdict")))
        assertEquals("等", v.text)
        assertEquals("warning", v.tone)
        assertNotNull(FeedDeep.detail(item(1, 0).getJSONArray("detail")))
        assertNull(FeedDeep.series(item(1, 0).optJSONObject("series")))
    }

    @Test fun 单位与币种() {
        val gb = FeedSeries(listOf(1.0, 2.5), unit = "GB")
        assertEquals("2.5 GB", FeedDeep.valueText(gb, 2.5))
        assertEquals("\$3", FeedDeep.valueText(FeedSeries(listOf(1.0, 3.0), currency = "USD"), 3.0))
        assertEquals("XYZ 3", FeedDeep.valueText(FeedSeries(listOf(1.0, 3.0), currency = "XYZ"), 3.0))
        assertEquals("-18%", FeedDeep.pct(-0.18))
        assertNull(FeedDeep.series(JSONObject().put("values", org.json.JSONArray(listOf(1)))))
    }
}
