package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.kit.AioaShape
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitSegment
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.kit.RevealAction
import com.hengxin.aioa.kit.SwipeQuick
import com.hengxin.aioa.kit.SwipeReveal
import com.hengxin.aioa.kit.liuliSpec
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import java.util.Calendar

// 标噪音后卡片淡出再离开列表; 减弱动效时直接移走
private const val FADE_MS = 300

/**
 * 信息流: 页面本身是 pages 里的 [FeedPage] (页签, 类别筛选, 首屏编排, 截图同一份), 这里接上服务端标记, 上次打开与 App 才有的卡:
 * 右滑用过了, 左滑标失效, 长按出反馈菜单, 点开过渡层; 标记存服务端 (#678), 标噪音的淡出移到噪音页
 */
@Composable
fun FeedView(messages: List<ServerFrame.Msg>, group: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val marks = remember(group) { FeedSignals.of(context, group).also { it.moved.clear() } }
    var swiped by remember { mutableStateOf<String?>(null) }
    val since = remember(group) { feedSeenTake(context, group) }
    val tags = LocalFeedTags.current
    val all = remember(messages.size, messages.lastOrNull()?.seq, tags) { feedItems(messages, tags) }
    val today = remember(all) { startOfDay() }
    LaunchedEffect(marks, all) { marks.load(all.map { it.key }) }
    val heads = remember(messages.size, messages.lastOrNull()?.seq) { feedHeads(messages) }
    FeedPage(all, marks, since, heads, today, modifier) {
        val fade = Modifier.animateItem(fadeInSpec = null, placementSpec = liuliSpec(spring()), fadeOutSpec = liuliSpec(tween(FADE_MS)))
        SwipeItem(it, marks, swiped, fade) { k -> swiped = k }
    }
}

private fun startOfDay(): Long = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis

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

private const val VIEW_FEED = "信息流"
private const val VIEW_CHAT = "聊天"

/** 信息流群顶上的视图分段 (#851, 切点 ui.chat.view.switch, 同 Web 页头 信息流 | 聊天): 看板与聊天是同一个群的两个视图。 */
@Composable
fun FeedViewTabs(chat: Boolean, onPick: (Boolean) -> Unit) {
    KitSegment(listOf(false, true), chat, { if (it) VIEW_CHAT else VIEW_FEED }, onPick, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), fill = true)
}
