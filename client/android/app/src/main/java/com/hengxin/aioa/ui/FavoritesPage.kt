package com.hengxin.aioa.ui

import com.hengxin.aioa.ui.chat.Names
import android.text.format.DateUtils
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors
import com.hengxin.aioa.ui.chat.HtmlCard
import com.hengxin.aioa.ui.chat.FileCard
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.chat.BundleCard
import com.hengxin.aioa.ui.chat.BundleView
import com.hengxin.aioa.ui.chat.Favorite
import com.hengxin.aioa.ui.chat.copyText
import com.hengxin.aioa.data.groupKey

private const val CODE_BG_ALPHA = 0.08f

/** 收藏: 统一顶栏 + 一列卡片, 按收藏时间倒序, 显示原消息的当前版本; 原消息没了只剩一句摘要。 */
@Composable
fun FavoritesPage(model: ChatModel, onBack: () -> Unit) {
    val dir = model.groups.directory
    val c = Aioa.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    var forwarding by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    // 点开的合并转发 (#139: 收藏里的聊天记录卡片也能点开)
    var bundle by remember { mutableStateOf<Favorite?>(null) }
    val md = MdColors(c.text, c.textSecondary, c.accent, c.text.copy(alpha = CODE_BG_ALPHA))
    // 收藏按引用: 每次打开拉一次, 原消息改了 / 撤回了能看到 (带 ETag, 没变化不传正文)
    androidx.compose.runtime.LaunchedEffect(Unit) { dir.refreshFavorites() }
    Column(Modifier.fillMaxSize()) {
        PageBar("收藏", onBack, sub = "${dir.favorites.size} 条")
        if (dir.favorites.isEmpty()) {
            Box(Modifier.padding(horizontal = PAGE_MARGIN, vertical = 4.dp)) {
                Card { StateBody(CardState.Empty, "还没有收藏。在任意群里长按消息, 选 \"收藏\"。", emptyIcon = "star") {} }
            }
        }
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 4.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap),
        ) {
            items(dir.favorites, key = { it.seq }) { f ->
                Card(Modifier.animateItem()) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        com.hengxin.aioa.ui.chat.SenderAvatar(f.msg, com.hengxin.aioa.ui.chat.MESSAGE_AVATAR)
                        Text(Names.of(f.msg), c.text, 13, Modifier.weight(1f), FontWeight.Medium)
                        Text(DateUtils.formatDateTime(context, f.msg.ts, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_MONTH), c.textSecondary, 12)
                    }
                    // 按引用显示: HTML 卡片, 附件, 转发与引用都和聊天里一致
                    f.msg.fwd?.let { Text("转发自 ${it.src}", c.textSecondary, 12) }
                    val html = f.msg.html
                    val b = f.msg.bundle
                    when {
                        f.gone -> Paragraph("原消息已撤回或删除 · ${plainPreview(f.msg.text)}", c.textSecondary, 13)
                        b != null -> Box(Modifier.pointerTap { bundle = f }) { BundleCard(b) }
                        html != null -> HtmlCard(html)
                        else -> {
                            f.msg.file?.let { FileCard(it, c.text) }
                            if (f.msg.file == null || !f.msg.text.startsWith(FILE_TEXT_PREFIX)) MarkdownText(f.msg.text, md)
                        }
                    }
                    // 动作是一排幽灵胶囊, 危险的 "取消收藏" 单独靠右
                    Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (!f.gone) HxButton("定位", { model.groups.openAt(f.msg.groupKey(), f.seq); onBack() }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "corner-up-left")
                        HxButton("复制", { clipboard.setText(AnnotatedString(copyText(f.msg))) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "copy")
                        HxButton("转发", { forwarding = f.msg }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "forward")
                        Spacer(Modifier.weight(1f))
                        HxButton("取消收藏", { dir.toggleFavorite(f.msg) }, variant = HxButtonVariant.Destructive, size = HxButtonSize.Sm)
                    }
                }
            }
        }
    }
    forwarding?.let { m -> ForwardDialog(model, m) { forwarding = null } }
    bundle?.let { f -> f.msg.bundle?.let { b -> BundleView(b, f.seq) { bundle = null } } }
}
