package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.DialogBackdrop
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.browser.Browser
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.Envelope
import com.hengxin.aioa.proto.chatText
import com.hengxin.aioa.ui.chat.HtmlCard
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors

private const val HTML_MAX_DP = 4000
private const val TITLE_LINES = 3

/** 点开总览里的一条 (邮件以外): 完整渲染 Markdown 或 HTML 卡片, 可去所在的群定位到它, 或打开链接。 */
@Composable
fun EventSheet(ev: Envelope, onClose: () -> Unit, toChat: () -> Unit) {
    val c = Aioa.colors
    val context = LocalContext.current
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler(onBack = onClose)
        DialogBackdrop { Column(Modifier.fillMaxSize().systemBarsPadding()) {
            // 二级页顶栏 (布局 v2 PageBar): 返回即关闭, 标题是来源, 小字是多久前
            PageBar(ev.source.name, onClose, sub = ago(ev.ts))
            Column(
                Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PAGE_MARGIN),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(ev.title, c.text, 22, weight = FontWeight.SemiBold, maxLines = TITLE_LINES)
                val html = ev.html
                if (html != null) {
                    HtmlCard(html, maxHeight = HTML_MAX_DP.dp)
                } else {
                    val body = ev.markdown ?: ev.summary ?: ""
                    val text = if (body.isNotEmpty()) body else ev.chatText()
                    MarkdownText(text, MdColors(c.text, c.textSecondary, c.accent, c.surfaceAlt))
                }
            }
            // 底部动作: 次要 "打开链接" + 主键 "去消息里看" (每屏一个 Default)
            Row(Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ev.url?.let { url -> HxButton("打开链接", { Browser.open(context, url) }, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "external-link") }
                HxButton("去消息里看", toChat, Modifier.weight(1f), icon = "message-circle")
            }
        } }
    }
}
