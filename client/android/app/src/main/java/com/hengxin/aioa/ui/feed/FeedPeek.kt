package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.ui.clipCopy
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Sheet
import android.content.Context
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.liuliWash
import com.hengxin.aioa.ui.chat.MailAvatar
import com.hengxin.aioa.kit.KitImageLoader
import com.hengxin.aioa.kit.LocalKitImages
import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvHost
import com.hengxin.aioa.ui.cloudagent.CaMediaLoader
import androidx.compose.runtime.CompositionLocalProvider
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val BOX = RoundedCornerShape(AioaShape.control)
private const val BTN_DP = 44

/**
 * 点卡片先出的过渡层 (底部弹层): 全文不截断可选中, 要去的域名和路径, 复制链接, 收藏, 用过了;
 * 只有点 "打开链接" 或下面某个链接才进浏览器, 误触下滑就关。没有链接的条目同样用它, 只是没有打开按钮。
 * [focus] 是从卡片上某个链接点进来时那条链接, 主按钮就打开它。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FeedPeek(it: FeedItem, marks: FeedMarks, focus: Pair<String, String>? = null, onClose: () -> Unit) {
    val context = LocalContext.current
    val c = Aioa.colors
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val st = marks.status(it)
    val star = marks.has(FeedMarks.STAR, it.key)
    val used = marks.has(FeedMarks.USED, it.key)
    val scope = rememberCoroutineScope()
    val target = focus?.second ?: it.url
    // 先收起弹层再跳, 返回时不会看到弹层还挂着
    val go: (String) -> Unit = { url -> run { onClose(); Browser.open(context, url) } }

    Sheet(onClose) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 12.dp)) {
            SelectionContainer(Modifier.weight(1f, fill = false)) {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val site = it.site
                        if (site != null) MailAvatar(site, site, 18.dp)
                        KText(site ?: it.source, c.textSecondary, 12, Modifier.weight(1f, fill = false))
                        if (it.kind != TAG_OTHER) SoftTag(LocalFeedTags.current.labelOf(it.kind), kindColor(it.kind))
                        st?.let { s -> SoftTag(STATUS_LABEL.getValue(s), statusColor(s)) }
                        if (used) SoftTag("用过了", c.textSecondary)
                    }
                    FeedTitle(it.title, PEEK_TITLE_SP, st == ST_DEAD, Modifier.padding(top = 10.dp))
                    it.summary?.let { s -> Paragraph(s, c.text, 15, modifier = Modifier.padding(top = 8.dp)) }
                    it.todo?.let { s ->
                        Row(Modifier.padding(top = 12.dp).fillMaxWidth().liuliWash(BOX).padding(12.dp)) {
                            Icon("list-checks", c.accent, 16.dp, Modifier.padding(top = 2.dp))
                            Spacer(Modifier.width(8.dp))
                            Paragraph(s, c.text, 14)
                        }
                    }
                    FeedDeepSection(it, context, go)
                    FlowRow(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        FeedMetas(it, pushedToo = true)
                    }
                    target?.let { url -> UrlBox(url, focus?.first) { copyLink(context, url) } }
                    // 其余链接: 点一行就打开, 已经是主按钮的那条不重复列
                    val rest = it.links.filter { (_, u) -> u != target }
                    if (rest.isNotEmpty()) Column(Modifier.padding(top = 8.dp)) { rest.forEach { (label, url) -> LinkRow(label, url) { go(url) } } }
                }
            }
            Row(Modifier.padding(top = 16.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SquareButton("star", if (star) c.warning else c.text) { marks.toggle(FeedMarks.STAR, it.key) }
                SquareButton("square-check", if (used) c.success else c.text) { marks.toggle(FeedMarks.USED, it.key) }
                if (target != null) HxButton("打开链接", { go(target) }, Modifier.weight(1f), icon = "external-link")
            }
        }
    }
}

/** 依据 (#666): 判词提示, 折线与只读详情; 详情里的图片经 App 的 OkHttp 加载, 链接与图片点了走内置浏览器。 */
@Composable
private fun FeedDeepSection(it: FeedItem, context: Context, go: (String) -> Unit) {
    val detail = remember(it.detail) { feedDetailView(it.detail) }
    if (it.series == null && it.verdict?.note == null && detail == null) return
    val images = remember(context) { KitImageLoader { url -> CaMediaLoader.load(context, url) } }
    val host = remember(go) { ReadOnlyHost(go) }
    CompositionLocalProvider(LocalKitImages provides images) {
        FeedDetailView(it.series, it.verdict, detail, host, Modifier.padding(top = 14.dp))
    }
}

private val LOCAL_FMT = mapOf("clock" to "HH:mm:ss", "date" to "M-d", "datetime" to "M-d HH:mm")

// 信息流详情只读 (服务端拒收带动作的节点): 没有插件接动作, act 直接回失败
private class ReadOnlyHost(private val go: (String) -> Unit) : PvHost {
    override fun now() = System.currentTimeMillis()
    override fun local(ts: Long, fmt: String): String = SimpleDateFormat(LOCAL_FMT[fmt] ?: LOCAL_FMT.getValue("datetime"), Locale.ROOT).format(Date(ts))
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(false)
    override fun open(url: String) = go(url)
}

@Composable
private fun UrlBox(url: String, label: String?, onCopy: () -> Unit) {
    val c = Aioa.colors
    val uri = remember(url) { runCatching { Uri.parse(url) }.getOrNull() }
    val host = uri?.host ?: url
    val rest = uri?.let { u -> (u.encodedPath.orEmpty() + (u.encodedQuery?.let { q -> "?$q" } ?: "")).let(Uri::decode) }.orEmpty()
    Row(
        Modifier.padding(top = 14.dp).fillMaxWidth().liuliWash(BOX).padding(start = 12.dp, top = 10.dp, bottom = 10.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlassGlyph("globe", c.textSecondary, 30.dp)
        Column(Modifier.padding(start = 10.dp).weight(1f)) {
            KText(if (label != null) "$label · $host" else host, c.text, 13, weight = FontWeight.SemiBold)
            if (rest.isNotBlank() && rest != "/") KText(rest, c.textSecondary, 12, maxLines = 2)
        }
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(AioaShape.tag)).clickable(onClick = onCopy), contentAlignment = Alignment.Center) { Icon("copy", c.textSecondary, 16.dp) }
    }
}

@Composable
private fun LinkRow(label: String, url: String, onClick: () -> Unit) {
    val c = Aioa.colors
    val host = remember(url) { runCatching { Uri.parse(url).host }.getOrNull() ?: url }
    KitRow(label, status = host, lead = { GlassGlyph("link", c.accent) }, end = { MetaChevron() }, onClick = onClick)
}

@Composable
private fun SquareButton(icon: String, tint: androidx.compose.ui.graphics.Color, onClick: () -> Unit) {
    val c = Aioa.colors
    Box(Modifier.size(BTN_DP.dp).liuliWash(BOX).clickable(onClick = onClick), contentAlignment = Alignment.Center) { Icon(icon, tint, 19.dp) }
}

private fun copyLink(context: Context, url: String) {
    clipCopy(context, url, "已复制链接")
}
