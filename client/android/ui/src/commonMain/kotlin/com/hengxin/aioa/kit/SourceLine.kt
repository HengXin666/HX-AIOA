// HX-UI: Item 的单行小看板变体, 对齐 Web 铃铛数据道的来源行 (client/web/src/ui/bell/DataStrip.tsx): 状态点, 图标, 名字, 重点数字, 走势, 告警数。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val LINE_PAD_H = 12.dp
private val LINE_PAD_V = 8.dp
private val LINE_GAP = 8.dp
private val FIG_GAP = 10.dp
private val FIG_MIN = 32.dp
private val FIG_MAX = 64.dp
private val LINE_ICON = 18.dp
private val SPARK_W = 36.dp
private val SPARK_H = 18.dp
// 说明行与名字对齐: 状态点 8 + 间距 + 图标 + 间距
private val NOTE_INDENT = LINE_PAD_H + 8.dp + LINE_GAP + LINE_ICON + LINE_GAP

/** 一个重点数字: 值 (等宽) 在上, 标签在下; tone 只给值上色, delta 是值后的小字。 */
data class SourceFig(val value: String, val label: String, val tone: DataTone = DataTone.Neutral, val delta: String? = null, val deltaTone: DataTone = DataTone.Neutral)

/** 状态点颜色: Neutral 是没有数据 (次要色), 其余同数据卡语义色。 */
@Composable
private fun DataTone.dot(): Color = if (this == DataTone.Neutral) Aioa.colors.textSecondary else color()

@Composable
private fun Fig(f: SourceFig) {
    val c = Aioa.colors
    Column(Modifier.widthIn(min = FIG_MIN, max = FIG_MAX), horizontalAlignment = Alignment.End) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text(f.value, if (f.tone == DataTone.Neutral) c.text else f.tone.color(), AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
            f.delta?.let { Text(it, if (f.deltaTone == DataTone.Neutral) c.textSecondary else f.deltaTone.color(), AppleType.CAPTION2, Modifier.padding(start = 2.dp)) }
        }
        Text(f.label, c.textSecondary, AppleType.CAPTION2)
    }
}

/**
 * 数据来源一行: level 定状态点 (Critical / Warn / Ok, Neutral = 没有数据), sub 是多久前更新或 "未上报";
 * alerts > 0 时右侧出告警数 (critical 为红底); note 非空时下面多一行告警说明, derived 为真时前面标 "推断"。
 */
@Composable
fun SourceLine(
    title: String,
    sub: String,
    icon: String,
    level: DataTone,
    figs: List<SourceFig>,
    modifier: Modifier = Modifier,
    spark: List<Float> = emptyList(),
    alerts: Int = 0,
    critical: Boolean = false,
    note: String? = null,
    derived: Boolean = false,
    onClick: (() -> Unit)? = null,
) {
    val c = Aioa.colors
    val tap = onClick?.let { Modifier.liuliPress(it) } ?: Modifier
    Column(modifier.fillMaxWidth().then(tap).heightIn(min = AioaSize.row).padding(vertical = LINE_PAD_V), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(Modifier.padding(horizontal = LINE_PAD_H), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(LINE_GAP)) {
            Dot(level.dot())
            Icon(icon, c.textSecondary, LINE_ICON)
            Column(Modifier.weight(1f)) {
                Text(title, c.text, AppleType.SUBHEAD, weight = FontWeight.Medium)
                Text(sub, c.textSecondary, AppleType.CAPTION1)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(FIG_GAP)) { figs.forEach { Fig(it) } }
            if (spark.size > 1) MiniSpark(spark, (if (level == DataTone.Neutral) DataTone.Ok else level).color(), Modifier.width(SPARK_W), SPARK_H, plain = true)
            if (alerts > 0) CountChip(alerts, critical)
        }
        if (note != null) Row(Modifier.padding(start = NOTE_INDENT, end = LINE_PAD_H), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (derived) SoftTag("推断", c.textSecondary)
            Text(note, (if (level == DataTone.Critical) DataTone.Critical else DataTone.Warn).color(), AppleType.CAPTION1)
        }
    }
}
