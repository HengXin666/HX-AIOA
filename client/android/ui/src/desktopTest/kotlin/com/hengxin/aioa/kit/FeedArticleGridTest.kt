package com.hengxin.aioa.kit

import com.hengxin.aioa.ui.feed.FORM_ARTICLE
import com.hengxin.aioa.ui.feed.FeedItem
import com.hengxin.aioa.ui.feed.feedArticleGrid
import com.hengxin.aioa.ui.feed.feedArticleImages
import com.hengxin.aioa.ui.feed.feedLongOf
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** #896 剩余: 文章行三图排法 (正文三张以上 https 图才排三图) 与短讯 more 找文章 (同 Web articleImages / longRead)。 */
class FeedArticleGridTest {
    private fun item(key: String, body: String? = null, more: String? = null, article: Boolean = body != null) = FeedItem(
        key = key, title = key, url = null, site = null, kind = "oss", status = null, summary = null,
        todo = null, until = null, heat = null, links = emptyList(), source = "开源雷达", ts = 0, seq = 1,
        form = if (article) FORM_ARTICLE else null, bodyMd = body, more = more,
    )

    @Test fun 正文图片只认https按顺序() =
        assertEquals(listOf("https://e.com/x.png", "https://e.com/y.jpg"), feedArticleImages("![](http://a/b.png) ![x](<https://e.com/x.png>)\n![y]( https://e.com/y.jpg )"))

    @Test fun 三张以上才排三图且只取前三() {
        val four = (1..4).joinToString("\n\n") { "![p$it](https://e.com/$it.jpg)" }
        assertEquals(listOf("https://e.com/1.jpg", "https://e.com/2.jpg", "https://e.com/3.jpg"), feedArticleGrid(item("a", four)))
        assertEquals(emptyList<String>(), feedArticleGrid(item("b", "![p](https://e.com/1.jpg)\n![q](https://e.com/2.jpg)")))
        assertEquals(emptyList<String>(), feedArticleGrid(item("c")))
    }

    @Test fun 短讯more只认本群已有的文章() {
        val art = item("article:1", "正文")
        val brief = item("brief:1", more = "article:1")
        assertEquals(art, feedLongOf(brief, listOf(art, brief)))
        assertNull(feedLongOf(brief.copy(more = "article:none"), listOf(art, brief)))
        assertNull(feedLongOf(brief.copy(more = "brief:1"), listOf(art, brief)))
        assertNull(feedLongOf(item("brief:2"), listOf(art)))
    }
}
