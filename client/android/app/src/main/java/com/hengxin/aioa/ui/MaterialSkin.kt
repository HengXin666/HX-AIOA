package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.page
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaColors
import com.hengxin.aioa.kit.AioaShape

// 还没迁到组件库的 Material 件 (#230 分批替换) 先按同一套规范换皮: 颜色全映射, 形状四档, 字号与字重同 Text。
private const val SOFT_ALPHA = 0.12f

/** 让 Material 组件跟组件库同一套颜色, 形状与字号; App 与内置浏览器的根都用它。 */
@Composable
fun AioaMaterial(dark: Boolean, content: @Composable () -> Unit) =
    MaterialTheme(colorScheme = materialScheme(Aioa.colors, dark), shapes = materialShapes(), typography = materialType()) {
        // 根上不再套 material3 Surface (#281), 剩下的 material3 文字从这里取正文色
        CompositionLocalProvider(LocalContentColor provides Aioa.colors.text, content = content)
    }

/** 颜色: 每个槽都映射到令牌, 不留 Material 默认紫色; 不要表面着色 (surfaceTint)。 */
fun materialScheme(c: AioaColors, dark: Boolean): ColorScheme {
    val base = if (dark) darkColorScheme() else lightColorScheme()
    val soft = c.text.copy(alpha = SOFT_ALPHA)
    return base.copy(
        primary = c.accent,
        onPrimary = c.onAccent,
        primaryContainer = c.surfaceAlt,
        onPrimaryContainer = c.text,
        inversePrimary = c.onAccent,
        secondary = c.text,
        onSecondary = c.background,
        secondaryContainer = c.surfaceAlt,
        onSecondaryContainer = c.text,
        tertiary = c.textSecondary,
        onTertiary = c.background,
        tertiaryContainer = c.surfaceAlt,
        onTertiaryContainer = c.text,
        background = c.page,
        onBackground = c.text,
        surface = c.background,
        onSurface = c.text,
        surfaceVariant = c.surfaceAlt,
        onSurfaceVariant = c.textSecondary,
        surfaceTint = Color.Transparent,
        inverseSurface = c.text,
        inverseOnSurface = c.background,
        error = c.danger,
        onError = c.background,
        errorContainer = c.danger.copy(alpha = SOFT_ALPHA),
        onErrorContainer = c.danger,
        outline = c.border,
        outlineVariant = c.border,
        scrim = c.scrim,
        surfaceBright = c.popover,
        surfaceDim = soft,
        surfaceContainerLowest = c.background,
        surfaceContainerLow = c.popover,
        surfaceContainer = c.popover,
        surfaceContainerHigh = c.popover,
        surfaceContainerHighest = c.surfaceAlt,
    )
}

/** 形状: 输入框与菜单是控件 12, 卡片是容器 16, 弹层与对话框是浮层 24。 */
fun materialShapes() = Shapes(
    extraSmall = RoundedCornerShape(AioaShape.control),
    small = RoundedCornerShape(AioaShape.control),
    medium = RoundedCornerShape(AioaShape.container),
    large = RoundedCornerShape(AioaShape.overlay),
    extraLarge = RoundedCornerShape(AioaShape.overlay),
)

private fun style(size: Int, strong: Boolean = false) =
    TextStyle(fontSize = size.sp, lineHeight = (size * LINE).sp, fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Normal)

private const val LINE = 1.4f

/** 字号只用 12 / 13 / 15 / 16 (输入) / 17 / 22, 字重只用常规与半粗。 */
fun materialType() = Typography(
    displayLarge = style(28, true),
    displayMedium = style(28, true),
    displaySmall = style(22, true),
    headlineLarge = style(22, true),
    headlineMedium = style(22, true),
    headlineSmall = style(17, true),
    titleLarge = style(17, true),
    titleMedium = style(15, true),
    titleSmall = style(13, true),
    bodyLarge = style(16),
    bodyMedium = style(15),
    bodySmall = style(13),
    labelLarge = style(15, true),
    labelMedium = style(13),
    labelSmall = style(12),
)
