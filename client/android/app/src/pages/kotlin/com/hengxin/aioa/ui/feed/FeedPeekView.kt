package com.hengxin.aioa.ui.feed

import com.hengxin.hxui.kitClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaShape
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.Paragraph
import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvHost
import com.hengxin.hxui.liuliWash
import com.hengxin.hxui.Text as KText
import java.net.URI
import java.net.URLDecoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 点卡片先出的过渡层的内容 (#666 起放 pages, App 的 FeedPeek 把它放进 Sheet, 截图画同一份): 右上 × 关闭 (返回键, 下滑, 点外面也关);
// 全文可选中, 依据 (判词, 折线, 详情), 要去的域名和路径, 复制链接, 其余链接; 底部 收藏 / 用过了 / 标失效 与 "打开链接"
private val BOX = RoundedCornerShape(AioaShape.control)
private const val BTN_DP = 44

/** 过渡层要 App 做的事: 打开链接 (内置浏览器), 复制, 关闭。 */
class FeedPeekActions(val browse: (String) -> Unit, val copy: (String) -> Unit, val close: () -> Unit)

/** [focus] 是从卡片上某个链接点进来时那条链接, 主按钮就打开它。只有点 "打开链接" 或某个链接才进浏览器。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FeedPeekBody(it: FeedItem, marks: FeedMarkStore, focus: Pair<String, String>?, actions: FeedPeekActions, modifier: Modifier = Modifier, now: () -> Long = System::currentTimeMillis, long: FeedItem? = null, onLong: (FeedItem) -> Unit = {}) {
    val c = Aioa.colors
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val st = marks.status(it)
    val star = marks.has(MARK_STAR, it.key)
    val used = marks.has(MARK_USED, it.key)
    val dead = marks.has(MARK_DEAD, it.key)
    val target = focus?.second ?: it.url
    // 先收起弹层再跳, 返回时不会看到弹层还挂着
    val go: (String) -> Unit = { url -> actions.close(); actions.browse(url) }
    val siteIcon = LocalFeedSiteIcon.current
    Column(modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, bottom = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val site = it.site
            if (site != null) siteIcon(site, 18.dp, false)
            KText(site ?: it.source, c.textSecondary, 12, Modifier.weight(1f, fill = false))
            if (it.kind != TAG_OTHER) SoftTag(LocalFeedTags.current.labelOf(it.kind), kindColor(it.kind))
            st?.let { s -> FeedStatusTag(s) }
            it.verdict?.let { vd -> FeedVerdictTag(vd) }
            if (used) SoftTag("用过了", c.textSecondary)
            Spacer(Modifier.weight(1f))
            HxButton(onClick = actions.close, icon = "x", variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm)
        }
        SelectionContainer(Modifier.weight(1f, fill = false).padding(end = 8.dp)) {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                FeedTitle(it.title, PEEK_TITLE_SP, st == ST_DEAD, Modifier.padding(top = 4.dp))
                // 与你有关, 金句 (#710): 同卡片顺序, 过渡层里不截断
                it.why?.let { w -> FeedWhy(w, Modifier.padding(top = 8.dp)) }
                it.quote?.let { q -> FeedQuoteBlock(q, Modifier.padding(top = 10.dp), sizeSp = 14) }
                it.summary?.let { s -> Paragraph(s, c.text, 15, modifier = Modifier.padding(top = 8.dp)) }
                it.todo?.let { s ->
                    Row(Modifier.padding(top = 12.dp).fillMaxWidth().liuliWash(BOX).padding(12.dp)) {
                        Icon("list-checks", c.accent, 16.dp, Modifier.padding(top = 2.dp))
                        Spacer(Modifier.width(8.dp))
                        Paragraph(s, c.text, 14)
                    }
                }
                FeedDeepSection(it, go, now)
                // 同一件事的长文 (#896 more, 同 Web FeedDetail): 一行 "长文: 标题", 点了进阅读页; 找不到这篇 (还没推到) 不出
                long?.let { a -> FeedLongRow(a) { onLong(a) } }
                FlowRow(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    FeedMetas(it, pushedToo = true)
                }
                target?.let { url -> UrlBox(url, focus?.first) { actions.copy(url) } }
                // 其余链接: 点一行就打开, 已经是主按钮的那条不重复列
                val rest = it.links.filter { (_, u) -> u != target }
                if (rest.isNotEmpty()) Column(Modifier.padding(top = 8.dp)) { rest.forEach { (label, url) -> LinkRow(label, url) { go(url) } } }
            }
        }
        Row(Modifier.padding(top = 16.dp, end = 8.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SquareButton("star", if (star) c.warning else c.text) { marks.toggle(MARK_STAR, it.key) }
            SquareButton("square-check", if (used) c.success else c.text) { marks.toggle(MARK_USED, it.key) }
            SquareButton("ban", if (dead) c.danger else c.text) { marks.toggle(MARK_DEAD, it.key) }
            if (target != null) HxButton("打开链接", { go(target) }, Modifier.weight(1f), icon = "external-link")
        }
    }
}

/** 依据 (#666): 判词提示, 折线与只读详情; 链接与图片经切点 ui.feed.open (链接进内置浏览器, 图片看大图)。 */
@Composable
private fun FeedDeepSection(it: FeedItem, go: (String) -> Unit, now: () -> Long) {
    val detail = remember(it.detail) { feedDetailView(it.detail) }
    // 点不够的走势 (#1151) 不出图
    val series = it.series?.takeIf(com.hengxin.aioa.proto.FeedDeep::drawable)
    if (series == null && it.verdict?.note == null && detail == null) return
    val host = remember(go) { ReadOnlyHost(go, now) }
    FeedDetailView(series, it.verdict, detail, host, Modifier.padding(top = 14.dp))
}

private val LOCAL_FMT = mapOf("clock" to "HH:mm:ss", "date" to "M-d", "datetime" to "M-d HH:mm")

// 信息流详情只读 (服务端拒收带动作的节点): 没有插件接动作, act 直接回失败
private class ReadOnlyHost(private val go: (String) -> Unit, private val clock: () -> Long) : PvHost {
    override fun now() = clock()
    override fun local(ts: Long, fmt: String): String = SimpleDateFormat(LOCAL_FMT[fmt] ?: LOCAL_FMT.getValue("datetime"), Locale.ROOT).format(Date(ts))
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(false)
    override fun open(url: String) { feedOpen(url, image = false, browse = go) }
    override fun view(url: String, alt: String?): Boolean = feedOpen(url, image = true, browse = go)
}

private fun uriOf(url: String): URI? = runCatching { URI(url) }.getOrNull()

@Composable
private fun UrlBox(url: String, label: String?, onCopy: () -> Unit) {
    val c = Aioa.colors
    val uri = remember(url) { uriOf(url) }
    val host = uri?.host ?: url
    val rest = uri?.let { u -> (u.rawPath.orEmpty() + (u.rawQuery?.let { q -> "?$q" } ?: "")).let { runCatching { URLDecoder.decode(it, Charsets.UTF_8.name()) }.getOrDefault(it) } }.orEmpty()
    Row(
        Modifier.padding(top = 14.dp).fillMaxWidth().liuliWash(BOX).padding(start = 12.dp, top = 10.dp, bottom = 10.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlassGlyph("globe", c.textSecondary, 30.dp)
        Column(Modifier.padding(start = 10.dp).weight(1f)) {
            KText(if (label != null) "$label · $host" else host, c.text, 13, weight = FontWeight.SemiBold)
            if (rest.isNotBlank() && rest != "/") KText(rest, c.textSecondary, 12, maxLines = 2)
        }
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(AioaShape.tag)).kitClickable(onClick = onCopy), contentAlignment = Alignment.Center) { Icon("copy", c.textSecondary, 16.dp) }
    }
}

