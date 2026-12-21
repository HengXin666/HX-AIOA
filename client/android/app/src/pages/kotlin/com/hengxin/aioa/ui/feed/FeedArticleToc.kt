package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Chip
import kotlinx.coroutines.launch

// 阅读页目录 (#896, 同 Web ArticleView 的 Toc: 只列 H2, 跟随高亮, 点击跳转)。
// 正文按 H2 切段, 每段交给注入的正文渲染 (App 是聊天 MarkdownText), 段的位置就是那个 H2 的位置, 不用改 MarkdownText。

private val H2_LINE = Regex("^##\\s+(.+)$")
private const val FENCE = "```"
/** 跳到某节时让标题离顶部留一点 (同 Web scroll-margin)。 */
private val JUMP_GAP = 8.dp

/** 正文的二级标题, 代码围栏里的不算 (同协议 feedArticleHeadings)。 */
fun feedArticleHeadings(md: String?): List<String> = feedArticleSections(md).mapNotNull { it.heading }

/** 正文一段: 第一段可以没有标题 (H2 之前的导语), 之后每段以自己的 H2 开头。 */
data class FeedArticleSection(val heading: String?, val md: String)

/** 按 H2 行把正文切段; 围栏里的 ## 不切。 */
fun feedArticleSections(md: String?): List<FeedArticleSection> {
    if (md.isNullOrBlank()) return emptyList()
    val out = mutableListOf<FeedArticleSection>()
    var head: String? = null
    val buf = StringBuilder()
    var fenced = false
    fun flush() {
        val text = buf.toString().trim('\n')
        if (head != null || text.isNotBlank()) out += FeedArticleSection(head, text)
        buf.clear()
    }
    md.lines().forEach { line ->
        if (line.trimStart().startsWith(FENCE)) fenced = !fenced
        val m = if (fenced) null else H2_LINE.find(line)
        if (m != null) {
            flush()
            head = m.groupValues[1].trim()
        }
        buf.append(line).append('\n')
    }
    flush()
    return out
}

/** 当前高亮第几节: 标题顶已经滚过 (含一点余量) 的最后一节; 还没到第一节是 -1。 */
fun feedTocActive(tops: List<Int>, scroll: Int, slack: Int): Int = tops.indexOfLast { it in 0..(scroll + slack) }

/** 正文按节画, 把每节 (H2) 在滚动内容里的纵向位置记到 [tops] (下标同 feedArticleHeadings)。 */
@Composable
fun FeedArticleSections(sections: List<FeedArticleSection>, tops: MutableState<List<Int>>, body: @Composable (String) -> Unit) {
    var h = 0
    sections.forEach { s ->
        val idx = if (s.heading != null) h++ else -1
        Box(
            Modifier.fillMaxWidth().then(
                if (idx < 0) Modifier
                else Modifier.onGloballyPositioned { lc ->
                    val y = lc.positionInParent().y.toInt()
                    val cur = tops.value
                    if (cur.getOrNull(idx) != y) tops.value = List(maxOf(cur.size, idx + 1)) { i -> if (i == idx) y else cur.getOrElse(i) { -1 } }
                },
            ),
        ) {
            // 合格的 ```chart 围栏单独画图 (#896), 其余交给注入的正文渲染
            val blocks = remember(s.md) { feedMdBlocks(s.md) }
            Column(Modifier.fillMaxWidth()) {
                blocks.forEach { b ->
                    when (b) {
                        is FeedMdBlock.Text -> body(b.md)
                        is FeedMdBlock.Chart -> FeedChartView(b.chart)
                    }
                }
            }
        }
    }
}

/** 页头下一排目录胶囊: 跟随滚动高亮并把高亮项滚进可见区, 点一下滚到那节。 */
@Composable
fun FeedTocBar(heads: List<String>, tops: List<Int>, scroll: ScrollState, modifier: Modifier = Modifier) {
    if (heads.isEmpty()) return
    val gap = with(LocalDensity.current) { JUMP_GAP.roundToPx() }
    val active = feedTocActive(tops, scroll.value, gap * 2)
    val row = rememberLazyListState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(active) { if (active >= 0) row.animateScrollToItem(active) }
    Column(modifier.fillMaxWidth()) {
        LazyRow(state = row, contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            itemsIndexed(heads) { i, label ->
                Chip(label, i == active) {
                    tops.getOrNull(i)?.takeIf { it >= 0 }?.let { y -> scope.launch { scroll.animateScrollTo((y - gap).coerceAtLeast(0)) } }
                }
            }
        }
    }
}

/** 目录要的状态: 正文切段与各节位置, 换文章重置。 */
@Composable
fun rememberFeedToc(md: String?): Pair<List<FeedArticleSection>, MutableState<List<Int>>> {
    val sections = remember(md) { feedArticleSections(md) }
    val tops = remember(md) { androidx.compose.runtime.mutableStateOf(emptyList<Int>()) }
    return sections to tops
}
