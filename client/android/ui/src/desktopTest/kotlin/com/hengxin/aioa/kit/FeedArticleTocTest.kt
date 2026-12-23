package com.hengxin.aioa.kit

import com.hengxin.aioa.ui.feed.FeedArticleSection
import com.hengxin.aioa.ui.feed.feedArticleHeadings
import com.hengxin.aioa.ui.feed.feedArticleSections
import com.hengxin.aioa.ui.feed.feedTocActive
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals

/** 阅读页目录 (#896): 只列 H2 (围栏里的不算, 同协议 feedArticleHeadings), 按 H2 切段, 跟随高亮。 */
class FeedArticleTocTest {
    private val md = "导语一段。\n\n## 为什么\n\n正文 A\n\n### 小节不算\n\n```md\n## 围栏里的不算\n```\n\n##  怎么做 \n\n正文 B"

    @Test fun 只列二级标题且跳过围栏() = assertEquals(listOf("为什么", "怎么做"), feedArticleHeadings(md))

    @Test fun 按二级标题切段() {
        val s = feedArticleSections(md)
        assertEquals(listOf(null, "为什么", "怎么做"), s.map { it.heading })
        assertEquals(FeedArticleSection(null, "导语一段。"), s[0])
        assertEquals(true, s[1].md.startsWith("## 为什么") && s[1].md.contains("## 围栏里的不算"))
        assertEquals("##  怎么做 \n\n正文 B", s[2].md)
    }

    @Test fun 开头就是标题没有导语段() = assertEquals(listOf("一"), feedArticleSections("## 一\n\n正文").map { it.heading })

    @Test fun 空正文没有目录() {
        assertEquals(emptyList(), feedArticleSections(null))
        assertEquals(emptyList<String>(), feedArticleHeadings("只有段落"))
    }

    @Test fun 跟随高亮() {
        val tops = listOf(100, 600, 1200)
        assertEquals(-1, feedTocActive(tops, 0, 20))
        assertEquals(0, feedTocActive(tops, 90, 20))
        assertEquals(1, feedTocActive(tops, 700, 20))
        assertEquals(2, feedTocActive(tops, 5000, 20))
        assertEquals(0, feedTocActive(listOf(100, -1), 700, 20))
    }
}
