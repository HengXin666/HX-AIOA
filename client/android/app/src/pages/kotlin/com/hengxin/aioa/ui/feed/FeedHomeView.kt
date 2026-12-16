package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row as CRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedRels
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 信息流页 (同 Web FeedView): 今天 / 全部 / 收藏 / 用过 / 噪音, 类别筛选, 只看有效; 今天 / 全部是首屏编排 (切点 ui.feed.home, #732, 同 Web FeedHome.tsx):
// 顶上一行 "新增 N 条" + 概览 (要你处理 / 每件事 / 关系不大的, 各格只算新到的, 点了滚到那一段) → 打断卡 → 每件事 (组头点了折叠, 默认露前几张, 其余收成标题行 + "还有 N 条")
// → 关系不大的 (默认收起); 新到的卡标 "新"; 刚标关联错了的原位留一行 "已移到关系不大的 · 撤销"
const val POINT_FEED_HOME = "ui.feed.home"
private const val SEP = " · "
private const val PAD = 16
private const val NEW_ALPHA = 0.16f
private val BAR = RoundedCornerShape(AioaShape.container)
private val PILL = RoundedCornerShape(50)
private val MARK = RoundedCornerShape(4.dp)
private val GOAL_ICON = mapOf(FeedRels.KIND_PROJECT to "folder", FeedRels.KIND_IDEA to "lightbulb")
private val TAB_ITEMS = FeedTab.entries.map { TabItem(it.name, it.label) }
private val EMPTY = mapOf(FeedTab.STAR to "还没有收藏, 点条目右上角的星标收藏", FeedTab.NOISE to "没有标为噪音的条目")

/** 一张卡在首屏里的位置: fresh 标 "新", grouped 在组里 (关联胶囊不重复事名); 由 [FeedPage] 提供给 FeedCardBody。 */
data class FeedSlot(val fresh: Boolean = false, val grouped: Boolean = false)
val LocalFeedSlot = compositionLocalOf { FeedSlot() }

/** "上次打开" 的时刻写法, 同 Web sinceStamp: "12-16 22:40"。 */
fun feedSinceStamp(ms: Long): String = SimpleDateFormat("MM-dd HH:mm", Locale.ROOT).format(Date(ms))

// 列表里的一行; key 唯一 (刚移走的那条在原组是 m:<key>, 在关系不大的里是 <key>)
private sealed class Row(val key: String) {
    class Bar(val home: FeedHome) : Row("home-bar")
    class Item(val it: FeedItem, val slot: FeedSlot) : Row(it.key)
    class Head(val g: FeedHomeGroup, val folded: Boolean) : Row("g:${g.id}")
    class Moved(val it: FeedItem) : Row("m:${it.key}")
    class Rest(val g: FeedHomeGroup, val items: List<FeedItem>, val since: Long) : Row("r:${g.id}")
    class AsideHead(val n: Int) : Row("aside")
    class AsideCard(val items: List<FeedItem>, val since: Long) : Row("aside")
    class Empty(val text: String) : Row("empty")
}

private fun rowsOf(home: FeedHome?, shown: List<FeedItem>, aside: Boolean, open: List<String>, fold: List<String>, empty: String): List<Row> {
    if (shown.isEmpty()) return listOf(Row.Empty(empty))
    if (home == null) return shown.map { Row.Item(it, FeedSlot()) }
    val out = ArrayList<Row>()
    out += Row.Bar(home)
    if (home.groups.isEmpty()) return out + shown.map { Row.Item(it, FeedSlot(fresh = home.isNew(it))) }
    home.interrupts.forEach { out += Row.Item(it, FeedSlot(fresh = home.isNew(it))) }
    for (g in home.groups) {
        val folded = g.id in fold
        out += Row.Head(g, folded)
        if (folded) continue
        val (slots, rest) = g.peek(g.id in open)
        slots.forEach { s -> out += if (s.moved) Row.Moved(s.it) else Row.Item(s.it, FeedSlot(fresh = home.isNew(s.it), grouped = true)) }
        if (rest.isNotEmpty()) out += Row.Rest(g, rest, home.since)
    }
    if (home.aside.isNotEmpty()) {
        if (aside) { out += Row.AsideHead(home.aside.size); home.aside.forEach { out += Row.Item(it, FeedSlot(fresh = home.isNew(it))) } }
        else out += Row.AsideCard(home.aside, home.since)
    }
    return out
}

/**
 * 信息流页: 页签, 类别与只看有效, 列表 (今天 / 全部走首屏编排)。App 的 FeedView 给 [card] 带滑动与过渡层的卡, 截图给 FeedCardBody;
 * [moved] 是这次打开里刚标关联错了的 (原组留占位), [initTab] / [initAside] / [initOpen] 只给截图预设。
 */
@Composable
fun FeedPage(
    all: List<FeedItem>,
    marks: FeedMarkStore,
    since: Long,
    heads: Map<String, String>,
    today: Long,
    modifier: Modifier = Modifier,
    initTab: FeedTab = FeedTab.TODAY,
    initAside: Boolean = false,
    initOpen: List<String> = emptyList(),
    list: LazyListState = rememberLazyListState(),
    card: @Composable LazyItemScope.(FeedItem) -> Unit,
) {
    val c = Aioa.colors
    var tab by rememberSaveable { mutableStateOf(initTab) }
    var kind by rememberSaveable { mutableStateOf<String?>(null) }
    var live by rememberSaveable { mutableStateOf(false) }
    var aside by rememberSaveable { mutableStateOf(initAside) }
    var open by rememberSaveable { mutableStateOf(initOpen) }
    var fold by rememberSaveable { mutableStateOf(listOf<String>()) }
    val scope = rememberCoroutineScope()
    val tags = LocalFeedTags.current
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val inTab = all.filter { marks.inTab(it, tab, today) }
    // 标签按群里的顺序, 旧消息里出现但表里没有的排在后面
    val kinds = tags.map { it.id } + all.map { it.kind }.distinct().filter { k -> tags.none { it.id == k } }
    // 打断卡 (#710) 排在最前, 其余保持原顺序 (同 Web FeedView)
    val shown = inTab.filter { (kind == null || it.kind == kind) && (!live || marks.status(it).let { s -> s == ST_OK || s == ST_GO }) }
        .sortedByDescending { it.shape == FeedDeep.SHAPE_ALERT }
    val home = if (tab == FeedTab.TODAY || tab == FeedTab.ALL) feedHome(shown, since, heads, { marks.relMoved(it) }) { k -> marks.relWrong(k) } else null
    val rows = rowsOf(home, shown, aside, open, fold, EMPTY[tab] ?: "这里还没有内容")
    val jump: (String) -> Unit = { id ->
        fold = fold - id
        if (id == FEED_CHIP_ASIDE) aside = true
        val target = when (id) {
            FEED_CHIP_INTERRUPTS -> home?.interrupts?.firstOrNull()?.key
            FEED_CHIP_ASIDE -> "aside"
            else -> "g:$id"
        }
        scope.launch {
            val i = rowsOf(home, shown, aside, open, fold, "").indexOfFirst { it.key == target }
            if (i >= 0) list.animateScrollToItem(i)
        }
    }
    Column(modifier.background(c.page)) {
        Tabs(TAB_ITEMS, tab.name, { tab = FeedTab.valueOf(it) }, Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 8.dp))
        CRow(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            KitChips(kinds.filter { k -> inTab.any { it.kind == k } }, { kind == it }, { tags.labelOf(it) }, { k -> kind = if (kind == k) null else k }, all = "全部 ${inTab.size}", onAll = { kind = null }, count = { k -> inTab.count { it.kind == k } }, modifier = Modifier.weight(1f))
            if (all.any { it.status != null }) Chip("只看有效", live, "circle-check") { live = !live }
        }
        LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(start = PAD.dp, end = PAD.dp, top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(rows, key = { it.key }) { r ->
                when (r) {
                    is Row.Bar -> Point(POINT_FEED_HOME) { FeedHomeBar(r.home, jump) }
                    is Row.Item -> CompositionLocalProvider(LocalFeedSlot provides r.slot) { card(r.it) }
                    is Row.Head -> FeedGroupHead(r.g, r.folded) { f -> fold = if (f) fold + r.g.id else fold - r.g.id }
                    is Row.Moved -> FeedMovedRow(r.it) { marks.toggleRel(r.it.key) }
                    is Row.Rest -> FeedGroupRest(r.items, r.since) { open = open + r.g.id }
                    is Row.AsideHead -> FeedAsideHead(r.n, true) { aside = false }
                    is Row.AsideCard -> FeedAsideCard(r.items, r.since) { aside = true }
                    is Row.Empty -> FeedEmpty(r.text)
                }
            }
        }
    }
}