@Composable
private fun LinkRow(label: String, url: String, onClick: () -> Unit) {
    val c = Aioa.colors
    val host = remember(url) { uriOf(url)?.host ?: url }
    KitRow(label, status = host, lead = { GlassGlyph("link", c.accent) }, end = { MetaChevron() }, onClick = onClick)
}

/** "长文: 标题" 一行 (同 Web: 灰色前缀 + 强调色标题), 整行可点。 */
@Composable
private fun FeedLongRow(a: FeedItem, onClick: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.padding(top = 12.dp).fillMaxWidth().kitClickable(onClick = onClick), verticalAlignment = Alignment.CenterVertically) {
        KText(FEED_LONG_PREFIX, c.textSecondary, 15)
        KText(a.title, c.accent, 15, Modifier.weight(1f, fill = false), maxLines = 2)
    }
}

const val FEED_LONG_PREFIX = "长文: "

/** 短讯的 more 指向的那篇文章 (#896): 只认本群已有且是文章形态的。 */
fun feedLongOf(it: FeedItem, all: List<FeedItem>): FeedItem? = it.more?.let { id -> all.firstOrNull { a -> a.key == id && a.isArticle } }

@Composable
private fun SquareButton(icon: String, tint: Color, onClick: () -> Unit) {
    Box(Modifier.size(BTN_DP.dp).liuliWash(BOX).kitClickable(onClick = onClick), contentAlignment = Alignment.Center) { Icon(icon, tint, 19.dp) }
}
