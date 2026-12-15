package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.page
import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.kit.RevealAction
import com.hengxin.aioa.kit.SwipeQuick
import com.hengxin.aioa.kit.SwipeReveal
import com.hengxin.aioa.kit.liuliSpec
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import java.util.Calendar

private const val PAD = 16
private val TAB_ITEMS = FeedTab.entries.map { TabItem(it.name, it.label) }
// 标噪音后卡片淡出再离开列表; 减弱动效时直接移走
private const val FADE_MS = 300
private val EMPTY = mapOf(FeedTab.STAR to "还没有收藏, 点条目右上角的星标收藏", FeedTab.NOISE to "没有标为噪音的条目")
// 今天卡片一行最多几格, 多了挤
private const val MAX_STATS = 4

/** 信息流: 群里所有推送按条目平铺; 今天 / 全部 / 收藏 / 用过 / 噪音, 类别筛选, 右滑用过了, 左滑标失效, 长按出反馈菜单; 标记存服务端 (#678), 标噪音的淡出移到噪音页 */
@Composable
fun FeedView(messages: List<ServerFrame.Msg>, group: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val c = Aioa.colors
    val marks = remember(group) { FeedSignals.of(context, group) }
    var tab by rememberSaveable { mutableStateOf(FeedTab.TODAY) }
    var kind by rememberSaveable { mutableStateOf<String?>(null) }
    var live by rememberSaveable { mutableStateOf(false) }
    var swiped by remember { mutableStateOf<String?>(null) }
    val tags = LocalFeedTags.current
    val all = remember(messages.size, messages.lastOrNull()?.seq, tags) { feedItems(messages, tags) }
    val today = remember(all) { startOfDay() }
    LaunchedEffect(marks, all) { marks.load(all.map { it.key }) }
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val inTab = all.filter { marks.inTab(it, tab, today) }
    // 标签按群里的顺序, 旧消息里出现但表里没有的排在后面
    val kinds = remember(all, tags) { tags.map { it.id } + all.map { it.kind }.distinct().filter { k -> tags.none { it.id == k } } }
    // 打断卡 (#710, attention: interrupt) 排在最前, 其余保持原顺序 (同 Web FeedView)
    val shown = inTab.filter { (kind == null || it.kind == kind) && (!live || marks.status(it).let { s -> s == ST_OK || s == ST_GO }) }
        .sortedByDescending { it.shape == com.hengxin.aioa.proto.FeedDeep.SHAPE_ALERT }
    Column(modifier.background(c.page)) {
        Tabs(TAB_ITEMS, tab.name, { tab = FeedTab.valueOf(it) }, Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 8.dp))
        Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            KitChips(kinds.filter { k -> inTab.any { it.kind == k } }, { kind == it }, { tags.labelOf(it) }, { k -> kind = if (kind == k) null else k }, all = "全部 ${inTab.size}", onAll = { kind = null }, count = { k -> inTab.count { it.kind == k } }, modifier = Modifier.weight(1f))
            if (all.any { it.status != null }) Chip("只看有效", live, "circle-check") { live = !live }
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = PAD.dp, end = PAD.dp, top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (tab == FeedTab.TODAY && inTab.isNotEmpty()) item(key = "today") { TodayCard(inTab, kinds, marks) }
            if (shown.isEmpty()) item(key = "empty") { Empty(EMPTY[tab] ?: "这里还没有内容") }
            items(shown, key = { it.key }) {
                val fade = Modifier.animateItem(fadeInSpec = null, placementSpec = liuliSpec(spring()), fadeOutSpec = liuliSpec(tween(FADE_MS)))
                SwipeItem(it, marks, swiped, fade) { k -> swiped = k }
            }
        }
    }
}

private fun startOfDay(): Long = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis

/** 今天概览: 只列实际出现的类别; 有状态的福利才显示 "有效"; 全是普通消息时提示还没用信息流格式。 */
@Composable
private fun TodayCard(items: List<FeedItem>, order: List<String>, marks: FeedMarkStore) {
    val context = LocalContext.current
    val c = Aioa.colors
    val now = System.currentTimeMillis()
    val tags = LocalFeedTags.current
    val kinds = order.map { k -> k to items.count { it.kind == k } }.filter { it.second > 0 }.take(MAX_STATS)
    // "有效" 统计所有带状态的条目, 不再只认某一个标签
    val rated = items.filter { it.status != null }
    val ok = rated.count { marks.status(it).let { s -> s == ST_OK || s == ST_GO } }
    Card {
        Row(verticalAlignment = Alignment.CenterVertically) {
            KText("今天 · ${DateFormat.format("M-d", now)}", c.text, 15, weight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            Paragraph("截至 ${DateFormat.getTimeFormat(context).format(now)}", c.textSecondary, 12)
        }
        if (kinds.all { it.first == TAG_OTHER }) {
            Paragraph("今天 ${items.size} 条都是普通消息, 推送方切到信息流格式后会按类别统计", c.textSecondary, 12, modifier = Modifier.padding(top = 8.dp))
            return@Card
        }
        Row(Modifier.padding(top = 12.dp).fillMaxWidth()) {
            kinds.forEach { (k, n) -> Stat(tags.labelOf(k), n, kindColor(k)) }
            if (rated.isNotEmpty()) Stat("仍有效", ok, c.success)
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.Stat(label: String, n: Int, color: Color) {
    val c = Aioa.colors
    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
        KText("$n", color, 22, weight = FontWeight.Bold)
        Paragraph(label, c.textSecondary, 12)
    }
}

@Composable
private fun Empty(text: String) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(top = 60.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon("inbox", c.textSecondary, 36.dp)
        Paragraph(text, c.textSecondary, 13, modifier = Modifier.padding(top = 8.dp))
    }
}

/** 右滑: 用过了 (再滑取消); 左滑露出 "失效" 按钮, 点了才标记。都不移走, 只改标记。 */
@Composable
private fun SwipeItem(it: FeedItem, marks: FeedMarkStore, swiped: String?, modifier: Modifier, onSwiped: (String?) -> Unit) {
    val c = Aioa.colors
    val open = swiped == it.key
    val dead = marks.has(MARK_DEAD, it.key)
    val mark = RevealAction(if (dead) "circle-check" else "ban", if (dead) "恢复" else "失效", c.textSecondary) { marks.toggle(MARK_DEAD, it.key) }
    val used = SwipeQuick("square-check", c.success) { marks.toggle(MARK_USED, it.key) }
    Box(modifier.fillMaxWidth().clip(RoundedCornerShape(AioaShape.container))) {
        SwipeReveal(open, { o -> onSwiped(if (o) it.key else if (open) null else swiped) }, listOf(mark), used) { FeedItemCard(it, marks, Modifier.fillMaxWidth()) }
    }
}
