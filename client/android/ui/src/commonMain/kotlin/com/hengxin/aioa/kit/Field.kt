package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// 输入字号 16sp: 小于它时部分输入法与网页内核会放大页面
private const val INPUT_SP = 16
private const val FOCUS_ALPHA = 0.5f
// dsh style-guide 6.4 聚焦: 边 brand 70%, 光圈 3px brand 12%
private const val LIULI_FOCUS_EDGE = 0.7f
private const val LIULI_FOCUS_RING = 0.12f
private val LIULI_RING_W = 3.dp

/**
 * HX-UI Input / Textarea: 标签在上 (可空), 浅底无框, 高 48, 聚焦描边, 错误在下并描红。
 * 一行 (singleLine) 与多行 (minLines > 1) 共用; 左右图标与尾部按钮走 lead / end。
 */
@Composable
fun Field(
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    label: String = "",
    placeholder: String = "",
    hint: String = "",
    error: String = "",
    singleLine: Boolean = true,
    minLines: Int = 1,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    enabled: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    lead: (@Composable () -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(AioaShape.control)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (label.isNotEmpty()) Text(label, Aioa.colors.textSecondary, 13)
        // 琉璃: 输入框配方 (style-guide 6.4: acrylic 0.45 + 1px border-l2, 聚焦 brand 70% 边 + 3px brand 12% 光圈), 字色按身后算
        WithLiuli(LiuliRecipes.field, shape) { skin, engine ->
        val c = Aioa.colors
        val edge = when {
            error.isNotEmpty() -> c.danger
            focused && engine -> c.accent.copy(alpha = LIULI_FOCUS_EDGE)
            focused -> c.text.copy(alpha = FOCUS_ALPHA)
            else -> Color.Transparent
        }
        val ring = if (engine && focused) Modifier.dropShadow(shape, Shadow(0.dp, c.accent.copy(alpha = LIULI_FOCUS_RING), spread = LIULI_RING_W)) else Modifier
        val skinned = when {
            engine -> skin
            Aioa.tokens.dark -> Modifier.aioaSurface(AioaSurface.well, shape).clip(shape)
            else -> Modifier.clip(shape).background(c.surfaceAlt)
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = AioaSize.field).then(ring).then(skinned)
                .border(1.dp, edge, shape).padding(horizontal = 14.dp),
            verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            lead?.invoke()
            Box(Modifier.weight(1f).padding(vertical = if (singleLine) 0.dp else 12.dp), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty() && placeholder.isNotEmpty()) Text(placeholder, c.textSecondary, INPUT_SP)
                BasicTextField(
                    value,
                    onChange,
                    Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
                    enabled = enabled,
                    singleLine = singleLine,
                    minLines = minLines,
                    maxLines = maxLines,
                    textStyle = TextStyle(color = if (enabled) c.text else c.textSecondary, fontSize = INPUT_SP.sp, fontFamily = LocalFonts.current.text),
                    cursorBrush = SolidColor(c.text),
                    keyboardOptions = keyboardOptions,
                    keyboardActions = keyboardActions,
                    visualTransformation = visualTransformation,
                )
            }
            end?.invoke()
        }
        }
        val c = Aioa.colors
        when {
            error.isNotEmpty() -> Paragraph(error, c.danger, 12)
            hint.isNotEmpty() -> Paragraph(hint, c.textSecondary, 12)
        }
    }
}
