// HX-UI: 无直接对应件。v9 工作区 dock (#255 §2, #256): 灵动岛式三块分开的琉璃岛, 中间偏宽的主岛 (当前工作区名 + 上下选择标记, 点开切换工作区), 左右两个圆形小岛 (⊕ 新建, 🔔 需要我知道的事); 全是玻璃。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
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

/** 一个岛的内容: 图标 (lucide 名), 读屏用的名字, 角标计数 (0 不显示); text 非空时岛上写字 (主岛写工作区名), 图标跟在字后面。 */
data class IslandSpec(val icon: String, val label: String, val badge: Int = 0, val text: String = "")

/** dock 几何: 小岛是直径 56 的圆, 主岛宽约 2.2 倍, 三岛等高, 间隔 12, 距底 12。 */
object IslandSize {
    val side = 56.dp
    val main = side * 2.2f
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

private const val BADGE_SP = 11
private const val BADGE_MAX = 99
private const val MAIN_SP = 16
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
private fun Modifier.island(spec: IslandSpec, open: Boolean, onTap: () -> Unit): Modifier {
    val fade by animateFloatAsState(if (open) 0f else 1f, tween(AioaMotion.SHEET_FALL_MS, easing = AioaMotion.standard))
    return alpha(fade).semantics { contentDescription = spec.label; role = Role.Button }.pressable(onTap)
}

@Composable
private fun SideIsland(spec: IslandSpec, open: Boolean, backdrop: HazeState?, onTap: () -> Unit) {
    Box(Modifier.size(IslandSize.side).island(spec, open, onTap)) {
        Box(Modifier.fillMaxSize().liuli(CircleShape, LiuliWeight.Standard, backdrop), contentAlignment = Alignment.Center) {
            Icon(spec.icon, Aioa.colors.text, IslandSize.icon)
        }
        if (spec.badge > 0) IslandBadge(spec.badge, Modifier.align(Alignment.TopEnd).offset(x = 2.dp, y = (-2).dp))
    }
}

@Composable
private fun MainIsland(spec: IslandSpec, open: Boolean, backdrop: HazeState?, onTap: () -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.size(IslandSize.main, IslandSize.side).island(spec, open, onTap).liuli(SquircleShape(CAPSULE), LiuliWeight.Standard, backdrop).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
    ) {
        if (spec.text.isNotEmpty()) Text(spec.text, c.text, MAIN_SP, Modifier.weight(1f, fill = false), weight = FontWeight.SemiBold)
        Icon(spec.icon, c.textSecondary, MAIN_ICON)
    }
}

/** 岛上的计数角标: 主色实底 + 主色上的字 (琉璃 details.css 的 .q-badge-num), 超过 99 写 99+。 */
@Composable
fun IslandBadge(n: Int, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Box(
        modifier.height(IslandSize.badge).widthIn(min = IslandSize.badge).clip(SquircleShape(CAPSULE)).background(c.accent).padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(if (n > BADGE_MAX) "$BADGE_MAX+" else "$n", c.onAccent, BADGE_SP, weight = FontWeight.Medium)
    }
}
