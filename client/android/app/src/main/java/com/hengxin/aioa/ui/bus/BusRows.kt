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
import com.hengxin.aioa.ui.ListEntry
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.Names
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.cloudagent.AvatarImage
import com.hengxin.aioa.ui.cloudagent.avatarIndex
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

/** 域: 一行收一组群, 头像用最近那个群的, 未读是域内合计 (免打扰的不算), 没有要提醒的时角标是灰的; 点了切到这个域的工作区。 */
@Composable
fun BusDomainRow(d: ListEntry.Domain, onOpen: () -> Unit, onLong: () -> Unit, modifier: Modifier = Modifier) {
    val top = d.latest
    val preview = when {
        top == null -> "还没有群, 长按群可移进来"
        top.last == null -> top.meta?.title ?: top.key
        else -> previewOf(top.meta?.title ?: top.key, plainPreview(top.last.text))
    }
    ConvRow(
        ConvLine("${d.name} · ${d.rows.size}", preview, top?.last?.let { listTime(it.ts) }.orEmpty(), d.unread, d.alerts == 0),
        { if (top != null) GroupAvatar(top.key, top.meta, CONV_AVATAR) else AvatarImage(avatarIndex(d.name), CONV_AVATAR) },
        modifier, onOpen, onLong,
    )
}
