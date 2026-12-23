package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private const val MAX_LINES_SHOWN = 12
private const val ITEM_BG_ALPHA = 0.08f

/** 更新公告的内容: 版本号 + 条目列表 + 关闭按钮; 安卓里放进底部抽屉, 画廊里直接画。 */
@Composable
fun ReleaseNotesView(versionName: String, lines: List<String>, onClose: (() -> Unit)? = null) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("这次更新了什么", c.text, 22, weight = FontWeight.SemiBold)
        Text(versionName, c.textSecondary, 13)
        lines.take(MAX_LINES_SHOWN).forEach { line ->
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.accent.copy(alpha = ITEM_BG_ALPHA)).padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Box(Modifier.padding(top = 6.dp).size(8.dp).clip(CircleShape).background(c.accent))
                Spacer(Modifier.width(12.dp))
                Paragraph(line, c.text, 15)
            }
        }
        if (lines.size > MAX_LINES_SHOWN) Text("另有 ${lines.size - MAX_LINES_SHOWN} 项, 在 我的 → 版本 查看", c.textSecondary, 12)
        onClose?.let { PillButton("知道了", ButtonStyle.Primary, onClick = it) }
    }
}
