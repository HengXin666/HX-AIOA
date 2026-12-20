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
 * 切点 ui.chat.message.fold-into-card (#861, 同 Web BridgeReplies): 根下一串回复上方的开合行, 居中幽灵小按钮 (同 TurnFoldRow 的样子);
 * 文案是 MsgConv.fold 的 "展开前面 N 条" / "收起", 一条 @ 了几个 Agent 时带名字 (MsgConv.threadFoldLine)。
 */
@Composable
fun ThreadFoldRow(label: String, open: Boolean, onToggle: () -> Unit) = Point(MsgConv.INTO_CARD_POINT) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), contentAlignment = Alignment.Center) {
        HxButton(label, onToggle, variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs, icon = if (open) "chevron-down" else "chevron-right")
    }
}
