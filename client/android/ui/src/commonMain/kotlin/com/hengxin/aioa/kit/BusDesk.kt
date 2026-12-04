// HX-UI: 无直接对应件。布局 v2 (docs/design/ui-spec/layouts-v2.md §3.1-§3.3) 的总线根外壳: 顶栏 (含低频的搜索钮), 镜头条, 总线台 (托盘 + 站键), 离线条。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

/** 总线台的尺寸 (layouts-v2.md §3.3 高度表)。 */
object BusSize {
    // 顶栏 48: 右上的搜索钮要有 48 触区
    val top = 48.dp
    val lens = 40.dp
    val lensChip = 32.dp
    val tray = 52.dp
    val trayHead = 48.dp
    val desk = 64.dp
    val key = 56.dp
    val offline = 32.dp
    val corner = 28.dp
    /** 镜头条上沿的渐隐带: 列表滚到条下时字由页面底色淡出, 不和芯片叠字。 */
    val lensFade = 20.dp
    /** 列表底部要给台留的高度 (渐隐带 + 镜头 + 台, 不含托盘与导航条)。 */
    val reserve = lensFade + lens + desk
}

/** 台上的一个站键: 点 = 推入站页, 长按 = 这个站的快捷层 (可空)。 */
data class BusKey(val id: String, val label: String, val icon: String, val onClick: () -> Unit, val onLong: (() -> Unit)? = null)

/** 镜头芯片: count 为中性计数 (运行中 2), 不是角标。 */
data class BusLens(val id: String, val label: String, val count: Int = 0)

private val TAG_SHAPE = RoundedCornerShape(AioaShape.tag)
private val DESK_SHAPE = RoundedCornerShape(topStart = BusSize.corner, topEnd = BusSize.corner)
private const val TITLE_SP = 17
private const val META_SP = 12
private const val ROW_SP = 15
private const val ICON = 20
private const val KEY_ICON = 22
private const val SECONDARY = 0.6f

private fun Modifier.tapLong(onTap: () -> Unit, onLong: (() -> Unit)?): Modifier =
    pointerInput(onTap, onLong) { detectTapGestures(onTap = { onTap() }, onLongPress = onLong?.let { l -> { _: Offset -> l() } }) }

/** 台的玻璃底: 深色是 T4 (有背景源时带模糊), 浅色是弹层底。 */
@Composable
private fun Modifier.deskSkin(backdrop: HazeState?): Modifier =
    if (Aioa.tokens.dark) aioaOverlay(DESK_SHAPE, backdrop, BusSize.corner).clip(DESK_SHAPE)
    else clip(DESK_SHAPE).background(Aioa.colors.popover)

/**
 * 总线根顶栏 48: 标题 + 只读的连接状态; onSearch 给了就在最右放一颗 48 触区的搜索钮 (主人 2026-12-03: 搜索少用, 不占底部台)。
 */
@Composable
fun BusTopBar(title: String, status: String, online: Boolean, modifier: Modifier = Modifier, onSearch: (() -> Unit)? = null) {
    val c = Aioa.colors
    val end = if (onSearch != null) BAR_EDGE else PAGE_MARGIN
    Row(modifier.fillMaxWidth().height(BusSize.top).padding(start = PAGE_MARGIN, end = end), verticalAlignment = Alignment.CenterVertically) {
        Text(title, c.text, TITLE_SP, Modifier.weight(1f), weight = FontWeight.SemiBold)
        Box(Modifier.size(6.dp).clip(CircleShape).background(if (online) c.success else c.warning))
        Text(status, c.textSecondary, META_SP, Modifier.padding(start = 6.dp))
        if (onSearch != null) {
            Box(Modifier.padding(start = 4.dp).size(AioaSize.touch).clip(CircleShape).pressable(onSearch), contentAlignment = Alignment.Center) {
                Icon("search", c.text, ICON.dp)
            }
        }
    }
}

