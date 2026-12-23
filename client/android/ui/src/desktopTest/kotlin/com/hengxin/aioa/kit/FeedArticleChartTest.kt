package com.hengxin.aioa.kit

import com.hengxin.aioa.ui.feed.FeedMdBlock
import com.hengxin.aioa.ui.feed.feedChartIssue
import com.hengxin.aioa.ui.feed.feedChartOf
import com.hengxin.aioa.ui.feed.feedMdBlocks
import com.hengxin.hxui.*
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 阅读页 ```chart 围栏 (#896): 校验文案同协议 feedChartIssue; 协议共享样例 articles.json 的围栏全部能画。 */
class FeedArticleChartTest {
    private val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
    private val bodies = JSONObject(File(root, "protocol/fixtures/feed/articles.json").readText()).getJSONObject("feed").getJSONArray("items").let { a ->
        (0 until a.length()).mapNotNull { a.getJSONObject(it).optString("body_md").ifBlank { null } }
    }

    @Test fun 样例里的围栏都能画() {
        bodies.forEach { md ->
            val fences = Regex("^```chart[ \\t]*$", RegexOption.MULTILINE).findAll(md).count()
            assertEquals(fences, feedMdBlocks(md).count { it is FeedMdBlock.Chart }, md.take(30))
        }
        val charts = bodies.flatMap { feedMdBlocks(it) }.filterIsInstance<FeedMdBlock.Chart>().map { it.chart }
        val area = charts.first { it.type == "area" }
        assertEquals("元", area.unit)
        assertEquals("11-15" to 899.0, area.series.single().points.first())
        val gauge = charts.first { it.type == "gauge" }
        assertEquals(92.0, gauge.value)
        assertEquals(100.0, gauge.max)
        val bar = charts.first { it.type == "bar" }
        assertEquals(listOf("推送去重", "已读游标", "反馈标记", "其他"), bar.series.single().points.map { it.first })
    }

    @Test fun 校验文案同协议() {
        assertEquals("JSON 解析不了", feedChartIssue("{x"))
        assertEquals("type 只能是 area / bar / gauge", feedChartIssue("""{"type":"pie"}"""))
        assertEquals("gauge 需要数字 value", feedChartIssue("""{"type":"gauge","value":"9"}"""))
        assertEquals("需要 x (横轴字段名)", feedChartIssue("""{"type":"bar","series":[{"key":"a"}],"data":[{}]}"""))
        assertEquals("series 需要 1 到 5 个 {key, label?}", feedChartIssue("""{"type":"bar","x":"d","series":[],"data":[{}]}"""))
        assertEquals("data 需要 1 到 2000 行对象", feedChartIssue("""{"type":"area","x":"d","series":[{"key":"a"}],"data":[1]}"""))
        assertNull(feedChartIssue("""{"type":"area","x":"d","series":[{"key":"a"}],"data":[{"d":"1","a":2}]}"""))
    }

    @Test fun 不合格的围栏原样留在文字里() {
        val md = "前\n\n```chart\n{\"type\":\"pie\"}\n```\n\n后"
        val blocks = feedMdBlocks(md)
        assertEquals(1, blocks.size)
        assertTrue((blocks[0] as FeedMdBlock.Text).md.contains("```chart"))
        assertNull(feedChartOf("{\"type\":\"pie\"}"))
    }

    @Test fun 图前后的文字分块() {
        val md = "前\n\n```chart\n{\"type\":\"gauge\",\"value\":3}\n```\n\n后"
        val blocks = feedMdBlocks(md)
        assertEquals(listOf("Text", "Chart", "Text"), blocks.map { it::class.simpleName })
        assertEquals(100.0, (blocks[1] as FeedMdBlock.Chart).chart.max)
    }
}
