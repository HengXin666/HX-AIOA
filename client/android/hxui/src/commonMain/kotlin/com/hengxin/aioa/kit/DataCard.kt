// HX-UI: 无对应件。数据卡 (refs/grok-cards.png): 头行 图标 + 名称 | 范围单位 ›, 左边读数 (按语义上色) + 单位 + 变化胶囊, 一行说明, 右边或下面语义图表。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private const val TITLE_ALPHA = 0.88f
// 读数列与图表列的宽度比: 图表多占一点, 不再固定 148dp
private const val VALUE_SHARE = 0.9f
private const val CHART_SHARE = 1.1f
const val BIG_NUMBER_SP = 32
/** 数据卡读数的字号: 比 [BIG_NUMBER_SP] 小一档, 靠颜色而不是大小区分状态。 */
const val DATA_VALUE_SP = 22

/** 读数的语义: 正常 / 留意 / 严重 / 中性 (不评价好坏的计数), 颜色取 Aioa 语义令牌。 */
enum class DataTone { Neutral, Ok, Warn, Critical }

/** 语义色: Ok = success, Warn = warning, Critical = danger, Neutral = 正文色; 琉璃里补到玻璃上的正文对比度。 */
@Composable
fun DataTone.color(): Color {
    val c = Aioa.colors
    return chartInk().text(
        when (this) {
            DataTone.Ok -> c.success
            DataTone.Warn -> c.warning
            DataTone.Critical -> c.danger
            DataTone.Neutral -> c.text
        },
    )
}

/** 按阈值给读数定语义: 到 critical 是严重, 到 warn 是留意, 否则正常; lowerIsWorse 为真时反过来 (可用率, 电量)。 */
fun dataToneOf(v: Float, warn: Float, critical: Float, lowerIsWorse: Boolean = false): DataTone = when {
    (if (lowerIsWorse) v <= critical else v >= critical) -> DataTone.Critical
    (if (lowerIsWorse) v <= warn else v >= warn) -> DataTone.Warn
    else -> DataTone.Ok
}

/**
 * 数据卡: 图不靠曲线起伏好看, 靠语义结构 (现在线, 计划虚线, 区间色块, 只亮当前柱), 数据平也有东西可看。
 * accent 是这张卡的图标与图表色; tone 给读数上语义色; delta 是变化胶囊 (deltaTone 只在变化本身是坏事时给警示色);
 * chart 拿到 accent, 放 [TrendChart] [FocusBars] [StatusCells] 等; chartBelow 把图表放到读数下面铺满 (细格, 长序列)。
 * loading 时读数与图表换成骨架; empty 非空时不画图表, 读数位置写这句。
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
    tone: DataTone = DataTone.Neutral,
    loading: Boolean = false,
    empty: String = "",
    chartBelow: Boolean = false,
    onClick: (() -> Unit)? = null,
    chart: (@Composable (Color) -> Unit)? = null,
) {
    val c = Aioa.colors
    val ink = chartInk()
    val tint = ink.fix(accent)
    val plot = chart?.takeIf { !loading && empty.isEmpty() }
    Column(
        modifier.fillMaxWidth().pressable(onClick).slab(RoundedCornerShape(AioaShape.container))
            .padding(start = 18.dp, end = 14.dp, top = 16.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(icon, tint, 15.dp)
            Text(title, c.text.copy(alpha = TITLE_ALPHA), 15, Modifier.weight(1f))
            if (meta.isNotEmpty()) Text(meta, c.textSecondary, 12)
            if (onClick != null) Icon("chevron-right", c.textSecondary, 14.dp)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(VALUE_SHARE), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                when {
                    loading -> KitLoading(rows = 1)
                    empty.isNotEmpty() -> Text(empty, c.textSecondary, 13, maxLines = 2)
                    else -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        BigNumber(value, unit, DATA_VALUE_SP, color = tone.color(), weight = FontWeight.Normal)
                        if (delta != null) SoftTag(delta, ink.text(deltaTone))
                    }
                }
                if (caption.isNotEmpty() && !loading) Text(caption, c.textSecondary, 12, maxLines = 2)
            }
            if (plot != null && !chartBelow) Column(Modifier.weight(CHART_SHARE)) { plot(tint) }
        }
        if (plot != null && chartBelow) plot(tint)
    }
}

/** 大数字: 等宽数字 + 底部对齐的小单位 (单位可写 "/ 48 GB" 表示总量); color 给语义色。 */
@Composable
fun BigNumber(
    value: String,
    unit: String = "",
    sizeSp: Int = BIG_NUMBER_SP,
    modifier: Modifier = Modifier,
    color: Color = Aioa.colors.text,
    weight: FontWeight = FontWeight.Light,
) {
    val c = Aioa.colors
    Row(modifier, verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(value, color, sizeSp, weight = weight)
        if (unit.isNotEmpty()) Text(unit, c.textSecondary, 12, Modifier.padding(bottom = (sizeSp / 7).dp))
    }
}
