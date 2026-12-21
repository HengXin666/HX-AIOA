package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.proto.KbChip
import com.hengxin.aioa.proto.KbChips
import com.hengxin.aioa.proto.KbRefs

// 知识库引用 (#953 第三切片, 同 Web chat/KbRefs.tsx): 只依赖 kit 与 proto, App 与截图测试画同一份
private val KB_ICON = 12.dp
private const val KB_SP = 11
private val KB_MAX = 240.dp
private val KB_CORNER = 6.dp

/** 气泡下一行: ok 的议题一颗 "引用 · 标题", 点了打开议题; 不可见的只一行弱提示, 不可点。没有可画的什么都不画 (旧数据)。 */
@Composable
fun KbRefLine(chips: KbChips, onOpen: (KbChip) -> Unit, modifier: Modifier = Modifier) {
    if (chips.empty) return
    val c = Aioa.colors
    Column(modifier.padding(top = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        chips.shown.forEach { k ->
            Row(
                Modifier.clip(RoundedCornerShape(KB_CORNER)).background(c.surfaceHigh).pointerTap { onOpen(k) }.padding(horizontal = 6.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon("file-text", c.textSecondary, KB_ICON)
                Text("${KbRefs.LABEL} · ${k.title}", c.textSecondary, KB_SP, Modifier.widthIn(max = KB_MAX), maxLines = 1)
            }
        }
        if (chips.hidden > 0) Text(KbRefs.hiddenText(chips.hidden), c.textSecondary.copy(alpha = 0.7f), KB_SP, Modifier.padding(horizontal = 4.dp))
    }
}
