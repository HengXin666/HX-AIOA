package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.overlaySkin
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction

private enum class Batch { EACH, BUNDLE, DELETE }

/**
 * 多选底栏 (#136): 逐条转发 / 合并转发 / 收藏 / 删除; 换掉 ChatRoom 的输入栏 (bottom)。
 * seqs 是勾上的消息, stop 退出多选。
 */
@Composable
internal fun SelectBar(model: ChatModel, group: String, seqs: Set<Long>, stop: () -> Unit) {
    val c = Aioa.colors
    val g = model.groups
    val dir = g.directory
    var batch by remember { mutableStateOf<Batch?>(null) }
    val chosen = g.messages.filter { it.seq in seqs && it.deleted == null }.sortedBy { it.seq }
    val ready = chosen.isNotEmpty()
    Row(
        Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 4.dp, bottom = 10.dp)
            .overlaySkin(RoundedCornerShape(AioaShape.overlay), AioaShape.overlay).padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        val tone = if (ready) c.text else c.textSecondary
        BarAct("forward", "逐条转发", tone) { if (ready) batch = Batch.EACH }
        BarAct("layers", "合并转发", tone) { if (ready) batch = Batch.BUNDLE }
        BarAct("star", "收藏", tone) {
            if (ready) {
                chosen.filter { !dir.isFavorite(it.seq) }.forEach(dir::toggleFavorite)
                stop()
            }
        }
        BarAct("trash-2", "删除", if (ready) c.danger else c.textSecondary) { if (ready) batch = Batch.DELETE }
    }
    when (batch) {
        Batch.EACH -> ForwardSheet(model, "逐条转发到", { batch = null }) { key ->
            // 没连上时 socket 发不出去, 要告诉用户 (#139)
            if (!chosen.all { g.forward(it, key) }) g.notify(FORWARD_FAIL)
            stop()
        }
        Batch.BUNDLE -> ForwardSheet(model, "合并转发到", { batch = null }) { key ->
            val ok = g.sendBundle(key, dir.title(group), chosen.map { it.seq }.take(Constants.BUNDLE_MAX))
            when {
                !ok -> FORWARD_FAIL
                chosen.size > Constants.BUNDLE_MAX -> "合并转发最多 ${Constants.BUNDLE_MAX} 条, 只转了前 ${Constants.BUNDLE_MAX} 条"
                else -> null
            }?.let(g::notify)
            stop()
        }
        Batch.DELETE -> {
            val admin = dir.metas[group]?.canManage == true
            ConfirmDialog(
                true, "删除 ${chosen.size} 条消息?",
                onConfirm = {
                    chosen.forEach { g.remove(it, if (admin) MessageDb.DELETE_MODE else MessageDb.LOCAL_MODE) }
                    batch = null
                    stop()
                },
                onDismiss = { batch = null },
                description = if (admin) "群里所有人都看不到了, 不能恢复。" else "只从本机删除, 群里其他人仍能看到。",
                confirmLabel = "删除", tone = ConfirmTone.Destructive,
            )
        }
        null -> Unit
    }
}

/** 底栏一项: 图标在上小字在下。 */
@Composable
private fun BarAct(icon: String, label: String, tone: Color, onClick: () -> Unit) {
    Column(
        Modifier.width(BAR_ITEM).pressable(onClick).padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(icon, tone, 20.dp)
        Text(label, tone, 11)
    }
}

private val BAR_ITEM = 64.dp

/** 选一个会话 (转发, 合并转发); 抽屉一行一个。 */
@Composable
internal fun ForwardSheet(model: ChatModel, title: String, close: () -> Unit, onPick: (String) -> Unit) {
    val g = model.groups
    val rows = remember { g.rows().filter { com.hengxin.aioa.ui.chat.canPostTo(it.key, it.meta) } }
    ActionSheet(title, rows.map { r ->
        SheetAction(if (r.meta?.isDm == true) "user" else "message-circle", r.meta?.title ?: r.key, lead = { com.hengxin.aioa.ui.chat.GroupAvatar(r.key, r.meta, FORWARD_FACE) }) { onPick(r.key); close() }
    }, close)
}

/** 转发一条 (气泡长按, 收藏页)。 */
@Composable
internal fun ForwardDialog(model: ChatModel, msg: ServerFrame.Msg, close: () -> Unit) =
    ForwardSheet(model, "转发到", close) { key -> if (!model.groups.forward(msg, key)) model.groups.notify(FORWARD_FAIL) }

private const val FORWARD_FAIL = "没连上服务器, 转发没发出去, 联网后再试"
// 和抽屉行首图标一样大
private val FORWARD_FACE = 36.dp
