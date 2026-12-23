package com.hengxin.aioa.kit

import androidx.compose.ui.layout.layout

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp

// AIOA Kit 第一批件 (#214), 名字与 protocol/src/v1/ui-kit.ts 一致; 只拼 ListGroup / KitRow / StatTile 等现有件与令牌; KitRow 在 KitRow.kt
internal const val KIT_ICON_OPEN = "chevron-up"
internal const val KIT_ICON_CLOSED = "chevron-down"
private const val FACT_SP = 12
private const val BODY_SP = 13
private val STAT_MIN = 96.dp
// 卡内左右内边距与 HomeRow 的行内边距同为 16: 块标题, 折叠内容与列表行的字落在同一条竖线上
private val INSET = 16.dp
private val TAG_DOT = 6.dp

/** 区域卡片: 标题行 (图标, 标题, 计数, 右上动作) + 内容; 没标题时只有内容。flush: 内容是一串 KitRow, 直接贴着块的左右边 (不再套一层板, 行自带内边距)。 */
@Composable
fun KitBlock(
    title: String?,
    modifier: Modifier = Modifier,
    icon: String? = null,
    count: Int = 0,
    action: String = "",
    onAction: () -> Unit = {},
    flush: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Aioa.colors
    ListGroup(modifier) {
        title?.let { t ->
            Row(
                Modifier.fillMaxWidth().padding(start = INSET, end = INSET, top = 12.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    icon?.let { Icon(it, c.textSecondary, 16.dp) }
                    Text(t, c.text, 15, Modifier.weight(1f, fill = false), FontWeight.SemiBold)
                    if (count > 0) CountChip(count)
                }
                if (action.isNotEmpty()) Text(action, c.textSecondary, BODY_SP, Modifier.pointerTap(onAction))
            }
        }
        if (flush) Column(Modifier.fillMaxWidth().padding(top = if (title == null) 4.dp else 0.dp, bottom = 4.dp), content = content)
        else Column(
            Modifier.fillMaxWidth().padding(start = INSET, end = INSET, top = if (title == null) 12.dp else 0.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            content = content,
        )
    }
}

/** 折叠段: 收起只露标题与摘要一行, 点开看全部; 展开状态按标题记。 */
@Composable
fun KitFold(title: String, summary: String? = null, modifier: Modifier = Modifier, initiallyOpen: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    var open by rememberSaveable(title) { mutableStateOf(initiallyOpen) }
    ListGroup(modifier) {
        KitRow(title, if (open) "" else summary.orEmpty(), open = open, onClick = { open = !open })
        // 展开 / 收起: 高度 smooth + 淡入淡出 (motion.md 2 卡片展开); 箭头在 KitRow 里 snappy 转
        AnimatedVisibility(open, enter = hxExpandIn(), exit = hxShrinkOut()) {
            Column(
                Modifier.fillMaxWidth().padding(start = INSET, end = INSET, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                content = content,
            )
        }
    }
}

/** 页内标签页: 一排选择片 (可横滑), 下面画选中页; 选中哪页由调用方记。trailing 与选择片同一行靠右 (如筛选)。 */
@Composable
fun KitTabs(
    tabs: List<KitTab>,
    selected: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable ColumnScope.(String) -> Unit,
) {
    val cur = tabs.firstOrNull { it.id == selected }?.id ?: tabs.firstOrNull()?.id ?: return
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                tabs.forEach { t -> Chip(listOfNotNull(t.title, t.badge).joinToString(" "), t.id == cur) { onSelect(t.id) } }
            }
            trailing?.invoke(this)
        }
        // 换页: 内容 crossfade, 不滑 (标签平级, 不暗示方向); 高度 smooth
        val still = LocalReduceMotion.current
        AnimatedContent(
            cur,
            Modifier.fillMaxWidth(),
            transitionSpec = {
                (if (still) EnterTransition.None togetherWith ExitTransition.None else hxCrossfade()) using
                    SizeTransform(clip = false) { _, _ -> HxMotion.smooth(IntSize.VisibilityThreshold) }
            },
            label = "kitTabs",
        ) { id -> Column(Modifier.fillMaxWidth().gapAboveIfAny(TABS_GAP), verticalArrangement = Arrangement.spacedBy(TABS_GAP)) { content(id) } }
    }
}

private val TABS_GAP = 10.dp

/** 页签与内容之间的间距只在内容非空时留 (空内容时与不包 AnimatedContent 一样高)。 */
private fun Modifier.gapAboveIfAny(gap: androidx.compose.ui.unit.Dp): Modifier = layout { m, c ->
    val p = m.measure(c)
    val top = if (p.height > 0) gap.roundToPx() else 0
    layout(p.width, p.height + top) { p.place(0, top) }
}

