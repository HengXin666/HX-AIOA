package com.hengxin.aioa.ui.feed

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import com.hengxin.hxui.slab
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Icon
import com.hengxin.aioa.kit.KitCoverImage
import com.hengxin.hxui.LocalReduceMotion
import com.hengxin.hxui.Point
import com.hengxin.hxui.page
import com.hengxin.hxui.Text as KText
import kotlinx.coroutines.launch

// 阅读页 (#853, 切点 ui.feed.expand 的安卓 core:): 主人原话 "点进去之后, 现在是下滑看下一篇文章, 能不能变成左右滑啊? ...
// 可以把页面设计成从左侧弹出: 如果用户往右滑, 就把它缩回去; 如果往左滑, 就展示下一篇文章。"
// 点一行从左侧滑入; 手指往右拖, 页面跟手右移, 过三成宽度松手就收回列表; 往左拖, 下一篇从右边跟进来, 过三成换篇 (没有下一篇时橡皮筋弹回);
// 竖着滑照常读正文; 右上 × 与返回键往左缩回。正文: 文章走 FeedArticleBody, 短讯是封面大图 + FeedPeekBody; 底部一行写下一篇。
private const val ENTER_MS = 240
private const val OUT_MS = 180
private const val SWIPE_PART = 0.3f
private const val RESIST = 0.3f
private const val OFF_LEFT = -1f
private val COVER_MAX_H = 280.dp
private val PAGE_SHAPE = RoundedCornerShape(14.dp)

/** 底部提示 (同 Web 阅读页): 有下一篇写 "左滑下一条: 标题", 最后一篇写怎么回去。 */
fun feedNextHint(next: FeedItem?): String = next?.let { n -> "左滑下一条: ${n.title}" } ?: "已经是最后一条 · 右滑回列表"

/** 阅读页: [list] 是列表当前这一列, 从 [start] 读起; 停在哪篇记 "打开过" 并经 [onGo] 给它的 key, 收回给 null。 */
@Composable
fun FeedReader(list: List<FeedItem>, start: Int, marks: FeedMarkStore, actions: FeedPeekActions, onGo: (String?) -> Unit, modifier: Modifier = Modifier, longOf: (FeedItem) -> FeedItem? = { null }, onLong: (FeedItem) -> Unit = {}, talkKey: String? = null) = Point(POINT_FEED_EXPAND) {
    if (list.isEmpty()) return@Point
    val scope = rememberCoroutineScope()
    val still = LocalReduceMotion.current
    var index by remember { mutableIntStateOf(start.coerceIn(0, list.lastIndex)) }
    var width by remember { mutableFloatStateOf(1f) }
    // dx 是手指拖出的位移 (像素), place 是进出场位置 (宽度的倍数, -1 在左边外面)
    var dx by remember { mutableFloatStateOf(0f) }
    var place by remember { mutableFloatStateOf(if (still) 0f else OFF_LEFT) }
    val at = index.coerceAtMost(list.lastIndex)
    val cur = list[at]
    val next = list.getOrNull(at + 1)
    LaunchedEffect(Unit) { if (place != 0f) animate(place, 0f, animationSpec = tween(ENTER_MS)) { v, _ -> place = v } }
    LaunchedEffect(cur.key) { marks.opened(cur.key); onGo(cur.key) }
    val shut: () -> Unit = { scope.launch { if (!still) animate(place, OFF_LEFT, animationSpec = tween(OUT_MS)) { v, _ -> place = v }; onGo(null) } }
    val close = remember(actions) { FeedPeekActions(actions.browse, actions.copy) { shut() } }
    val settle: () -> Unit = {
        scope.launch {
            when {
                dx > width * SWIPE_PART -> { animate(dx, width, animationSpec = tween(OUT_MS)) { v, _ -> dx = v }; onGo(null) }
                dx < -width * SWIPE_PART && next != null -> { animate(dx, -width, animationSpec = tween(OUT_MS)) { v, _ -> dx = v }; index = at + 1; dx = 0f }
                else -> animate(dx, 0f, animationSpec = spring()) { v, _ -> dx = v }
            }
        }
    }
    val drag = Modifier.pointerInput(at, next != null) {
        detectHorizontalDragGestures(onDragEnd = settle, onDragCancel = settle) { change, amount ->
            change.consume()
            dx += if (dx + amount < 0 && next == null) amount * RESIST else amount
        }
    }
    Box(modifier.fillMaxSize().onSizeChanged { width = it.width.coerceAtLeast(1).toFloat() }.then(drag)) {
        if (dx < 0 && next != null) key(next.key) {
            ReaderPage(next, list.getOrNull(at + 2), marks, close, longOf, onLong, false, Modifier.graphicsLayer { translationX = dx + width })
        }
        // 换篇后按 key 重建: 新的一篇从头读, 不带上一篇的滚动位置
        key(cur.key) {
            ReaderPage(cur, next, marks, close, longOf, onLong, cur.key == talkKey, Modifier.graphicsLayer { translationX = dx + place * width })
        }
    }
}

@Composable
private fun ReaderPage(it: FeedItem, next: FeedItem?, marks: FeedMarkStore, actions: FeedPeekActions, longOf: (FeedItem) -> FeedItem?, onLong: (FeedItem) -> Unit, toTalk: Boolean, modifier: Modifier) {
    val c = Aioa.colors
    Column(modifier.fillMaxSize().background(c.page).padding(top = 8.dp)) {
        // 正文铺在一块实底上 (#1151, 同列表行): 琉璃主题页面底透明, 标题, 正文与走势直接压在壁纸上看不清
        Column(Modifier.weight(1f).padding(horizontal = 8.dp).fillMaxWidth().slab(PAGE_SHAPE).padding(top = 8.dp)) {
            if (it.isArticle) FeedArticleBody(it, marks, actions, Modifier.weight(1f), toTalk = toTalk)
            else {
                it.cover?.let { cv ->
                    Box(Modifier.padding(horizontal = 12.dp).fillMaxWidth().heightIn(max = COVER_MAX_H).background(c.surfaceAlt)) {
                        KitCoverImage(cv.url, cv.alt) {}
                    }
                }
                FeedPeekBody(it, marks, null, actions, Modifier.weight(1f).padding(top = 8.dp), long = longOf(it), onLong = onLong)
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (next != null) "chevron-left" else "chevron-right", c.textSecondary, 14.dp)
            Spacer(Modifier.width(6.dp))
            KText(feedNextHint(next), c.textSecondary, 12, Modifier.weight(1f), maxLines = 1)
        }
    }
}
