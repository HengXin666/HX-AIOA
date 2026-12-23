// HX-UI: 无直接对应件。v9 工作区 dock (#255 §2, #256): 灵动岛式三块分开的琉璃岛, 中间宽的主岛 (左边菜单图标 + 当前工作区名, 点开切换工作区), 左右两个圆形小岛 (⊕ 新建, 🔔 需要我知道的事)。
// 材质照 qqnt-liuli-theme layout.css 顶部两颗胶囊 (pill 透明度 + --ll-shadow, 不带品牌微光); 动效照 motion.md 第 2 节 (#1107): 按下走 HxMotion.press, 主岛 0.97, 圆岛 0.9; 角标 0.6 -> 1 snappy 弹出, 数字 crossfade。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import dev.chrisbanes.haze.HazeState

/** 三个岛; 外壳里至多一个岛的弹层开着 (`Island?`)。 */
enum class Island { Start, Switch, Bell }

/** 一个岛的内容: 图标 (lucide 名), 读屏用的名字, 角标计数 (0 不显示); text 非空时岛上写字 (主岛写工作区名), 图标在字的左边。 */
data class IslandSpec(val icon: String, val label: String, val badge: Int = 0, val text: String = "")

/** dock 几何: 小岛是直径 56 的圆, 主岛宽 3.3 倍 (约 185, 用户 2026-12-03 要求至少是原来 122 的 1.5 倍), 三岛等高, 间隔 12, 距底 12。 */
object IslandSize {
    val side = 56.dp
    val main = side * 3.3f
    val gap = 12.dp
    val bottom = 12.dp
    val icon = 24.dp
    val badge = 20.dp
    /** 列表底部要给 dock 留的高度 (不含导航条)。 */
    val reserve = side + bottom * 2
}

/** 岛中心相对 dock 中线的横向偏移: 弹层从这里升起 ([Sheet] 的 rise)。 */
fun islandOffset(island: Island): Dp {
    val step = (IslandSize.main + IslandSize.side) / 2 + IslandSize.gap
    return when (island) {
        Island.Start -> -step
        Island.Switch -> 0.dp
        Island.Bell -> step
    }
}

private const val MAIN_SP = 15
private val MAIN_ICON = 18.dp

/**
 * 灵动岛 dock: 三块各自独立的玻璃, 中间有空隙, 按下缩放 (主岛 0.97, 圆岛 0.9, press 弹簧)。open 的那个岛化进弹层里 (淡出), 弹层关掉再淡回来。
 * 只在首页出现; 推入页没有 dock, 弹层盖住 dock。
 */
@Composable
fun IslandDock(
    start: IslandSpec,
    main: IslandSpec,
    end: IslandSpec,
    open: Island?,
    onTap: (Island) -> Unit,
    modifier: Modifier = Modifier,
    backdrop: HazeState? = LocalBackdrop.current,
) {
    Row(
        modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = IslandSize.bottom),
        horizontalArrangement = Arrangement.spacedBy(IslandSize.gap, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SideIsland(start, open == Island.Start, backdrop) { onTap(Island.Start) }
        MainIsland(main, open == Island.Switch, backdrop) { onTap(Island.Switch) }
        SideIsland(end, open == Island.Bell, backdrop) { onTap(Island.Bell) }
    }
}

@Composable
private fun Modifier.island(spec: IslandSpec, open: Boolean, scale: Float, onTap: () -> Unit): Modifier {
    // 透明度走 effects 补间 (不过冲): 化进弹层时快淡出, 回来时 fadeIn
    val fade by animateFloatAsState(if (open) 0f else 1f, hxSpec(if (open) HxMotion.fadeOut() else HxMotion.fadeIn()), label = "island")
    val said = listOfNotNull(spec.label, spec.text.ifEmpty { null }, spec.badge.takeIf { it > 0 }?.let { "$it 条" }).joinToString(", ")
    return alpha(fade).iconButton(said, onTap).islandPress(scale, onTap)
}

/** 岛的按下: 记按下态, 缩到 scale 走 press 弹簧 (减弱时不缩), 点按触发 onTap。 */
private fun Modifier.islandPress(scale: Float, onTap: () -> Unit): Modifier = composed {
    var pressed by remember { mutableStateOf(false) }
    hxPressed(pressed, scale).pressState({ pressed = it }, onTap)
}

@Composable
private fun SideIsland(spec: IslandSpec, open: Boolean, backdrop: HazeState?, onTap: () -> Unit) {
    Box(Modifier.size(IslandSize.side).island(spec, open, HxMotion.ICON_SCALE, onTap)) {
        Box(Modifier.fillMaxSize().liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill, backdrop), contentAlignment = Alignment.Center) {
            Icon(spec.icon, Aioa.colors.text, IslandSize.icon)
        }
        PopBadge(spec.badge, Modifier.align(Alignment.TopEnd).offset(x = 2.dp, y = (-2).dp))
    }
}

@Composable
private fun MainIsland(spec: IslandSpec, open: Boolean, backdrop: HazeState?, onTap: () -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.size(IslandSize.main, IslandSize.side).island(spec, open, HxMotion.PRESS_SCALE, onTap).liuliShadow(SquircleShape(CAPSULE), glow = false).liuli(SquircleShape(CAPSULE), LiuliWeight.Pill, backdrop).padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
    ) {
        Icon(spec.icon, c.text, MAIN_ICON)
        if (spec.text.isNotEmpty()) Text(spec.text, c.text, MAIN_SP, Modifier.weight(1f, fill = false), weight = FontWeight.SemiBold)
        // 主岛角标: 其它会话里要提醒的未读 (#259), 跟在名字后面
        PopBadge(spec.badge)
    }
}

/** 岛上的计数角标 = 琉璃未读数 ([LiuliBadge])。 */
@Composable
fun IslandBadge(n: Int, modifier: Modifier = Modifier) = PopBadge(n, modifier)
