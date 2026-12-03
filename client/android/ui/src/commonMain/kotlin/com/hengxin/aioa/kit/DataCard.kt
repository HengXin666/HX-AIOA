// HX-UI: 无对应件。数据卡 (refs/grok-cards.png): 头行 图标 + 名称 | 范围单位 ›, 左边大数字 32 细体 + 单位 + 变化胶囊, 一行说明, 右边语义图表。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val CHART_W = 148.dp
private const val TITLE_ALPHA = 0.88f
const val BIG_NUMBER_SP = 32

/**
 * 数据卡: 图不靠曲线起伏好看, 靠语义结构 (现在线, 计划虚线, 区间色块, 只亮当前柱), 数据平也有东西可看。
 * accent 是这张卡的图标与图表色; delta 是变化胶囊 (deltaTone 给语义色); chart 拿到 accent, 放 [TrendChart] 或 [FocusBars]。
 */
@Composable
fun DataCard(
    icon: String,
    title: String,
    value: String,
    modifier: Modifier = Modifier,
    unit: String = "",
    meta: String = "",
    delta: String? = null,
    deltaTone: Color = Aioa.colors.textSecondary,
    caption: String = "",
    accent: Color = Aioa.colors.accent,
    onClick: (() -> Unit)? = null,
    chart: (@Composable (Color) -> Unit)? = null,
) {
    val c = Aioa.colors
    Column(
        modifier.fillMaxWidth().pressable(onClick).slab(RoundedCornerShape(AioaShape.container))
            .padding(start = 18.dp, end = 14.dp, top = 16.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(icon, accent, 15.dp)
            Text(title, c.text.copy(alpha = TITLE_ALPHA), 15, Modifier.weight(1f))
            if (meta.isNotEmpty()) Text(meta, c.textSecondary, 12)
            if (onClick != null) Icon("chevron-right", c.textSecondary, 14.dp)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    BigNumber(value, unit)
                    if (delta != null) SoftTag(delta, deltaTone)
                }
                if (caption.isNotEmpty()) Text(caption, c.textSecondary, 12, maxLines = 2)
            }
            if (chart != null) Column(Modifier.width(CHART_W)) { chart(accent) }
        }
    }
}

/** 大数字: 细体等宽数字 + 底部对齐的小单位 (单位可写 "/ 48 GB" 表示总量)。 */
@Composable
fun BigNumber(value: String, unit: String = "", sizeSp: Int = BIG_NUMBER_SP, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier, verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(value, c.text, sizeSp, weight = FontWeight.Light)
        if (unit.isNotEmpty()) Text(unit, c.textSecondary, 13, Modifier.padding(bottom = (sizeSp / 6).dp))
    }
}