@Composable
private fun FeedEmpty(text: String) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(top = 60.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon("inbox", c.textSecondary, 36.dp)
        Paragraph(text, c.textSecondary, 13, modifier = Modifier.padding(top = 8.dp))
    }
}

/** 卡片与标题行前的 "新" (上次打开之后到的)。 */
@Composable
fun FeedNewMark(modifier: Modifier = Modifier) {
    val c = Aioa.colors
    KText(FEED_NEW, c.accent, 11, modifier.clip(MARK).background(c.accent.copy(alpha = NEW_ALPHA)).padding(horizontal = 4.dp), weight = FontWeight.Medium)
}

/** 顶上一行: 上次打开之后新增 N 条; 下面一排概览 (要你处理 / 每件事 / 关系不大的, 写新到的条数), 点一格滚到那一段。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FeedHomeBar(home: FeedHome, onJump: (String) -> Unit = {}) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().clip(BAR).border(1.dp, c.border, BAR).padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        CRow(verticalAlignment = Alignment.CenterVertically) {
            Icon("eye", c.textSecondary, 14.dp)
            Spacer(Modifier.width(8.dp))
            KText(home.sinceText(feedSinceStamp(home.since)), c.text, 12, Modifier.weight(1f), maxLines = 2)
        }
        val chips = home.overview
        if (chips.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            chips.forEach { ch ->
                val alert = ch.id == FEED_CHIP_INTERRUPTS
                val color = if (alert) c.warning else if (ch.fresh > 0) c.text else c.textSecondary
                KText(ch.text, color, 12, Modifier.clip(PILL).border(1.dp, c.border, PILL).clickable { onJump(ch.id) }.padding(horizontal = 10.dp, vertical = 4.dp), weight = if (alert) FontWeight.Medium else FontWeight.Normal)
            }
        }
    }
}

/** 组头: 点整行折叠 / 展开; 事的图标与名字, 右边 "新 N · M 条"; 展开时下一行父 Agent 的结论或规则句。 */
@Composable
fun FeedGroupHead(g: FeedHomeGroup, folded: Boolean = false, onFold: (Boolean) -> Unit = {}) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(top = 8.dp).clip(BAR).clickable { onFold(!folded) }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        CRow(verticalAlignment = Alignment.CenterVertically) {
            Icon(if (folded) "chevron-right" else "chevron-down", c.textSecondary, 15.dp)
            Spacer(Modifier.width(4.dp))
            Icon(GOAL_ICON[g.kind] ?: "folder", c.accent, 16.dp)
            Spacer(Modifier.width(6.dp))
            KText(g.goal, c.text, 14, Modifier.weight(1f), weight = FontWeight.SemiBold)
            KText((if (g.fresh > 0) "$FEED_NEW ${g.fresh}$SEP" else "") + "${g.items.size} 条", c.textSecondary, 12)
        }
        if (!folded) Paragraph(g.line, c.textSecondary, 13, maxLines = 3, modifier = Modifier.padding(start = 19.dp))
    }
}

