package com.hengxin.aioa.kit

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.ui.unit.dp

// 安卓组件规范 (#230, docs/design/ui-spec/android-components.md): 形状, 触控区, 动效的令牌。
// 颜色与字号另见 Tokens.kt 与 Text; 组件只用这里的名字, 不再写数字圆角。

/** 形状四档 (琉璃 #255 §4): 控件 10 (按钮, 输入框), 容器 14 (分组列表, 卡片), 浮层 24 (弹层顶角, 对话框), 标签; 药丸与开关用全圆。 */
object AioaShape {
    val control = 10.dp
    val container = 14.dp
    val overlay = 24.dp
    val pill = CAPSULE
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

/** 动效: 按下 120ms 缩到 0.96, 状态 180ms, 浮层进场 240ms (退场取 70%); 岛弹层升起 320ms, 收起 220ms (#255 §6.2)。 */
object AioaMotion {
    const val PRESS_MS = 120
    const val STATE_MS = 180
    const val OVERLAY_MS = 240
    const val EXIT_MS = OVERLAY_MS * 7 / 10
    const val PRESS_SCALE = 0.96f
    const val SHEET_RISE_MS = 320
    const val SHEET_FALL_MS = 220
    // 滚动停下这么久后, 顶左副标题从滚动时间回到状态
    const val SCROLL_SETTLE_MS = 350L
    // 转圈只在等待超过这个时长后出现, 出现后至少留 SPINNER_HOLD_MS
    const val SPINNER_DELAY_MS = 200L
    const val SPINNER_HOLD_MS = 300L
    val easeOut = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    val drawer = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
    val standard = CubicBezierEasing(0.2f, 0f, 0f, 1f)
    val emphasizedDecelerate = CubicBezierEasing(0.05f, 0.7f, 0.1f, 1f)
    val emphasizedAccelerate = CubicBezierEasing(0.3f, 0f, 0.8f, 0.15f)
}
