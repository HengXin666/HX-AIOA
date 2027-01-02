// 数据面 (铃铛数据道, 资源站, 主机详情, CF 额度) 的 "静" 皮: 只换这一块的颜色, 用户的主题, 字号, 材质照旧 (#2478)
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxStillSkin
import com.hengxin.hxui.LocalSkin
import com.hengxin.hxui.LocalTokens
import com.hengxin.hxui.page

/** 切点 ui.data.skin 的 core: 数据面换成 [HxStillSkin] (灰阶, 过线才着色); 插件想换别的皮, 盖这一层即可。 */
object StillDatas {
    const val POINT = "ui.data.skin"
}

/**
 * 把 [content] 包进静皮: 深浅跟外面的主题走, 只把颜色换成 [HxStillSkin] 那一套; page 为真时铺静的页底 (整页用),
 * 弹层里 (铃铛数据道) 给 false, 底仍是弹层自己的。
 */
@Composable
fun StillData(page: Boolean = false, content: @Composable () -> Unit) {
    val outer = Aioa.tokens
    val tokens = remember(outer) { outer.copy(colors = if (outer.dark) HxStillSkin.dark else HxStillSkin.light) }
    CompositionLocalProvider(LocalSkin provides HxStillSkin, LocalTokens provides tokens) {
        com.hengxin.hxui.Point(StillDatas.POINT) {
            if (page) Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() } else content()
        }
    }
}
