package com.hengxin.aioa.kit

import androidx.compose.ui.unit.dp

// 安卓组件规范 (#230, docs/design/ui-spec/android-components.md): 形状与触控区的令牌; 动效在 Motion.kt 的 HxMotion。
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
