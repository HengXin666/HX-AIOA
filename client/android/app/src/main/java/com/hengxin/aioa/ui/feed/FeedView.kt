package com.hengxin.aioa.ui.feed

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.browser.Browser
import com.hengxin.hxui.KitImageLoader
import com.hengxin.hxui.LocalKitImages
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ServerFrame
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.ui.chat.MailAvatar
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors
import com.hengxin.aioa.ui.clipCopy
import com.hengxin.aioa.ui.cloudagent.CaMediaLoader

private val WALL_SITE_ICON: @Composable (String, Dp, Boolean) -> Unit = { site, size, fill -> MailAvatar(site, site, size, fill = fill) }

/**
 * 信息流群的主体 (#874): 页面本身是 pages 里的 [FeedWall] (频道行 + 两列封面墙 + 整页详情, 截图同一份), 这里接 App 的东西:
 * 服务端存的本人信号 (#678), 封面与详情图片经 OkHttp 加载, 网站图标, 内置浏览器与复制; 打开的那条随页面保存, 返回键先关详情。
 */
@Composable
fun FeedView(messages: List<ServerFrame.Msg>, group: String, modifier: Modifier = Modifier, send: ((String, ServerFrame.Msg?) -> Boolean)? = null) {
    val context = LocalContext.current
    val marks = remember(group) { FeedSignals.of(context, group) }
    val tags = LocalFeedTags.current
    val all = remember(messages.size, messages.lastOrNull()?.seq, tags) { feedItems(messages, tags) }
    LaunchedEffect(marks, all) { marks.load(all.map { it.key }) }
    // 文章行 (#896): 作者头像取推送这条的那条消息的发送者, 群里 N 条按本群引用这篇的消息现算
    val bySeq = remember(messages.size, messages.lastOrNull()?.seq) { messages.associateBy { it.seq } }
    val talkOf = remember(messages.size, messages.lastOrNull()?.seq, all) { feedTalkOf(messages, all) }
    val talk = remember(talkOf) { talkOf.mapValues { it.value.size } }
    // 阅读页 群里聊这条 (#896): 列本群引用这篇的消息; 发出去回复推送那条, 一批多篇时第一行带 "> 标题"
    val onSend = send
    val talkHost = remember(talkOf, onSend) {
        object : FeedTalkHost {
            override fun lines(it: FeedItem) = talkOf[it.key].orEmpty().map { m -> FeedTalkLine(m.id ?: m.seq.toString(), com.hengxin.aioa.ui.chat.Names.of(m), m.text, m.ts) }
            override fun send(it: FeedItem, text: String): Boolean {
                val single = all.count { e -> e.seq == it.seq } <= 1
                return onSend?.invoke(feedTalkOutgoing(it, text, single), bySeq[it.seq]) ?: false
            }
        }
    }
    var open by rememberSaveable(group) { mutableStateOf<String?>(null) }
    val images = remember(context) { KitImageLoader { url -> CaMediaLoader.load(context, url) } }
    val actions = remember(context) { FeedPeekActions(browse = { url -> Browser.open(context, url) }, copy = { url -> clipCopy(context, url, "已复制链接") }, close = { open = null }) }
    BackHandler(enabled = open != null) { open = null }
    CompositionLocalProvider(
        LocalKitImages provides images,
        LocalFeedSiteIcon provides WALL_SITE_ICON,
        LocalFeedTalkCount provides { e -> talk[e.key] ?: 0 },
        LocalFeedTalk provides talkHost.takeIf { onSend != null },
        LocalFeedAuthorFace provides { e, size ->
            bySeq[e.seq]?.let { m -> com.hengxin.aioa.ui.chat.SenderAvatar(m, size) } ?: com.hengxin.aioa.kit.KitAvatar(e.source, size, com.hengxin.aioa.kit.Face.Agent(null))
        },
        LocalFeedArticleBody provides { md ->
            val c = Aioa.colors
            MarkdownText(md, MdColors(c.text, c.textSecondary, c.accent, c.surfaceAlt), Modifier, extLinks = false)
        },
    ) {
        FeedWall(all, marks, open, { open = it }, actions, modifier, onRefill = { feedRefill(context, group) })
    }
}

// 刷到底补货 (#896, 同 Web feed-refill): 本机按群 15 分钟只发一次, 失败不提示, 界面不写到底了
private const val REFILL_GAP_MS = 15L * 60 * 1000
private val refillLast = HashMap<String, Long>()
private val refillScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

private fun feedRefill(context: android.content.Context, group: String) {
    val now = System.currentTimeMillis()
    synchronized(refillLast) {
        if (now - (refillLast[group] ?: 0L) < REFILL_GAP_MS) return
        refillLast[group] = now
    }
    val app = context.applicationContext
    refillScope.launch {
        runCatching { Api.call(app, "POST", listOf(Constants.FEED_REFILL_PATH), JSONObject().put("channel", group)) }
    }
}