/** 一行标题 + 站点时间 (组里收起的那几条, 关系不大的收起时露的几条)。 */
@Composable
private fun PeekRow(e: FeedItem, since: Long) {
    val c = Aioa.colors
    CRow(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (feedHomeIsNew(since, e.ts)) FeedNewMark(Modifier.padding(end = 6.dp))
        KText(e.title, c.text, 13, Modifier.weight(1f))
        KText("${e.site ?: e.source}$SEP${feedCardTime(e.time)}", c.textSecondary, 12, Modifier.padding(start = 8.dp))
    }
}

/** 组里没露的几条: 一张卡列标题行, 底部 "还有 N 条" 展开成完整卡片。 */
@Composable
fun FeedGroupRest(items: List<FeedItem>, since: Long, onOpen: () -> Unit) {
    val c = Aioa.colors
    Card(Modifier.fillMaxWidth(), onClick = onOpen) {
        items.take(FEED_ASIDE_PEEK).forEach { PeekRow(it, since) }
        CRow(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon("chevron-down", c.accent, 15.dp)
            Spacer(Modifier.width(4.dp))
            KText(feedGroupMore(items.size), c.accent, 13)
        }
    }
}

/** 刚标关联错了的那条在原位置留的一行: "已移到关系不大的 · 标题" + 撤销。 */
@Composable
fun FeedMovedRow(e: FeedItem, onUndo: () -> Unit) {
    val c = Aioa.colors
    CRow(Modifier.fillMaxWidth().clip(BAR).border(1.dp, c.border, BAR).padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        KText("$FEED_MOVED_TEXT$SEP${e.title}", c.textSecondary, 13, Modifier.weight(1f))
        CRow(Modifier.clip(BAR).clickable(onClick = onUndo).padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon("undo-2", c.accent, 14.dp)
            Spacer(Modifier.width(4.dp))
            KText("撤销", c.accent, 13, weight = FontWeight.Medium)
        }
    }
}

/** 关系不大的展开后的头一行 (带收起)。 */
@Composable
fun FeedAsideHead(n: Int, open: Boolean, modifier: Modifier = Modifier, onToggle: () -> Unit) {
    val c = Aioa.colors
    CRow(modifier.fillMaxWidth().padding(top = if (open) 8.dp else 0.dp), verticalAlignment = Alignment.CenterVertically) {
        KText(FEED_ASIDE_TITLE, c.text, 14, weight = FontWeight.SemiBold)
        KText("$SEP${feedAsideSub(n)}", c.textSecondary, 12, Modifier.weight(1f))
        CRow(Modifier.clip(BAR).clickable(onClick = onToggle).padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (open) "chevron-up" else "chevron-down", c.accent, 15.dp)
            Paragraph(if (open) "收起" else "展开", c.accent, 13)
        }
    }
}

/** 关系不大的收起: 一张卡, 头一行 + 前几条标题与站点时间; 点卡或 "展开" 换成完整卡片。 */
@Composable
fun FeedAsideCard(items: List<FeedItem>, since: Long, onOpen: () -> Unit) {
    Card(Modifier.fillMaxWidth(), onClick = onOpen) {
        FeedAsideHead(items.size, false, onToggle = onOpen)
        items.take(FEED_ASIDE_PEEK).forEach { PeekRow(it, since) }
    }
}
