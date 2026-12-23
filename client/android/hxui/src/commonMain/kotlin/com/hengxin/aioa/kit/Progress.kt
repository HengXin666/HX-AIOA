package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 从 TaskCard.kt 搬来 (#1107 仓内划界)
private val BUTTON_SHAPE = RoundedCornerShape(50)

// 从 TaskCard.kt 搬来 (#1107 仓内划界)
/** 细进度条, 只画两层圆角矩形。 */
@Composable
fun ProgressBar(value: Float, color: Color = Aioa.colors.accent) {
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().height(4.dp).clip(BUTTON_SHAPE).background(c.surfaceAlt)) {
        Box(Modifier.fillMaxWidth(value.coerceIn(0f, 1f)).height(4.dp).clip(BUTTON_SHAPE).background(color))
    }
}