/** 需要我的计数: 亮起时是本屏唯一的实心强调件 (T3 小件), 被压时 g4 底白字 (§3.3)。 */
@Composable
fun NeedCount(n: Int, lit: Boolean = true) {
    val c = Aioa.colors
    val dark = Aioa.tokens.dark
    val skin = when {
        lit && dark -> Modifier.aioaSurface(AioaSurface.lit, TAG_SHAPE).clip(TAG_SHAPE)
        lit -> Modifier.clip(TAG_SHAPE).background(c.accent)
        else -> Modifier.raisedSkin(TAG_SHAPE)
    }
    Box(skin.height(24.dp).widthIn(min = 24.dp).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
        Text("$n", if (lit) c.onAccent else c.text, META_SP, weight = FontWeight.SemiBold)
    }
}

/**
 * 镜头条 40: 点选芯片 (当前 T2h, 不用强调色) + 右端过滤 ≡; 不横滑切换 (§2.6)。
 * 条身铺页面底色, 上沿一段由透明渐到底色 (lensFade), 浮在列表上时下面的字被盖住而不是叠字。
 */
@Composable
fun LensBar(lenses: List<BusLens>, selected: String, onSelect: (String) -> Unit, onFilter: () -> Unit, modifier: Modifier = Modifier, filtering: Boolean = false) {
    val c = Aioa.colors
    val base = c.canvas?.takeIf { it.alpha > 0f } ?: c.background
    Column(modifier.fillMaxWidth()) {
        Box(Modifier.fillMaxWidth().height(BusSize.lensFade).background(Brush.verticalGradient(listOf(base.copy(alpha = 0f), base))))
        LensChips(lenses, selected, onSelect, onFilter, filtering, base)
    }
}

@Composable
private fun LensChips(lenses: List<BusLens>, selected: String, onSelect: (String) -> Unit, onFilter: () -> Unit, filtering: Boolean, base: Color) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().background(base).height(BusSize.lens).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            lenses.forEach { l ->
                val on = l.id == selected
                val shape = RoundedCornerShape(AioaShape.control)
                val skin = if (on) Modifier.raisedSkin(shape) else Modifier.clip(shape)
                // 点按区是整条镜头条的高度, 芯片只是里面画出来的那块
                Box(Modifier.height(BusSize.lens).pointerTap { onSelect(l.id) }, contentAlignment = Alignment.Center) {
                    Row(
                        skin.height(BusSize.lensChip).padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(l.label, if (on) c.text else c.textSecondary, 13, weight = if (on) FontWeight.SemiBold else FontWeight.Medium)
                        if (l.count > 0) Text("${l.count}", c.textSecondary, META_SP)
                    }
                }
            }
        }
        Box(Modifier.size(AioaSize.touch, BusSize.lens).pointerTap(onFilter), contentAlignment = Alignment.Center) {
            Icon("sliders-horizontal", if (filtering) c.text else c.textSecondary, ICON.dp)
        }
    }
}

/**
 * 总线台: 一块底部玻璃板, 上层可选的托盘 (需要我, 有才出现), 下层是平分整行的站键。
 * 只在总线根出现, 没有选中态; 站是推入的子页, 盖住台 (§2.2)。搜索不在台上, 在顶栏右上 (BusTopBar.onSearch)。
 */
@Composable
fun BusDesk(
    keys: List<BusKey>,
    modifier: Modifier = Modifier,
    backdrop: HazeState? = null,
    tray: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth().deskSkin(backdrop).navigationBarsPadding()) {
        AnimatedVisibility(tray != null, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Column {
                tray?.invoke(this)
                Box(Modifier.fillMaxWidth().height(0.5.dp).background(c.border))
            }
        }
        Row(Modifier.fillMaxWidth().height(BusSize.desk).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            keys.forEach { k -> DeskKey(k, Modifier.weight(1f)) }
        }
    }
}

