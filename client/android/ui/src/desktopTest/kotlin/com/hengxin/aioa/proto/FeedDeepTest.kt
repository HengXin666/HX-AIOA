package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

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
        assertEquals("最低", s.low?.label)
        val stamps = assertNotNull(FeedDeep.stamps(s, TimeZone.getTimeZone("Asia/Shanghai")))
        assertEquals(s.values.size, stamps.size)
        assertTrue(stamps.all { Regex("""\d{2}-\d{2}""").matches(it) }, "月-日补零, 同 Web: $stamps")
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

    // 卡片样子 (#710): 样例里每条按 attention / series / verdict / detail 推出的样子, 与服务端单测核对的是同一张 shapes 表
    @Test fun 卡片样子与样例一致() {
        val want = FX.getJSONObject("shapes")
        val got = mutableMapOf<String, String>()
        val feeds = FX.getJSONArray("feeds")
        for (f in 0 until feeds.length()) {
            val items = feeds.getJSONObject(f).getJSONArray("items")
            for (i in 0 until items.length()) {
                val o = items.getJSONObject(i)
                val id = o.optString("id")
                if (!want.has(id)) continue
                got[id] = FeedDeep.shape(FeedDeep.attention(o.optString("attention")), FeedDeep.series(o.optJSONObject("series")), FeedDeep.verdict(o.optJSONObject("verdict")), FeedDeep.detail(o.optJSONArray("detail")))
            }
        }
        assertEquals(want.keySet().associateWith { want.getString(it) }, got.toMap())
    }

    @Test fun 与你有关金句与注意力() {
        val o = JSONObject().put("quote", JSONObject().put("text", " 23 楼说的 ").put("where", "23 楼"))
        assertEquals(FeedQuote("23 楼说的", "23 楼"), FeedDeep.quote(o.getJSONObject("quote")))
        assertNull(FeedDeep.quote(JSONObject().put("where", "1 楼")))
        assertEquals("interrupt", FeedDeep.attention("interrupt"))
        assertNull(FeedDeep.attention("urgent"))
        assertEquals("deep", FeedDeep.shape("deep", null, null, null))
        assertEquals("interrupt", FeedDeep.shape("interrupt", FeedSeries(listOf(1.0, 2.0)), null, null), "打断优先于走势")
        assertEquals("依据 · 2 段", FeedDeep.basisLabel("[{},{}]"))
        assertEquals("依据", FeedDeep.basisLabel(null))
    }

    // 读数文字两端同一句 (#710, 同协议 feedPointTip 与服务端单测): 有日期写日期, 没日期不写 "第 N 个点", 第一个点没有环比
    @Test fun 读数文字() {
        val s = FeedSeries(listOf(1000.0, 1060.0, 989.0), label = "到手价", currency = "CNY")
        assertEquals("12-03 · 到手价 ¥989 · 环比 -7%", FeedDeep.pointTip(s, 2, "12-03"))
        assertEquals("最早 · 到手价 ¥1,000", FeedDeep.pointTip(s, 0, null))
        assertEquals("1 次前 · 到手价 ¥1,060 · 环比 +6%", FeedDeep.pointTip(s, 1, null))
        assertEquals("最新", FeedDeep.pointName(3, 2, null))
    }
}
