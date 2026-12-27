package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

const val RELEASE_NOTES_TITLE = "这次更新了什么"
private const val MAX_LINES_SHOWN = 12
private const val ITEM_BG_ALPHA = 0.08f
private const val TITLE_SP = 22
private const val VERSION_SP = 17
private const val BODY_SP = 15

/** 公告的一条: 一句话, 种类标签 (新功能 / 修复 ..., 没有时不出标签)。 */
@Immutable
data class NoteItem(val text: String, val tag: KitTag? = null)

/**
 * 更新公告的内容: 大标题 (title 为 null 时不画, 多版连排只在第一版画), 版本号小标题, 条目按种类标签成组, 每条独立一块; 安卓里放进底部抽屉, 画廊里直接画。
 */
@Composable
fun ReleaseNotesView(versionName: String, lines: List<NoteItem>, onClose: (() -> Unit)? = null, title: String? = RELEASE_NOTES_TITLE) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(20.dp)) {
        title?.let {
            Text(it, c.text, TITLE_SP, weight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
        }
        Text(versionName, if (title == null) c.text else c.textSecondary, if (title == null) VERSION_SP else 14, weight = if (title == null) FontWeight.SemiBold else FontWeight.Normal)
        lines.take(MAX_LINES_SHOWN).groupBy { it.tag }.forEach { (tag, items) ->
            Spacer(Modifier.height(16.dp))
            tag?.let {
                KitTagChip(it, it.tone.color(c.textSecondary))
                Spacer(Modifier.height(10.dp))
            }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { items.forEach { NoteBlock(it.text, it.tag?.tone?.color(c.text) ?: c.text) } }
        }
        if (lines.size > MAX_LINES_SHOWN) {
            Spacer(Modifier.height(12.dp))
            Text("另有 ${lines.size - MAX_LINES_SHOWN} 项, 在 我 → 更新 → 更新动态 查看", c.textSecondary, 12)
        }
        onClose?.let {
            Spacer(Modifier.height(20.dp))
            PillButton("知道了", ButtonStyle.Primary, onClick = it)
        }
    }
}

/** 画廊与截图的样例: 两条新功能, 一条修复。 */
val RELEASE_NOTES_SAMPLE = listOf(
    NoteItem("群聊里长按消息可以贴表情, 气泡下显示表情和人数", KitTag("新增", KitTone.Success)),
    NoteItem("我 → 更新 → 更新动态 能看全部版本, 与网页同一份", KitTag("新增", KitTone.Success)),
    NoteItem("回合卡收起后头像不再错位", KitTag("修复", KitTone.Warning)),
)

@Composable
private fun NoteBlock(text: String, color: androidx.compose.ui.graphics.Color) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.accent.copy(alpha = ITEM_BG_ALPHA)).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(Modifier.padding(top = 7.dp).size(6.dp).clip(CircleShape).background(c.accent))
        Spacer(Modifier.width(10.dp))
        // 文字色跟大类走 (#2076): 更新绿, 修改橙
        Paragraph(text, color, BODY_SP)
    }
}
