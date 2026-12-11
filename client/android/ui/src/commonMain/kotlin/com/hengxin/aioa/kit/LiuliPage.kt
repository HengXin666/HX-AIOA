// HX-UI: 无对应件 (琉璃页根)。同琉璃首页 BusRoot 的根: 下面的 Kit 件用琉璃画法, 页面内容登记在壁纸取样源上。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier

// 已经登记过取样层: 嵌套的 LiuliPage (如 MeHost 里的 SettingsPageFrame) 不再登记第二次
private val LocalLiuliPage = staticCompositionLocalOf { false }

/**
 * 琉璃页根: 下面的 Kit 件 (HxButton, Card, ListGroup, KitRowGroup, HomeSection, KitBlock ...) 换成琉璃画法 (LocalLiuli);
 * 有壁纸时整页内容登记在壁纸取样源的 [CONTENT_LAYER] 上, 浮在上面的玻璃 (岛, 弹层) 看得见壁纸 + 页面。没有壁纸时不登记。
 */
@Composable
fun LiuliPage(content: @Composable () -> Unit) {
    val backdrop = LocalBackdrop.current
    val nested = LocalLiuliPage.current
    CompositionLocalProvider(LocalLiuli provides true, LocalLiuliPage provides true) {
        if (backdrop == null || nested) content()
        else Box(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) { content() }
    }
}
