// HX-UI: 材质 (弹层窗口)。弹层是另一个窗口, 看不到主窗口的玻璃源: 在弹层所在区域重画壁纸作源, 再盖琉璃材质。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset

/**
 * 在弹层窗口里给 bounds (窗口坐标) 那块铺琉璃 (浮层: 材质 + 微光 + --ll-shadow-float)。没有壁纸时什么都不画, 调用方用 popover 实色。
 * bounds 取自弹层面板的 onGloballyPositioned (已含位移与缩放), 所以面板动, 玻璃跟着动。
 */
@Composable
internal fun WindowGlass(bounds: Rect, shape: Shape, weight: LiuliWeight = LiuliWeight.Standard) {
    if (LocalWallpaper.current == null || bounds.isEmpty) return
    val state = rememberGlassState()
    val density = LocalDensity.current
    // 自带左上角对齐的一层: 调用方的 Box 居中或贴底时, offset 不能再叠在它的对齐之上
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier.fillMaxSize()
                .drawWithContent {
                    // 取样源照样整块记录, 屏幕上只露出卡的形状: 按外接矩形裁会在圆角外露出一块直角壁纸
                    val cut = Path().apply { addOutline(shape.createOutline(bounds.size, layoutDirection, this@drawWithContent)); translate(bounds.topLeft) }
                    clipPath(cut) { this@drawWithContent.drawContent() }
                }
                .glassBackdrop(state),
        ) { WallpaperFill() }
        Box(
            Modifier.offset { IntOffset(bounds.left.toInt(), bounds.top.toInt()) }
                .size(with(density) { bounds.width.toDp() }, with(density) { bounds.height.toDp() })
                .liuliShadow(shape, float = true)
                .liuli(shape, weight, state),
        )
    }
}
