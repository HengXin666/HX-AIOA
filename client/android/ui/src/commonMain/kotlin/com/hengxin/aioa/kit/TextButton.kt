// HX-UI: Button variant = ghost。无底文字按钮: 按下出淡底并轻缩, 停用降到三级透明度; 签名与 Material TextButton 相同, 换 import 即可。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp

private val GHOST_PAD = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
private val GHOST_MIN_H = 44.dp
private const val PRESS_SCALE = 0.96f
private const val PRESS_WASH = 0.10f

/** colors / border / elevation 等 Material 参数只为换 import 兼容, 忽略。 */
@Composable
fun TextButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape? = null,
    colors: Any? = null,
    elevation: Any? = null,
    border: Any? = null,
    contentPadding: PaddingValues = GHOST_PAD,
    interactionSource: MutableInteractionSource? = null,
    content: @Composable RowScope.() -> Unit,
) {
    val source = interactionSource ?: remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    // 按下: 缩放走 press 弹簧 (hxPress), 淡底只走补间 (透明度不过冲); 不叠 ripple
    val k by animateFloatAsState(if (pressed) 1f else 0f, if (pressed) HxMotion.fadeInFast() else HxMotion.fadeOutFast(), label = "ghostWash")
    val c = Aioa.colors
    Row(
        modifier.defaultMinSize(minHeight = GHOST_MIN_H)
            .hxPress(source, PRESS_SCALE)
            .graphicsLayer { alpha = if (enabled) 1f else Label.TERTIARY }
            .clip(SquircleShape(CAPSULE))
            .background(c.text.copy(alpha = PRESS_WASH * k))
            .clickable(source, null, enabled = enabled, onClick = onClick)
            .padding(contentPadding),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}
