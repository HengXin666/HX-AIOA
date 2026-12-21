package com.hengxin.aioa.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.MsgConv

private const val MUTED = 0.65f
private const val NAME_SP = 12

// 内联对话的一段: 回复者头像, 名字 (· 时间), 内容; mine 是我说的
class ConvSeg(val key: String, val name: String, val time: String?, val mine: Boolean, val avatar: @Composable () -> Unit, val body: @Composable () -> Unit)

/**
 * 切点 ui.message.card.fold (#861, core 是 MsgConv.fold, 同 Web chat/ConvView.tsx): 一段对话按顺序画, 每段带回复者头像与名字;
 * 默认只露最新一段, 上方 "展开前面 N 条", 展开后 "收起"; 开合只在本机状态, 不落库
 */
@Composable
fun ConvView(segs: List<ConvSeg>, fg: Color, modifier: Modifier = Modifier) = Point(MsgConv.FOLD_POINT) {
    var open by remember { mutableStateOf(false) }
    val f = MsgConv.fold(segs.size, open)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        f.toggle?.let { HxButton(it, { open = !open }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs, icon = if (open) "chevron-up" else "chevron-down") }
        segs.forEachIndexed { i, s ->
            AnimatedVisibility(i >= f.from) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    s.avatar()
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(listOfNotNull(s.name, s.time).joinToString(" · "), fg.copy(alpha = MUTED), NAME_SP)
                        s.body()
                    }
                }
            }
        }
    }
}

/**
 * 切点 ui.chat.message.fold-into-card (#861, 同 Web BridgeReplies): 根下回复块的块头, 画在线程块里 (随那条缩进, 竖线左边), 靠左的幽灵小按钮;
 * 文案是 ThreadMulti.block 的块头 (切点 ui.chat.thread.multi, #877 盲审): "2 个 Agent 回复 · 展开前面 1 条" / "收起", 只 @ 一个时同 MsgConv.fold; 不能开合时 (toggle 假) 只写一行小字。
 */
@Composable
fun ThreadFoldRow(label: String, open: Boolean, toggle: Boolean = true, onToggle: () -> Unit) = Point(MsgConv.INTO_CARD_POINT) {
    Box(Modifier.fillMaxWidth().padding(vertical = 2.dp), contentAlignment = Alignment.CenterStart) {
        if (toggle) HxButton(label, onToggle, variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs, icon = if (open) "chevron-down" else "chevron-right")
        else Text(label, com.hengxin.aioa.kit.Aioa.colors.textSecondary, NAME_SP, Modifier.padding(horizontal = 8.dp))
    }
}

/** 我 @ 桥接 Agent 的那条下面一行 (#904, 同 Web RootReplies): "已回复 N 条", 点了跳到它的框 (框在它首条回复的位置)。 */
@Composable
fun RootReplyRow(labels: List<Pair<String, Long>>, onJump: (Long) -> Unit) = Point(MsgConv.INTO_CARD_POINT) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        labels.forEach { (label, anchor) -> HxButton(label, { onJump(anchor) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs) }
    }
}
