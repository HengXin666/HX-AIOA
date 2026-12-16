package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.page
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.platform.LocalContext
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

/**
 * 信息流: 今天 / 全部 / 收藏 / 用过 / 噪音, 类别筛选, 右滑用过了, 左滑标失效, 长按出反馈菜单; 标记存服务端 (#678), 标噪音的淡出移到噪音页;
 * 今天 / 全部是首屏编排 (#732, 同 Web FeedView): 顶上 "上次打开之后新增 N 条", 打断卡置顶, 强关联按事分组, 其余进顺便看看 (默认收起); 一条强关联都没有时平铺
 */
@Composable
fun FeedView(messages: List<ServerFrame.Msg>, group: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val c = Aioa.colors
    val marks = remember(group) { FeedSignals.of(context, group) }
    var tab by rememberSaveable { mutableStateOf(FeedTab.TODAY) }
    var kind by rememberSaveable { mutableStateOf<String?>(null) }
    var live by rememberSaveable { mutableStateOf(false) }
    var swiped by remember { mutableStateOf<String?>(null) }
    var aside by rememberSaveable(group) { mutableStateOf(false) }
    val since = remember(group) { feedSeenTake(context, group) }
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
    val heads = remember(messages.size, messages.lastOrNull()?.seq) { feedHeads(messages) }
    val home = if (tab == FeedTab.TODAY || tab == FeedTab.ALL) feedHome(shown, since, heads) { k -> marks.relWrong(k) } else null
    Column(modifier.background(c.page)) {
        Tabs(TAB_ITEMS, tab.name, { tab = FeedTab.valueOf(it) }, Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 8.dp))
        Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            KitChips(kinds.filter { k -> inTab.any { it.kind == k } }, { kind == it }, { tags.labelOf(it) }, { k -> kind = if (kind == k) null else k }, all = "全部 ${inTab.size}", onAll = { kind = null }, count = { k -> inTab.count { it.kind == k } }, modifier = Modifier.weight(1f))
            if (all.any { it.status != null }) Chip("只看有效", live, "circle-check") { live = !live }
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = PAD.dp, end = PAD.dp, top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (shown.isEmpty()) item(key = "empty") { Empty(EMPTY[tab] ?: "这里还没有内容") }
            val card: @Composable androidx.compose.foundation.lazy.LazyItemScope.(FeedItem) -> Unit = {
                val fade = Modifier.animateItem(fadeInSpec = null, placementSpec = liuliSpec(spring()), fadeOutSpec = liuliSpec(tween(FADE_MS)))
                SwipeItem(it, marks, swiped, fade) { k -> swiped = k }
            }
            if (home != null && shown.isNotEmpty()) feedHomeItems(home, aside, { aside = it }, card)
            else items(shown, key = { it.key }) { card(it) }
        }
    }
}

private fun startOfDay(): Long = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis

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