@Composable
private fun DeskKey(k: BusKey, modifier: Modifier) {
    val c = Aioa.colors
    Column(
        modifier.height(BusSize.key).clip(RoundedCornerShape(AioaShape.control)).tapLong(k.onClick, k.onLong),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
    ) {
        Icon(k.icon, c.text, KEY_ICON.dp)
        Text(k.label, c.textSecondary, META_SP)
    }
}

/** 托盘收起态 52: 计数 + 第一件的图标, 标题, 元信息 + ⌃; 点 = 展开, 长按 = 菜单 (§3.2)。 */
@Composable
fun TrayStrip(count: Int, icon: String, title: String, meta: String, onOpen: () -> Unit, onLong: (() -> Unit)? = null, lit: Boolean = true) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().height(BusSize.tray).tapLong(onOpen, onLong).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        NeedCount(count, lit)
        Icon(icon, c.text, 18.dp)
        Text(title, c.text, ROW_SP, Modifier.weight(1f, fill = false), weight = FontWeight.Medium)
        Text(meta, c.textSecondary, META_SP, Modifier.weight(1f))
        Box(Modifier.size(AioaSize.touch), contentAlignment = Alignment.Center) { Icon("chevron-up", c.textSecondary, ICON.dp) }
    }
}

/** 托盘展开态的头 48 (动作都有 48 触区): "需要我 n" + 位置 + 全部逐条 › + 收起 ⌄; note 是 "仅本机" 这类次级字。 */
@Composable
fun TrayHead(count: Int, position: String, onAll: () -> Unit, onCollapse: () -> Unit, note: String = "", lit: Boolean = true) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().height(BusSize.trayHead).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("需要我", c.text, ROW_SP, weight = FontWeight.SemiBold)
        NeedCount(count, lit)
        if (note.isNotEmpty()) Text(note, c.textSecondary.copy(alpha = SECONDARY), META_SP)
        Spacer(Modifier.weight(1f))
        Box(Modifier.height(AioaSize.touch).pointerTap(onAll).padding(horizontal = 4.dp), contentAlignment = Alignment.Center) {
            Text("$position · 全部逐条 ›", c.textSecondary, META_SP)
        }
        Box(Modifier.size(AioaSize.touch).pointerTap(onCollapse), contentAlignment = Alignment.Center) { Icon("chevron-down", c.textSecondary, ICON.dp) }
    }
}

/** 逐条进度 8: 已处理段次级灰, 当前段白, 余下更淡 (S02)。 */
@Composable
fun TrayProgress(total: Int, index: Int, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier.fillMaxWidth().height(8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        repeat(total.coerceAtLeast(1)) { i ->
            val tone = when {
                i < index -> c.textSecondary.copy(alpha = SECONDARY)
                i == index -> c.text
                else -> c.border
            }
            Box(Modifier.weight(1f).height(3.dp).clip(CircleShape).background(tone))
        }
    }
}

/** 离线条 32: "离线 · 已缓存到 .. · [重连]"; busy 时重连处转圈 (S16)。 */
@Composable
fun OfflineStrip(text: String, onRetry: () -> Unit, modifier: Modifier = Modifier, busy: Boolean = false) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.control)
    val skin = if (Aioa.tokens.dark) Modifier.aioaSurface(AioaSurface.well, shape).clip(shape) else Modifier.clip(shape).background(c.surfaceAlt)
    Row(
        modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN).height(BusSize.offline).then(skin).padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon("wifi-off", c.textSecondary, 14.dp)
        Text(text, c.textSecondary, META_SP, Modifier.weight(1f))
        if (busy) Spinner(14.dp) else Text("重连", c.text, META_SP, Modifier.pointerTap(onRetry).padding(horizontal = 8.dp, vertical = 6.dp), weight = FontWeight.SemiBold)
    }
}

/** 空状态的点阵大字 (总线 "0", 需要我 "0"): 一句话 + 可选的一个动作 (S16)。 */
@Composable
fun BusEmpty(big: String, text: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(big, c.textSecondary, AppleType.LARGE_TITLE, weight = FontWeight.Light)
        Text(text, c.textSecondary, ROW_SP)
        action?.invoke()
    }
}
