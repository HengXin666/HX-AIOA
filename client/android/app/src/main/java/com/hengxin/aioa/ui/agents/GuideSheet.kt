package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.kit.Sheet
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text

private const val FIRST_TITLE = "身份与命令"
private const val PLUGIN_MARK = "插件任务"
private val SHEET_PAD = 16.dp
private const val BODY_SP = 13

private data class Section(val title: String, val body: String)

// 按 ## / ### 标题切块; 第一行的 "# 专属指令" 只取版本号做副标题
private fun split(text: String): Pair<String?, List<Section>> {
    val lines = text.lines()
    val head = lines.firstOrNull()?.takeIf { it.startsWith("# ") }?.removePrefix("# ")
    val out = mutableListOf<Section>()
    var title = FIRST_TITLE
    val buf = StringBuilder()
    fun flush() {
        if (buf.isNotBlank()) out.add(Section(title, buf.toString().trim()))
        buf.clear()
    }
    for (l in if (head != null) lines.drop(1) else lines) {
        if (l.startsWith("## ") || l.startsWith("### ")) {
            flush()
            title = l.trimStart('#').trim()
        } else buf.appendLine(l)
    }
    flush()
    return head to out
}

/** 查看指令: 分段折叠, 默认只展开插件任务 (没有插件就展开第一段)。 */
@Composable
fun GuideSheet(name: String, text: String, close: () -> Unit) {
    val clipboard = LocalClipboardManager.current
    val (head, sections) = remember(text) { split(text) }
    val first = sections.indexOfFirst { PLUGIN_MARK in it.title }.takeIf { it >= 0 } ?: 0
    var open by remember(text) { mutableStateOf(setOf(first)) }
    val c = Aioa.colors
    Sheet(close) {
        Column(Modifier.padding(horizontal = SHEET_PAD).padding(bottom = 24.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("$name 的指令", c.text, 17, weight = FontWeight.SemiBold)
                    Text(head ?: "服务端生成, 不含密钥", c.textSecondary, 12)
                }
                HxButton("复制全文", { clipboard.setText(AnnotatedString(text)) }, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy")
            }
            TaskHint(text)
            // 每段一张分组卡片: 标题行点开 / 收起, 正文可选中复制
            sections.forEachIndexed { i, s ->
                val shown = i in open
                KitRowGroup {
                    KitRow(s.title, end = { Text(if (shown) "收起" else "展开", c.accent, 12) }, onClick = { open = if (shown) open - i else open + i })
                    AnimatedVisibility(shown) {
                        SelectionContainer { Paragraph(s.body, c.text, BODY_SP, modifier = Modifier.padding(start = SHEET_PAD, end = SHEET_PAD, bottom = SHEET_PAD)) }
                    }
                }
            }
        }
    }
}
