package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CountChip
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.MetaRow
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.ListEntry
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.Names
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.listTime

// 等人处理时第二行开头的中性字 (S01: 不着色)
private const val WAIT_PREFIX = "等你 · "
private const val AT_PREFIX = "@我 · "

/**
 * 首页会话行: 复用 kit MetaRow; 头像 + 标题 / 第二行 (Agent 活动顶替预览) + 右侧时间 + 未读 (中性, 不用强调色); 行间无线, 按下铺主色圆角块。
 * @我 与等人处理只在第二行开头写中性字, 不着色 (需要我的强调色只在托盘)。
 */
@Composable
fun BusConvRow(r: GroupRowData, pinned: Boolean, live: String?, waiting: Boolean, onOpen: () -> Unit, onLong: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val meta = r.meta
    val last = r.last
    val who = if (last == null || r.key == last.src || r.key == MessageDb.MEMO_GROUP || meta?.isDm == true) "" else "${Names.of(last)}: "
    val preview = live ?: last?.let { who + plainPreview(it.text) } ?: "还没有消息"
    val lead = (if (waiting) WAIT_PREFIX else "") + (if (r.atMe) AT_PREFIX else "")
    MetaRow(
        meta?.title ?: r.key,
        lead + preview,
        modifier,
        status = last?.let { listTime(it.ts) }.orEmpty(),
        dim = r.muted,
        lead = { GroupAvatar(r.key, meta, META_LEAD) },
        end = {
            when {
                r.unread > 0 -> CountChip(r.unread)
                pinned -> Icon("pin", c.textSecondary, 14.dp)
            }
        },
        onClick = onOpen,
        onLong = onLong,
        pressTint = true,
    )
}

/** 域: 一行收一组群, 未读是域内合计 (免打扰的不算); 点了切到这个域的工作区。 */
@Composable
fun BusDomainRow(d: ListEntry.Domain, onOpen: () -> Unit, onLong: () -> Unit, modifier: Modifier = Modifier) {
    val top = d.latest
    val preview = when {
        top == null -> "还没有群, 长按群可移进来"
        top.last == null -> top.meta?.title ?: top.key
        else -> "${top.meta?.title ?: top.key}: ${plainPreview(top.last.text)}"
    }
    MetaRow(
        "${d.name} · ${d.rows.size}",
        preview,
        modifier,
        status = top?.last?.let { listTime(it.ts) }.orEmpty(),
        lead = { GlassGlyph("layers") },
        end = { if (d.unread > 0) CountChip(d.unread) },
        onClick = onOpen,
        onLong = onLong,
        pressTint = true,
    )
}

/** 置顶折叠条: "还有 n 个置顶已折叠" / "收起置顶"; 同一种 MetaRow, 不另画底色块。 */
@Composable
fun BusFoldRow(f: ListEntry.Fold, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    MetaRow(
        if (f.open) "收起置顶" else "还有 ${f.hidden} 个置顶已折叠",
        modifier = modifier,
        lead = { GlassGlyph("pin", c.textSecondary) },
        end = { Icon(if (f.open) "chevron-up" else "chevron-down", c.textSecondary, 16.dp) },
        onClick = onToggle,
    )
}
