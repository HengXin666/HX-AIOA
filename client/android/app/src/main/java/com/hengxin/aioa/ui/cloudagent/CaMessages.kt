package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.ChatNote
import com.hengxin.aioa.kit.ChatToolCard
import com.hengxin.aioa.kit.ChatToolState
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.SoftTag
import com.hengxin.hxui.Text

// 云 Agent 消息的正文 (对照 Web Messages.tsx): 经 ChatRoomHandler.content 画在组件库气泡里, 颜色跟气泡前景走。
// 自己的按 Markdown 显示; 回复按块渲染 (正文, 工具卡片, 状态, 错误); 附件在最后
private const val MUTED_ALPHA = 0.7f
private const val CODE_BG_ALPHA = 0.1f

internal fun toolState(status: String) = when (status) {
    "running" -> ChatToolState.Running
    "error" -> ChatToolState.Failed
    else -> ChatToolState.Done
}

/** text: 自己发的拆掉引文后的正文 (引文已挂成回复); 回复不用它。 */
@Composable
internal fun CaBody(m: CaMessage, fg: Color, text: String = m.text) {
    val c = Aioa.colors
    val md = MdColors(fg, fg.copy(alpha = MUTED_ALPHA), if (m.mine) fg else c.accent, fg.copy(alpha = CODE_BG_ALPHA))
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (m.mine) { if (text.isNotBlank()) MarkdownText(text, md, extLinks = false) }
        else replyBlocks(m).forEach { Block(it, fg, md) }
        if (m.media.isNotEmpty()) MediaList(m.media)
    }
}

/** 只有附件时服务端拿 "[图片] 名" 当正文 (通知与群里用), 气泡里已有图就不再重复画它 (同 Web 的 bare)。 */
internal fun mediaSummary(media: List<CaMedia>): String =
    media.joinToString(" ") { "[${if (it.image) "图片" else "文件"}] ${it.name ?: ""}".trim() }

/** 回复要画的块: 没给块时退回整段正文, 空正文与只是附件摘要的正文不画。 */
internal fun replyBlocks(m: CaMessage): List<CaBlock> {
    if (m.blocks.isEmpty() && m.media.isNotEmpty() && m.text.trim() == mediaSummary(m.media)) return emptyList()
    return m.blocks.ifEmpty { listOf(CaBlock.Md(m.text)) }.filter { it !is CaBlock.Md || it.text.isNotBlank() }
}


// 旧服务端还会把正常完成的状态当成一块下发: 不画
private val DONE_STATE = Regex("^(completed?|done|succeeded|success|finished|ok)$", RegexOption.IGNORE_CASE)
@Composable
private fun Block(b: CaBlock, fg: Color, md: MdColors) {
    val c = Aioa.colors
    when (b) {
        is CaBlock.Md -> MarkdownText(b.text, md, extLinks = false)
        is CaBlock.Tool -> ChatToolCard(b.name, toolState(b.status), fg, b.summary)
        is CaBlock.Status -> if (b.state == "working") Text(b.text ?: "正在工作中…", c.accent, 13, weight = FontWeight.Medium)
        else if (!DONE_STATE.matches(b.state)) SoftTag(b.text ?: b.state, fg.copy(alpha = MUTED_ALPHA))
        is CaBlock.Err -> ChatNote(b.text, c.danger)
    }
}
