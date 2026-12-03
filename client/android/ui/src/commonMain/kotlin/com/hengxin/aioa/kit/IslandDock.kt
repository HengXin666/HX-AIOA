// HX-UI: 无直接对应件。v9 工作区 dock (#255 §2, #256): 灵动岛式三块分开的琉璃岛, 中间宽的主岛 (左边菜单图标 + 当前工作区名, 点开切换工作区), 左右两个圆形小岛 (⊕ 新建, 🔔 需要我知道的事)。
// 材质照 qqnt-liuli-theme layout.css 顶部两颗胶囊 (pill 透明度 + --ll-shadow), 按压照 motion.css §3 (0.9, 80ms 按下 / 180ms spring 松开)。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.background
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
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
 * 灵动岛 dock: 三块各自独立的玻璃, 中间有空隙, 按下回弹 (0.96)。open 的那个岛化进弹层里 (淡出), 弹层关掉再回来。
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
    CompositionLocalProvider(LocalBackdrop provides backdrop) {
        Row(
            modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = IslandSize.bottom),
            horizontalArrangement = Arrangement.spacedBy(IslandSize.gap, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SideIsland(start, open == Island.Start) { onTap(Island.Start) }
            MainIsland(main, open == Island.Switch) { onTap(Island.Switch) }
            SideIsland(end, open == Island.Bell) { onTap(Island.Bell) }
        }
    }
}

@Composable
private fun Modifier.island(spec: IslandSpec, open: Boolean, onTap: () -> Unit): Modifier {
    val fade by animateFloatAsState(if (open) 0f else 1f, liuliSpec(tween(LiuliMotion.POP_MS, easing = LiuliMotion.ease)))
    return alpha(fade).semantics { contentDescription = spec.label; role = Role.Button }.liuliPress(onTap)
}

@Composable
private fun SideIsland(spec: IslandSpec, open: Boolean, onTap: () -> Unit) {
    Box(Modifier.size(IslandSize.side).island(spec, open, onTap)) {
        WithLiuli(LiuliRecipes.pill, CircleShape) { skin, engine ->
            val c = Aioa.colors
            Box(Modifier.fillMaxSize().then(if (engine) skin else Modifier.clip(CircleShape).background(c.popover)), contentAlignment = Alignment.Center) {
                Icon(spec.icon, c.text, IslandSize.icon)
            }
        }
        if (spec.badge > 0) LiuliBadge(spec.badge, modifier = Modifier.align(Alignment.TopEnd).offset(x = 2.dp, y = (-2).dp))
    }
}

@Composable
private fun MainIsland(spec: IslandSpec, open: Boolean, onTap: () -> Unit) {
    val shape = SquircleShape(CAPSULE)
    WithLiuli(LiuliRecipes.pill, shape) { skin, engine ->
        val c = Aioa.colors
        Row(
            Modifier.size(IslandSize.main, IslandSize.side).island(spec, open, onTap).then(if (engine) skin else Modifier.clip(shape).background(c.popover)).padding(horizontal = 18.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        ) {
            Icon(spec.icon, c.text, MAIN_ICON)
            if (spec.text.isNotEmpty()) Text(spec.text, c.text, MAIN_SP, Modifier.weight(1f, fill = false), weight = FontWeight.SemiBold)
        }
    }
}

/** 岛上的计数角标 = 琉璃未读数 ([LiuliBadge])。 */
@Composable
fun IslandBadge(n: Int, modifier: Modifier = Modifier) = LiuliBadge(n, modifier = modifier)
