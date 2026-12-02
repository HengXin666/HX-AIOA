package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

private const val STALE_ALPHA = 0.55f
private const val HINT_SP = 13
// Paragraph 的行高 (字号 + 6), 图标框同高才与首行居中
private val LINE_H = (HINT_SP + 6).dp

/**
 * 任意组件的统一状态外壳 (README 第 5 节): 加载是骨架, 空是图标加一句话, 错误是红色图标加原因与 "重试" 胶囊,
 * 过期是内容变淡并标出最后更新时间, 正常直接显示内容。四种状态左缘对齐, 全 App 一个样。
 */
@Composable
fun StateBody(
    state: CardState,
    emptyText: String = "暂无数据",
    onRetry: (() -> Unit)? = null,
    emptyIcon: String = "inbox",
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Aioa.colors
    when (state) {
        CardState.Loading -> Skeleton()
        CardState.Empty -> StateLine(emptyIcon, emptyText, c.textSecondary, c.textSecondary)
        is CardState.Error -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            StateLine("alert-triangle", state.reason, c.danger, c.text)
            onRetry?.let { HxButton("重试", it, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "rotate-cw") }
        }
        is CardState.Stale -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.alpha(STALE_ALPHA), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
            Text("已过期 · 最后更新 ${state.lastUpdate}", c.warning, 12)
        }
        CardState.Ready -> Column(verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

/** 状态行: 16 的图标 + 一句话 (可换行), 图标与首行文字居中对齐。 */
@Composable
private fun StateLine(icon: String, text: String, tint: Color, ink: Color) {
    Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.height(LINE_H), contentAlignment = Alignment.Center) { Icon(icon, tint, 16.dp) }
        Spacer(Modifier.width(8.dp))
        Paragraph(text, ink, HINT_SP)
    }
}

/** 多行文字: 摘要, 公告条目等需要换行的地方用它, 单行标题仍用 [Text]。 */
@Composable
fun Paragraph(text: String, color: Color, sizeSp: Int, maxLines: Int = Int.MAX_VALUE, modifier: Modifier = Modifier) {
    BasicText(
        text,
        modifier,
        style = TextStyle(color = color, fontSize = sizeSp.sp, fontFamily = LocalFonts.current.of(sizeSp), letterSpacing = AppleType.tracking(sizeSp).em, lineHeight = (sizeSp + 6).sp),
        overflow = TextOverflow.Ellipsis,
        maxLines = maxLines,
    )
}
