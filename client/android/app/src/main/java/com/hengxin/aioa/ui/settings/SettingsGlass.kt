// 设置类页面的琉璃件 (#281 设置片): 只拼 Kit 的琉璃材质 (Modifier.liuliShadow + Modifier.liuli, 圆角 Liuli.radius), 本文件不写任何材质数字。
// 对应 qqnt-liuli-theme main: 设置窗整层一块停靠卡 M1 (settings-page.css 12-20) = 材质 liuli.css 8-15 + 投影 --ll-card-shadow (layout.css 30), 圆角 --ll-radius 14 (liuli.css 29)。
// Kit 的 ListGroup / MetaGroup / HomeSection / Panel 还是石墨板 (slab), 收进 Kit 后这里的件改成直接用 Kit 的同名件。
package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.CONTENT_LAYER
import com.hengxin.aioa.kit.Liuli
import com.hengxin.aioa.kit.LocalBackdrop
import com.hengxin.aioa.kit.LocalLiuli
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.liuli
import com.hengxin.aioa.kit.liuliShadow

private val GLASS_SHAPE = RoundedCornerShape(Liuli.radius)

// 已经登记过取样层: 嵌套的 SettingsLiuli (MeHost > SettingsPageFrame) 不再登记第二次
private val LocalSettingsLayer = staticCompositionLocalOf { false }

/**
 * 设置类页面的根, 同琉璃首页 (BusRoot): 下面的 HxButton / Card 换成琉璃画法 (LocalLiuli);
 * 有壁纸时整页内容登记在壁纸的取样源上 (CONTENT_LAYER), 浮在上面的玻璃看得见壁纸 + 页面, 页面里的玻璃件仍只取样壁纸。没有壁纸时不登记, 玻璃件退化成不透明亚克力色。
 */
@Composable
fun SettingsLiuli(content: @Composable () -> Unit) {
    val backdrop = LocalBackdrop.current
    val nested = LocalSettingsLayer.current
    CompositionLocalProvider(LocalLiuli provides true, LocalSettingsLayer provides true) {
        if (backdrop == null || nested) content()
        else Box(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) { content() }
    }
}

/** 一组的板 (取代 ListGroup / Panel): 琉璃停靠卡, 取样壁纸 (LocalBackdrop), 没有壁纸时 Kit 退化成不透明亚克力色。 */
@Composable
fun GlassGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().liuliShadow(GLASS_SHAPE).liuli(GLASS_SHAPE), content = content)
}

/** MetaRow 的一组 (取代 MetaGroup): 同 Kit MetaGroup 上下各留 4。 */
@Composable
fun GlassMetaGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    GlassGroup(modifier) { Column(Modifier.padding(vertical = 4.dp), content = content) }
}

/** 小标题 + 一组 (取代 HomeSection): 小标题仍是 Kit SectionTitle。 */
@Composable
fun GlassSection(
    title: String,
    count: Int = 0,
    strong: Boolean = false,
    action: String = "",
    onAction: () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    SectionTitle(title, count, strong, action, onAction)
    GlassGroup(content = content)
}
