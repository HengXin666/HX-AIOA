package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.DialogBackdrop
import com.hengxin.aioa.kit.page
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import com.hengxin.aioa.kit.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.ui.chat.HtmlCard

private const val HTML_MAX_DP = 4000

/** 旧格式条目点开: 全屏看推送方原来的 HTML 卡片。 */
@Composable
fun FeedHtmlSheet(title: String, html: String, onClose: () -> Unit) {
    val c = Aioa.colors
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler(onBack = onClose)
        DialogBackdrop { Column(Modifier.fillMaxSize().systemBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                KText(title, c.text, 15, Modifier.weight(1f), weight = FontWeight.SemiBold)
                TextButton(onClose) { KText("关闭", c.accent, 14) }
            }
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp)) {
                HtmlCard(html, maxHeight = HTML_MAX_DP.dp)
            }
        } }
    }
}
