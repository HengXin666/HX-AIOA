package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors

// 云 Agent 消息的正文 (对照 Web Messages.tsx): 画在群聊气泡 (MessageBubble 的 body) 里, 颜色跟气泡前景走。
// 自己的按 Markdown 显示 (和群聊一样, 引文前缀显示成引用块); 回复按块渲染 (正文, 工具过程, 状态, 错误); 附件在最后
private const val TOOL_SUMMARY_LINES = 4
private const val TOOL_BG_ALPHA = 0.08f
private const val MUTED_ALPHA = 0.7f
private val TOOL_LABEL = mapOf("running" to "执行中", "done" to "完成", "error" to "出错")

@Composable
internal fun CaBody(m: CaMessage, fg: Color, md: MdColors) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (m.mine) { if (m.text.isNotBlank()) MarkdownText(m.text, md) }
        else (m.blocks.ifEmpty { listOf(CaBlock.Md(m.text)) }).filter { it !is CaBlock.Md || it.text.isNotBlank() }.forEach { Block(it, fg, md) }
        if (m.media.isNotEmpty()) MediaList(m.media)
    }
}

@Composable
private fun Block(b: CaBlock, fg: Color, md: MdColors) {
    val c = Aioa.colors
    val muted = fg.copy(alpha = MUTED_ALPHA)
    when (b) {
        is CaBlock.Md -> MarkdownText(b.text, md)
        is CaBlock.Tool -> Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(fg.copy(alpha = TOOL_BG_ALPHA)).padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon("terminal", muted, 14.dp)
                Text(b.name, fg, 12, Modifier.weight(1f), weight = FontWeight.Medium)
                SoftTag(TOOL_LABEL[b.status] ?: b.status, if (b.status == "error") c.danger else if (b.status == "running") c.accent else c.success)
            }
            b.summary?.let { Text(it, muted, 12, maxLines = TOOL_SUMMARY_LINES) }
        }
        is CaBlock.Status -> if (b.state == "working") Text(b.text ?: "正在工作中…", c.accent, 13, weight = FontWeight.Medium)
        else SoftTag(b.text?.let { "${b.state} · $it" } ?: b.state, muted)
        is CaBlock.Err -> Text(b.text, c.danger, 13, maxLines = Int.MAX_VALUE)
    }
}
