package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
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
// 聚焦内圈: motion.css 174-187 输入卡聚焦 1px brand 0.28
private const val FOCUS_ALPHA = 0.28f

/**
 * HX-UI Input / Textarea: 标签在上 (可空), 输入档琉璃 (OverlayTier.input, 不描边), 高 48, 聚焦主色内圈, 错误在下并描红。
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
    inputModifier: Modifier = Modifier,
) {
    val c = Aioa.colors
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(AioaShape.control)
    // 聚焦与出错的描边渐变 (motion.md §2 输入框: color 180ms); 新出现的错误抖一次 (§2 错误抖动, 减弱动态效果时不抖)
    val edge by animateColorAsState(
        when {
            error.isNotEmpty() -> c.danger
            focused -> c.accent.copy(alpha = FOCUS_ALPHA)
            else -> c.accent.copy(alpha = 0f)
        },
        KitMotion.color(),
        label = "field-edge",
    )
    val shake = rememberKitShake(error)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (label.isNotEmpty()) Text(label, c.textSecondary, 13)
        Row(
            Modifier.fillMaxWidth().then(shake).heightIn(min = AioaSize.field)
                .liuli(shape, OverlayTier.input)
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
                    inputModifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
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
        // 错误与提示原地替换, 高度跟着 smooth 展开收起
        val note = if (error.isNotEmpty()) error to true else if (hint.isNotEmpty()) hint to false else null
        AnimatedVisibility(note != null, enter = kitRevealIn(), exit = kitRevealOut()) {
            KitSwap(note ?: ("" to false), label = "field-note") { (t, bad) -> Paragraph(t, if (bad) c.danger else c.textSecondary, 12) }
        }
    }
}
