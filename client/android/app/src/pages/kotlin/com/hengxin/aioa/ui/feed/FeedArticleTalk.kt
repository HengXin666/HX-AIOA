package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text as KText
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 阅读页文末 "群里聊这条" (#896, 同 Web ArticleView 的 Talk + Composer):
// 列本群引用这篇的消息 (人名 · 时间 + 去掉引用行的正文), 下面带引用的输入框, 发出去会带上这篇 (回复推送那条; 一批多篇时第一行 "> 标题")。

const val FEED_TALK_TITLE = "群里聊这条"
const val FEED_TALK_EMPTY = "还没有人聊这条"
const val FEED_TALK_HINT = "说点什么, 会带上这篇发到群里"
const val FEED_TALK_SEND = "发送"
const val FEED_QUOTE_PREFIX = "> "

/** 聊这篇的一条消息, App 从群消息整理好给过来。 */
data class FeedTalkLine(val key: String, val name: String, val text: String, val ts: Long)

/** App 给的群里聊天: 列出聊这篇的消息, 发一条 (成功给 true)。 */
interface FeedTalkHost {
    fun lines(it: FeedItem): List<FeedTalkLine>
    fun send(it: FeedItem, text: String): Boolean
}

/** 没给 (截图默认) 时只画空列表, 输入框可打字不发。 */
val LocalFeedTalk = staticCompositionLocalOf<FeedTalkHost?> { null }

/** 列表里显示的正文: 去掉 "> " 开头的引用行 (同 Web Talk)。 */
fun feedTalkBody(text: String): String = text.lines().filterNot { it.startsWith(FEED_QUOTE_PREFIX) }.joinToString("\n").trim()

/** 发出去的正文: 一批只有这一篇时原样, 否则第一行带 "> 标题" (同 Web quoteLine)。 */
fun feedTalkOutgoing(it: FeedItem, text: String, single: Boolean): String = if (single) text.trim() else "$FEED_QUOTE_PREFIX${it.title}\n${text.trim()}"

private val CLOCK = SimpleDateFormat("HH:mm", Locale.ROOT)

@Composable
fun FeedTalkSection(it: FeedItem, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val host = LocalFeedTalk.current
    val lines = host?.lines(it).orEmpty()
    var draft by remember(it.key) { mutableStateOf("") }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        KText(FEED_TALK_TITLE, c.text, 16, weight = FontWeight.SemiBold)
        if (lines.isEmpty()) KText(FEED_TALK_EMPTY, c.textSecondary, 14)
        lines.forEach { l ->
            Column {
                KText("${l.name} · ${CLOCK.format(Date(l.ts))}", c.textSecondary, 12)
                Paragraph(feedTalkBody(l.text), c.text, 14)
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Field(draft, { d -> draft = d }, Modifier.weight(1f), placeholder = FEED_TALK_HINT, singleLine = false, maxLines = 4)
            HxButton(FEED_TALK_SEND, { if (draft.isNotBlank() && host?.send(it, draft) == true) draft = "" }, enabled = draft.isNotBlank() && host != null)
        }
    }
}
