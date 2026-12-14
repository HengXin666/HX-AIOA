package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf

// 界面部位的具名切点 (#578, 对齐 Web withPoint): 默认原样画内容; 插件与内部的皮按 id 登记在 LocalPointSkins, 一层层包住 (后登记的在外层), 皮里调 next() 画里面那层, 不调就是整个替换
typealias PointSkin = @Composable (next: @Composable () -> Unit) -> Unit

val LocalPointSkins = staticCompositionLocalOf<Map<String, List<PointSkin>>> { emptyMap() }

/** 具名切点: id 如 ui.group.workspace; 没有皮时等于直接画 content。 */
@Composable
fun Point(id: String, content: @Composable () -> Unit) {
    val skins = LocalPointSkins.current[id].orEmpty()
    var draw: @Composable () -> Unit = content
    for (skin in skins) {
        val inner = draw
        draw = { skin(inner) }
    }
    draw()
}
