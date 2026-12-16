package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.proto.FeedRels
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 首屏编排 (切点 ui.feed.home, #732, 同 Web FeedHome.tsx): 顶上一行 → 打断卡 → 每件事 (组头一句 + 卡片) → 顺便看看 (默认收起, 露前几条标题)
const val POINT_FEED_HOME = "ui.feed.home"
private const val SEP = " · "
private val BAR = RoundedCornerShape(AioaShape.container)
private val GOAL_ICON = mapOf(FeedRels.KIND_PROJECT to "folder", FeedRels.KIND_IDEA to "lightbulb")

/** "上次打开" 的时刻写法, 同 Web sinceStamp: "12-16 22:40"。 */
fun feedSinceStamp(ms: Long): String = SimpleDateFormat("MM-dd HH:mm", Locale.ROOT).format(Date(ms))

/**
 * 信息流列表里首屏的几段: 有分组时 顶上一行, 打断卡, 各组, 顺便看看; 没有分组时 顶上一行 + 平铺 (同现在)。
 * [card] 画一条 (App 给带滑动与过渡层的卡, 截图给 FeedCardBody), [aside] 顺便看看是否展开。
 */
fun LazyListScope.feedHomeItems(home: FeedHome, aside: Boolean, onAside: (Boolean) -> Unit, card: @Composable LazyItemScope.(FeedItem) -> Unit) {
    item(key = "home-bar") { Point(POINT_FEED_HOME) { FeedHomeBar(home) } }
    if (home.groups.isEmpty()) {
        items(home.interrupts + home.aside, key = { it.key }) { card(it) }
        return
    }
    items(home.interrupts, key = { it.key }) { card(it) }
    for (g in home.groups) {
        item(key = "g:${g.kind}:${g.goal}") { FeedGroupHead(g) }
        items(g.items, key = { it.key }) { card(it) }
    }
    if (home.aside.isEmpty()) return
    item(key = "aside") { if (aside) FeedAsideHead(home.aside.size, true) { onAside(false) } else FeedAsideCard(home.aside) { onAside(true) } }
    if (aside) items(home.aside, key = { it.key }) { card(it) }
}

/** 顶上一行: 上次打开之后新增 N 条, 再列 要你处理 / 挂在你的事上 / 顺便。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FeedHomeBar(home: FeedHome) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().clip(BAR).border(1.dp, c.border, BAR).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.Top) {
        Icon("eye", c.textSecondary, 14.dp, Modifier.padding(top = 2.dp))
        Spacer(Modifier.width(8.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            KText(home.sinceText(feedSinceStamp(home.since)), c.text, 12)
            home.counts.forEachIndexed { i, s -> KText(s, if (i == 0 && home.interrupts.isNotEmpty()) c.warning else c.textSecondary, 12, weight = if (i == 0 && home.interrupts.isNotEmpty()) FontWeight.Medium else FontWeight.Normal) }
        }
    }
}

/** 组头: 事的图标与名字, 右边条数; 下一行父 Agent 的结论或规则句。 */
@Composable
fun FeedGroupHead(g: FeedHomeGroup) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(GOAL_ICON[g.kind] ?: "folder", c.accent, 16.dp)
            Spacer(Modifier.width(6.dp))
            KText(g.goal, c.text, 14, Modifier.weight(1f), weight = FontWeight.SemiBold)
            KText("${g.items.size} 条", c.textSecondary, 12)
        }
        Paragraph(g.line, c.textSecondary, 13, maxLines = 3)
    }
}

/** 顺便看看展开后的头一行 (带收起)。 */
@Composable
fun FeedAsideHead(n: Int, open: Boolean, modifier: Modifier = Modifier, onToggle: () -> Unit) {
    val c = Aioa.colors
    Row(modifier.fillMaxWidth().padding(top = if (open) 8.dp else 0.dp), verticalAlignment = Alignment.CenterVertically) {
        KText(FEED_ASIDE_TITLE, c.text, 14, weight = FontWeight.SemiBold)
        KText("$SEP${feedAsideSub(n)}", c.textSecondary, 12, Modifier.weight(1f))
        Row(Modifier.clip(BAR).clickable(onClick = onToggle).padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (open) "chevron-up" else "chevron-down", c.accent, 15.dp)
            Paragraph(if (open) "收起" else "展开", c.accent, 13)
        }
    }
}

/** 顺便看看收起: 一张卡, 头一行 + 前几条标题与站点时间; 点卡或 "展开" 换成完整卡片。 */
@Composable
fun FeedAsideCard(items: List<FeedItem>, onOpen: () -> Unit) {
    val c = Aioa.colors
    Card(Modifier.fillMaxWidth(), onClick = onOpen) {
        FeedAsideHead(items.size, false, onToggle = onOpen)
        items.take(FEED_ASIDE_PEEK).forEach { e ->
            Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                KText(e.title, c.text, 13, Modifier.weight(1f))
                KText("${e.site ?: e.source}$SEP${feedCardTime(e.time)}", c.textSecondary, 12, Modifier.padding(start = 8.dp))
            }
        }
    }
}
