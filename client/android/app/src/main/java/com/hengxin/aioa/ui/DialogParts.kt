package com.hengxin.aioa.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TextButton

// 对话框里的字 (#230): 换掉 material3 Text, 字号与 kit ConfirmDialog 的卡一致 (标题 17 半粗, 正文 15 次要色, 按钮 15)
private const val TITLE_SP = 17
private const val BODY_SP = 15
private const val ACTION_SP = 15

/** 对话框标题 (kit AlertDialog 的 title 槽)。 */
@Composable
fun DialogTitle(text: String) = Text(text, Aioa.colors.text, TITLE_SP, weight = FontWeight.SemiBold, maxLines = 2)

/** 对话框正文, 可换行; 默认次要色。 */
@Composable
fun DialogBody(text: String, color: Color = Aioa.colors.textSecondary) = Paragraph(text, color, BODY_SP)

/** 对话框底部的文字按钮; danger 为红字 (删除, 移出这类)。 */
@Composable
fun DialogAction(label: String, danger: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val c = Aioa.colors
    TextButton(onClick, enabled = enabled) { Text(label, if (danger) c.danger else c.text, ACTION_SP, weight = FontWeight.Medium) }
}
