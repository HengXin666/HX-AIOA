package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.proto.TurnFold
import com.hengxin.aioa.proto.TurnFoldBrief

/**
 * 同一 Agent 更早的已结束回合收成一行 (#827, 切点 ui.chat.turn.fold, 同 Web TurnFoldRow): 居中一个幽灵小按钮,
 * 收起时写个数与最近的标题 ("更早 3 个回合 · 丙, 乙 …"), 点开在原位置展开, 展开后写 "收起更早的回合"。
 */
@Composable
fun TurnFoldRow(briefs: List<TurnFoldBrief>, who: String?, open: Boolean, onToggle: () -> Unit) = Point(TurnFold.POINT) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), contentAlignment = Alignment.Center) {
        HxButton(
            if (open) TurnFold.CLOSE_ALL else TurnFold.line(briefs, who), onToggle,
            variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs, icon = if (open) "chevron-down" else "chevron-right",
        )
    }
}
