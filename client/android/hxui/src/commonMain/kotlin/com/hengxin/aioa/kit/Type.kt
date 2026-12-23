// HX-UI: 字体 / 苹果字号档 (Dynamic Type 默认档) + 随字号变化的字距。
package com.hengxin.aioa.kit

import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlin.math.exp

/** 苹果字号表。页面只从这里取字号, 不写裸数字。 */
object AppleType {
    const val LARGE_TITLE = 34
    const val TITLE1 = 28
    const val TITLE2 = 22
    const val TITLE3 = 20
    const val HEADLINE = 17
    const val BODY = 17
    const val CALLOUT = 16
    const val SUBHEAD = 15
    const val FOOTNOTE = 13
    const val CAPTION1 = 12
    const val CAPTION2 = 11

    /** 动态字距 (Inter 的 dynamic metrics 公式): 小字放松, 大字收紧, 与 SF 的字距表走向一致。 */
    fun tracking(sizeSp: Int): Float = (-0.0223f + 0.185f * exp(-0.1745f * sizeSp))

    fun style(sizeSp: Int, weight: FontWeight = FontWeight.Normal) =
        TextStyle(fontSize = sizeSp.sp, fontWeight = weight, letterSpacing = tracking(sizeSp).em, fontFeatureSettings = "tnum")
}

/** 文字层级用透明度而不是固定灰: 放在任何色光底上都自然融合。 */
object Label {
    const val PRIMARY = 1f
    const val SECONDARY = 0.6f
    const val TERTIARY = 0.3f
    const val QUATERNARY = 0.18f
}
