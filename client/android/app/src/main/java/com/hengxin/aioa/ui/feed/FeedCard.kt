package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.MailAvatar

// 画法在 pages (FeedCardView.kt, 截图测的是同一份); 这里只接 App 的东西: 网站图标, 服务端存的反馈信号 (#678), 点开出过渡层
private val SITE_ICON: @Composable (String, Dp, Boolean) -> Unit = { site, size, fill -> MailAvatar(site, site, size, fill = fill) }

/** 一条推送: 点哪里都先出过渡层 (切点 ui.feed.expand 的安卓 core: 实现), 深读卡的 "读原文" 除外; 旧格式 HTML 条目仍看原卡片。 */
@Composable
fun FeedItemCard(it: FeedItem, marks: FeedMarkStore, modifier: Modifier = Modifier, flat: Boolean = false) {
    val context = LocalContext.current
    var peek by remember { mutableStateOf(false) }
    var focus by remember { mutableStateOf<Pair<String, String>?>(null) }
    val html = it.html
    CompositionLocalProvider(LocalFeedSiteIcon provides SITE_ICON) {
        if (peek) {
            val close = { peek = false; focus = null }
            if (html != null) FeedHtmlSheet(it.summary ?: it.title, html, close) else FeedPeek(it, marks, focus, close)
        }
        // 深读卡 "读原文" 直接去原站 (#663), 记一次打开过
        FeedCardBody(it, marks, modifier, flat, onSource = { link -> marks.opened(it.key); Browser.open(context, link.second) }) { link -> focus = link; peek = true }
    }
}

/** 聊天里的推送卡 (切点 ui.feed.bubble): 画法见 FeedBubbleBody, 每条是带过渡层的 FeedItemCard。 */
@Composable
fun FeedBubble(m: ServerFrame.Msg, group: String, footer: @Composable () -> Unit) {
    val context = LocalContext.current
    val items = remember(m.feed) { feedOf(m) }
    val marks = remember(group) { FeedSignals.of(context, group) }
    LaunchedEffect(marks, items) { marks.load(items.map { it.key }) }
    FeedBubbleBody(items, footer) { FeedItemCard(it, marks, Modifier.fillMaxWidth()) }
}
