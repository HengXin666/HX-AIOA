// 对齐 HX-UI Tabs (TabsList variant="default" + TabsTrigger): 一条浅底轨道, 选中的一格浮起; 只管切换, 内容由调用方按 selected 显示
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** 一页: id 给调用方认, label 是显示的字, icon 是 lucide 名 (可空), badge 大于 0 时在字后面放计数。 */
data class TabItem(val id: String, val label: String, val icon: String? = null, val badge: Int = 0)

/** 页内切换 (左栏 文件 / Docker 这类): 每格等宽, 放不下时由调用方给 modifier 控制宽度。 */
@Composable
fun Tabs(items: List<TabItem>, selected: String, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val outer = RoundedCornerShape(HxUi.Radius.md)
    val inner = RoundedCornerShape(HxUi.Radius.sm)
    val dark = Aioa.tokens.dark
    // 深色: 玻璃胶囊 + 选中浅底 (visual-principles §8); 浅色: 次要底 + 选中白底
    val track = if (dark) Modifier.aioaSurface(AioaSurface.glass, outer).clip(outer) else Modifier.clip(outer).background(c.surfaceAlt)
    val onBg = if (dark) MatInk.faint else c.background
    Row(
        modifier.height(36.dp).then(track).padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items.forEach { t ->
            val on = t.id == selected
            val fg = if (on) c.text else c.textSecondary
            Box(
                Modifier.weight(1f).clip(inner).background(if (on) onBg else Color.Transparent).pointerTap { onSelect(t.id) }.padding(horizontal = 10.dp, vertical = 5.dp),
                contentAlignment = Alignment.Center,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    t.icon?.let { Icon(it, fg, 14.dp) }
                    Text(t.label, fg, 13, weight = if (on) FontWeight.Medium else FontWeight.Normal)
                    if (t.badge > 0) CountChip(t.badge)
                }
            }
        }
    }
}
