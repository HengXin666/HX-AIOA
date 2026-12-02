package com.hengxin.aioa.kit

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.ui.unit.dp

// 安卓组件规范 (#230, docs/design/ui-spec/android-components.md): 形状, 触控区, 动效的令牌。
// 颜色与字号另见 Tokens.kt 与 Text; 组件只用这里的名字, 不再写数字圆角。

/** 形状四档: 控件 (按钮, 输入框), 容器 (分组列表, 卡片), 浮层 (弹层, 对话框), 标签; 选择片与开关用全圆。 */
object AioaShape {
    val control = 12.dp
    val container = 16.dp
    val overlay = 24.dp
    val tag = 6.dp
    // 浮层里的小件 (菜单项, 对话框): 外圆角减内边距
    val menu = 14.dp
    val dialog = 20.dp
}

/** 触控与尺寸: 触控区不小于 48dp, 列表行至少 56dp。 */
object AioaSize {
    val touch = 48.dp
    val row = 56.dp
    val field = 48.dp
    val grabberW = 36.dp
    val grabberH = 4.dp
}

/** 动效: 按下 120ms, 状态 180ms, 浮层进场 240ms (退场取 70%); 不用回弹。 */
object AioaMotion {
    const val PRESS_MS = 120
    const val STATE_MS = 180
    const val OVERLAY_MS = 240
    const val EXIT_MS = OVERLAY_MS * 7 / 10
    const val PRESS_SCALE = 0.97f
    // 转圈只在等待超过这个时长后出现, 出现后至少留 SPINNER_HOLD_MS
    const val SPINNER_DELAY_MS = 200L
    const val SPINNER_HOLD_MS = 300L
    val easeOut = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    val drawer = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
}
