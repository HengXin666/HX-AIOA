// HX-UI: 字体。西文与数字用 Inter (OFL, 子集只留西文与常用符号, 每个字重约 49K), 中文落到系统字体 (安卓 Noto Sans CJK 或厂商字体)。
package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import com.hengxin.aioa.kit.res.Res
import com.hengxin.aioa.kit.res.inter_display_light
import com.hengxin.aioa.kit.res.inter_display_medium
import com.hengxin.aioa.kit.res.inter_medium
import com.hengxin.aioa.kit.res.inter_regular
import com.hengxin.aioa.kit.res.inter_semibold
import org.jetbrains.compose.resources.Font

/** 从这个字号起换 Inter Display: 字面更紧, 大标题与大数字不显得松散。 */
const val DISPLAY_SP = 22

/** 正文一套, 大字一套; 由字号自动选, 页面不直接挑字体。 */
@Immutable
data class AioaFonts(val text: FontFamily, val display: FontFamily) {
    fun of(sizeSp: Int): FontFamily = if (sizeSp >= DISPLAY_SP) display else text
}

val LocalFonts = staticCompositionLocalOf { AioaFonts(FontFamily.Default, FontFamily.Default) }

/** Inter 只放了 Regular / Medium / SemiBold 与 Display Light / Medium; 更粗的请求落到最近的一档。 */
@Composable
fun aioaFonts(): AioaFonts {
    val regular = Font(Res.font.inter_regular, FontWeight.Normal)
    val medium = Font(Res.font.inter_medium, FontWeight.Medium)
    val semibold = Font(Res.font.inter_semibold, FontWeight.SemiBold)
    val bold = Font(Res.font.inter_semibold, FontWeight.Bold)
    val dLight = Font(Res.font.inter_display_light, FontWeight.Light)
    // 大字的常规字重也取 Light: 大数字细一点更清爽, 层级靠字号而不是笔画
    val dNormal = Font(Res.font.inter_display_light, FontWeight.Normal)
    val dMedium = Font(Res.font.inter_display_medium, FontWeight.Medium)
    val dSemi = Font(Res.font.inter_display_medium, FontWeight.SemiBold)
    val dBold = Font(Res.font.inter_display_medium, FontWeight.Bold)
    return AioaFonts(
        text = FontFamily(regular, medium, semibold, bold),
        display = FontFamily(dLight, dNormal, dMedium, dSemi, dBold),
    )
}