/** 一排数字格: 数字中性色, 语义色只点在说明前的圆点上。 */
@Composable
fun KitStats(items: List<KitStat>, modifier: Modifier = Modifier) {
    androidx.compose.foundation.layout.BoxWithConstraints(modifier.fillMaxWidth()) {
        // 一行放不下时按行数均分 (4 格放成 2 + 2, 不留 3 + 1 的孤格)
        val n = items.size.coerceAtLeast(1)
        val gap = Aioa.metrics.gap
        val fit = ((maxWidth + gap) / (STAT_MIN + gap)).toInt().coerceIn(1, n)
        val rows = (n + fit - 1) / fit
        AdaptiveGrid(items, minCell = STAT_MIN, maxCols = (n + rows - 1) / rows) { s ->
            StatTile(null, s.value, s.label, Modifier.fillMaxWidth(), dot = s.tone.takeIf { it != KitTone.Default }?.color())
        }
    }
}

/** 横排小事实: "标签 值", 换行排开; 标签为空时只画值 (如 "读额度")。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitFacts(items: List<KitFact>, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        items.forEach { f ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (f.label.isNotEmpty()) Text(f.label, c.textSecondary, FACT_SP)
                Text(f.value, f.tone.textColor(c.text), FACT_SP)
            }
        }
    }
}

/** 分组树: 每个顶层组一张卡, 组头是一行 (汇总在次行), 子组与叶子缩进接在同一张卡里; 展开状态由调用方记。 */
@Composable
fun KitTree(nodes: List<KitNode>, open: Set<String>, onToggle: (String) -> Unit, modifier: Modifier = Modifier, leaf: @Composable (String, Int) -> Unit) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        // 顶层组是一屏的卡片列表: 首次出现错峰升起 (hxAppear 只播一次, 刷新不重播)
        nodes.forEachIndexed { i, g -> key(g.id) { KitRowGroup(Modifier.hxAppear(i)) { TreeGroup(g, 0, open, onToggle, leaf) } } }
    }
}

@Composable
private fun TreeGroup(g: KitNode, indent: Int, open: Set<String>, flip: (String) -> Unit, leaf: @Composable (String, Int) -> Unit) {
    val on = g.id in open
    KitRow(g.title, indent = indent, tags = g.tags, facts = g.facts, open = on, onClick = { flip(g.id) })
    if (!on) return
    g.children.forEach { TreeGroup(it, indent + 1, open, flip, leaf) }
    g.leaves.forEach { leaf(it, indent + 1) }
}

/** 提示条: 中性卡片, 语义色只在图标与标题上; action 放在文字下面。 */
@Composable
fun KitNotice(text: String, tone: KitTone, modifier: Modifier = Modifier, title: String? = null, icon: String? = null, action: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    val color = tone.color(c.accent)
    val glyph = icon ?: when (tone) {
        KitTone.Danger, KitTone.Warning -> "alert-triangle"
        KitTone.Success -> "circle-check"
        else -> "bell"
    }
    // 出现: 淡入 + 从下 6dp smooth 升起, 只播一次
    ListGroup(modifier.hxAppear(drop = HxMotion.SMALL_DROP)) {
        Row(Modifier.fillMaxWidth().padding(INSET), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(glyph, color, 16.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                title?.let { Text(it, tone.textColor(c.accent), 14, weight = FontWeight.SemiBold) }
                Paragraph(text, c.text, BODY_SP)
                action?.invoke()
            }
        }
    }
}

/** 第 i / n 项的进度: 圆点 (live 时跳动) + 文字 + 细进度条。 */
@Composable
fun KitSteps(i: Int, n: Int, modifier: Modifier = Modifier, label: String? = null, tone: KitTone = KitTone.Primary, live: Boolean = false) {
    val c = Aioa.colors
    val dot: Color = tone.color(c.accent)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (live) LiveDot(dot, 6.dp) else Dot(dot)
            Spacer(Modifier.width(6.dp))
            Text("第 $i / $n 项", c.text, BODY_SP, weight = FontWeight.Medium)
            label?.let { Spacer(Modifier.width(8.dp)); Text(it, c.textSecondary, BODY_SP, Modifier.weight(1f)) }
        }
        ProgressBar(if (n > 0) i.toFloat() / n else 0f)
    }
}

/** 一个标签 (#600, 同 Web KitRow 的 badges, 即 HX-UI Badge 描边 + 圆点): 中性描边胶囊, 正文色字, 语义色只在圆点上; live 时圆点跳动。 */
@Composable
fun KitTagChip(t: KitTag, color: Color) {
    val c = Aioa.colors
    Row(
        Modifier.border(1.dp, c.border, CircleShape).padding(horizontal = 8.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (t.live) LiveDot(color, TAG_DOT) else Box(Modifier.size(TAG_DOT).clip(CircleShape).background(color))
        Text(t.text, c.text, 12, weight = FontWeight.Medium)
    }
}
