package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.CONV_AVATAR
import com.hengxin.aioa.kit.PinPos
import com.hengxin.aioa.kit.ConvLine
import com.hengxin.aioa.kit.ConvRow
import com.hengxin.aioa.kit.previewOf
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.Names
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.listTime

// 等人处理时第二行开头的中性字 (S01: 不着色)
private const val WAIT_PREFIX = "等你 · "
private const val AT_PREFIX = "@我 · "

/**
 * 首页会话行 (#256): kit ConvRow (琉璃会话行, 尺寸同 MetaRow), 圆形头像 + 名称 / 预览 (群里 "发送人: 内容", Agent 活动顶替预览) + 右列上时间下未读胶囊。
 * @我 与等人处理只在预览开头写中性字, 不着色。
 */
@Composable
fun BusConvRow(r: GroupRowData, live: String?, waiting: Boolean, onOpen: () -> Unit, onLong: () -> Unit, modifier: Modifier = Modifier, pin: PinPos? = null) {
    val meta = r.meta
    val last = r.last
    val sender = if (last == null || r.key == last.src || r.key == MessageDb.MEMO_GROUP || meta?.isDm == true) null else Names.of(last)
    val preview = live ?: last?.let { previewOf(sender, plainPreview(it.text)) } ?: "还没有消息"
    val lead = (if (waiting) WAIT_PREFIX else "") + (if (r.atMe) AT_PREFIX else "")
    ConvRow(
        ConvLine(meta?.title ?: r.key, lead + preview, last?.let { listTime(it.ts) }.orEmpty(), r.unread, r.alerts == 0),
        { GroupAvatar(r.key, meta, CONV_AVATAR) },
        modifier, onOpen, onLong, pin,
    )
}
