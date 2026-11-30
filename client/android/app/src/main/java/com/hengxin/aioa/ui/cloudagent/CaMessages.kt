package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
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

// 对话气泡与消息块 (对照 Web Messages.tsx): 自己的是淡蓝底 + 细描边 (深色下不刺眼), 对方的是浅一档的底 + 描边 (不和背景糊在一起), 回复按块渲染 (正文, 工具过程, 状态, 错误)
private const val BUBBLE_MAX = 560
private val MINE_BG = Color(0xFF38BDF8).copy(alpha = 0.15f)
private val MINE_LINE = Color(0xFF38BDF8).copy(alpha = 0.28f)
private const val TOOL_SUMMARY_LINES = 4
private val TOOL_LABEL = mapOf("running" to "执行中", "done" to "完成", "error" to "出错")

@Composable
internal fun Bubble(m: CaMessage) {
    val c = Aioa.colors
    val shape = if (m.mine) RoundedCornerShape(16.dp, 16.dp, 6.dp, 16.dp) else RoundedCornerShape(16.dp, 16.dp, 16.dp, 6.dp)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (m.mine) Alignment.End else Alignment.Start) {
        Column(
            Modifier.widthIn(max = BUBBLE_MAX.dp).clip(shape).background(if (m.mine) MINE_BG else c.surfaceAlt).border(1.dp, if (m.mine) MINE_LINE else c.border, shape).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (m.mine) Text(m.text, c.text, 14, maxLines = Int.MAX_VALUE)
            else (m.blocks.ifEmpty { listOf(CaBlock.Md(m.text)) }).forEach { Block(it) }
        }
        Text(when0(m.at), c.textSecondary, 11, Modifier.padding(horizontal = 4.dp))
    }
}

@Composable
private fun Block(b: CaBlock) {
    val c = Aioa.colors
    when (b) {
        is CaBlock.Md -> MarkdownText(b.text, MdColors(c.text, c.textSecondary, c.accent, c.surfaceAlt))
        is CaBlock.Tool -> Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(c.surfaceAlt).padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon("terminal", c.textSecondary, 14.dp)
                Text(b.name, c.text, 12, Modifier.weight(1f), weight = FontWeight.Medium)
                SoftTag(TOOL_LABEL[b.status] ?: b.status, if (b.status == "error") c.danger else if (b.status == "running") c.accent else c.success)
            }
            b.summary?.let { Text(it, c.textSecondary, 12, maxLines = TOOL_SUMMARY_LINES) }
        }
        is CaBlock.Status -> if (b.state == "working") Text(b.text ?: "正在工作中…", c.accent, 13, weight = FontWeight.Medium)
        else SoftTag(b.text?.let { "${b.state} · $it" } ?: b.state, c.textSecondary)
        is CaBlock.Err -> Text(b.text, c.danger, 13, maxLines = Int.MAX_VALUE)
    }
}
