// 对齐 HX-UI Tabs (TabsList variant="default" + TabsTrigger): 一条浅底轨道, 选中的一格浮起; 只管切换, 内容由调用方按 selected 显示
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.VectorConverter
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.Dp
import kotlin.math.abs
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val TAB_GAP = 2.dp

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
    val idx = items.indexOfFirst { it.id == selected }
    val still = LocalReduceMotion.current
    // 选中块是一块浮起的底, 换页时滑到新格 (motion.md §4.2: 前沿先走, 后沿晚 30ms 跟上, snappy); 减弱动态效果时直接到位
    BoxWithConstraints(modifier.height(36.dp).then(track).padding(3.dp)) {
        val n = items.size.coerceAtLeast(1)
        val cell = (maxWidth - GAP * (n - 1)) / n
        val target = (cell + GAP) * idx.coerceAtLeast(0)
        val lead = remember { Animatable(target, Dp.VectorConverter, Dp.VisibilityThreshold) }
        val tail = remember { Animatable(target, Dp.VectorConverter, Dp.VisibilityThreshold) }
        LaunchedEffect(target, still) {
            if (still) { lead.snapTo(target); tail.snapTo(target); return@LaunchedEffect }
            val right = target > lead.value
            launch { (if (right) lead else tail).animateTo(target, HxMotion.snappy(Dp.VisibilityThreshold)) }
            launch { delay(TRAIL_MS); (if (right) tail else lead).animateTo(target, HxMotion.snappy(Dp.VisibilityThreshold)) }
        }
        if (idx >= 0) {
            val left = minOf(lead.value, tail.value)
            val width = cell + abs((lead.value - tail.value).value).dp
            Box(Modifier.offset(x = left).width(width).fillMaxHeight().clip(inner).background(onBg))
        }
        Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(GAP), verticalAlignment = Alignment.CenterVertically) {
            items.forEach { t ->
                val on = t.id == selected
                val fg by animateColorAsState(if (on) c.text else c.textSecondary, HxMotion.color(), label = "tab")
                Box(
                    Modifier.weight(1f).fillMaxHeight().clip(inner).pointerTap { onSelect(t.id) }.padding(horizontal = 10.dp, vertical = 5.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        t.icon?.let { Icon(it, fg, 14.dp) }
                        Text(t.label, fg, 13, weight = if (on) FontWeight.Medium else FontWeight.Normal)
                        AnimatedVisibility(t.badge > 0, enter = kitPopIn(), exit = kitPopOut()) { CountChip(t.badge) }
                    }
                }
            }
        }
    }
}

private val GAP = 2.dp
private const val TRAIL_MS = 30L
