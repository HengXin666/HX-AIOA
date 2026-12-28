// HX-UI: 无对应件。气泡里的通用内容块 (插件经 ChatRoomHandler.content 自定义正文时用): 工具调用卡片, 提示条。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

private const val TOOL_BG_ALPHA = .08f
private const val MUTED_ALPHA = .7f
private const val DETAIL_LINES = 4

/** 工具调用卡的摘要默认收起 (#30230, 同 Web @hx/ui ToolCall 的 defaultOpen = false): 只露 名字 + 状态 一行, 点了展开。 */
const val CHAT_TOOL_OPEN = false

/** 工具调用的进度; 卡片右侧的小标签读它。 */
enum class ChatToolState(val label: String) { Running("执行中"), Done("完成"), Failed("出错") }

/**
 * 一次工具调用 (执行命令, 读文件...): 终端图标 + 名字 + 状态标签; 有摘要时右侧一个 ⌄, 默认收起 (open 默认 CHAT_TOOL_OPEN), 点这一行展开最多 4 行摘要。
 * 底色取气泡前景色的 8%, 我方蓝气泡与对方灰气泡里都不突兀。
 */
@Composable
fun ChatToolCard(name: String, state: ChatToolState, fg: Color, detail: String? = null, icon: String = "terminal", open: Boolean = CHAT_TOOL_OPEN) {
    val c = Aioa.colors
    val muted = fg.copy(alpha = MUTED_ALPHA)
    var shown by remember(name, detail) { mutableStateOf(open) }
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(fg.copy(alpha = TOOL_BG_ALPHA)).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(
            if (detail == null) Modifier else Modifier.pointerTap { shown = !shown },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(icon, muted, 14.dp)
            Text(name, fg, 12, Modifier.weight(1f), weight = FontWeight.Medium)
            when (state) {
                ChatToolState.Running -> Spinner(11.dp, c.accent)
                else -> SoftTag(state.label, if (state == ChatToolState.Failed) c.danger else c.success)
            }
            if (detail != null) Icon(if (shown) "chevron-up" else "chevron-down", muted, 14.dp)
        }
        if (shown) detail?.let { Text(it, muted, 12, maxLines = DETAIL_LINES) }
    }
}

/** 气泡里的一行提示 (回复没完成, 被中断...): 语义色字, 不另起卡片。 */
@Composable
fun ChatNote(text: String, tone: Color, icon: String = "alert-triangle") {
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(icon, tone, 14.dp, Modifier.padding(top = 2.dp))
        Text(text, tone, 13, maxLines = Int.MAX_VALUE)
    }
}
