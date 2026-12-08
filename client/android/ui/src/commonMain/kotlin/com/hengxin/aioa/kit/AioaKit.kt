package com.hengxin.aioa.kit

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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// AIOA Kit 第一批件 (#214), 名字与 protocol/src/v1/ui-kit.ts 一致; 只拼 ListGroup / HomeRow / StatTile 等现有件与令牌
internal const val KIT_ICON_OPEN = "chevron-up"
internal const val KIT_ICON_CLOSED = "chevron-down"
private const val DIM_ALPHA = 0.55f
private const val FACT_SP = 12
private const val BODY_SP = 13
private val CHEVRON = 14.dp
private val INDENT = 16.dp
private val STAT_MIN = 96.dp
// 卡内左右内边距与 HomeRow 的行内边距同为 16: 块标题, 折叠内容与列表行的字落在同一条竖线上
private val INSET = 16.dp

@Composable
private fun Chevron(open: Boolean) = Icon(if (open) KIT_ICON_OPEN else KIT_ICON_CLOSED, Aioa.colors.textSecondary, CHEVRON)

/** 区域卡片: 标题行 (图标, 标题, 计数, 右上动作) + 内容; 没标题时只有内容。 */
@Composable
fun KitBlock(
    title: String?,
    modifier: Modifier = Modifier,
    icon: String? = null,
    count: Int = 0,
    action: String = "",
    onAction: () -> Unit = {},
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
        Column(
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
        HomeRow(title, if (open) "" else summary.orEmpty(), onClick = { open = !open }, end = { Chevron(open) })
        if (open) Column(
            Modifier.fillMaxWidth().padding(start = INSET, end = INSET, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            content = content,
        )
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
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                tabs.forEach { t -> Chip(listOfNotNull(t.title, t.badge).joinToString(" "), t.id == cur) { onSelect(t.id) } }
            }
            trailing?.invoke(this)
        }
        content(cur)
    }
}

/** 一排数字格: 数字中性色, 语义色只点在说明前的圆点上。 */
@Composable
fun KitStats(items: List<KitStat>, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth()) {
        AdaptiveGrid(items, minCell = STAT_MIN, maxCols = items.size.coerceAtLeast(1)) { s ->
            StatTile(null, s.value, s.label, Modifier.fillMaxWidth(), dot = s.tone.takeIf { it != KitTone.Default }?.color())
        }
    }
}

/** 横排小事实: "标签 值", 换行排开。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitFacts(items: List<KitFact>, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        items.forEach { f ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(f.label, c.textSecondary, FACT_SP)
                Text(f.value, f.tone.color(c.text), FACT_SP)
            }
        }
    }
}

/** 列表行的容器 (圆角描边与行间分隔由 KitRow 的 divider 给)。 */
@Composable
fun KitRowGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = ListGroup(modifier, content)

/**
 * 列表行: 名称, 次行, facts (次行下的横排小字), 右侧当前值与标签; open 非空表示可点开 (画箭头), detail 是点开后的内容。
 * 走势, 链接, 开关, 操作都放 detail 里, 不常驻。
 */
@Composable
fun KitRow(
    title: String,
    sub: String = "",
    modifier: Modifier = Modifier,
    divider: Boolean = false,
    indent: Int = 0,
    dim: Boolean = false,
    value: String? = null,
    valueTone: KitTone = KitTone.Default,
    tags: List<KitTag> = emptyList(),
    facts: List<KitFact> = emptyList(),
    lead: (@Composable () -> Unit)? = null,
    open: Boolean? = null,
    onClick: (() -> Unit)? = null,
    subLines: Int = 2,
    detail: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val c = Aioa.colors
    Box(modifier.padding(start = INDENT * indent).alpha(if (dim) DIM_ALPHA else 1f)) {
        HomeRow(
            title, sub, divider = divider, lead = lead, onClick = onClick, subLines = subLines,
            end = {
                if (value != null || open != null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    value?.let { Text(it, valueTone.color(), 15, weight = FontWeight.SemiBold) }
                    open?.let { Chevron(it) }
                }
                if (tags.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { tags.forEach { t -> KitTagChip(t, t.tone.color(c.textSecondary)) } }
            },
            subContent = if (facts.isNotEmpty()) ({ KitFacts(facts) }) else null,
            extra = if (open == true && detail != null) detail else null,
        )
    }
}

/** 分组树: 每个顶层组一张卡, 组头是一行 (汇总在次行), 子组与叶子缩进接在同一张卡里; 展开状态由调用方记。 */
@Composable
fun KitTree(nodes: List<KitNode>, open: Set<String>, onToggle: (String) -> Unit, modifier: Modifier = Modifier, leaf: @Composable (String, Int) -> Unit) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        nodes.forEach { g -> KitRowGroup { TreeGroup(g, 0, true, open, onToggle, leaf) } }
    }
}

@Composable
private fun TreeGroup(g: KitNode, indent: Int, first: Boolean, open: Set<String>, flip: (String) -> Unit, leaf: @Composable (String, Int) -> Unit) {
    val on = g.id in open
    KitRow(g.title, divider = !first, indent = indent, tags = g.tags, facts = g.facts, open = on, onClick = { flip(g.id) })
    if (!on) return
    g.children.forEach { TreeGroup(it, indent + 1, false, open, flip, leaf) }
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
    ListGroup(modifier) {
        Row(Modifier.fillMaxWidth().padding(INSET), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(glyph, color, 16.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                title?.let { Text(it, color, 14, weight = FontWeight.SemiBold) }
                Paragraph(text, c.text, BODY_SP)
                action?.invoke()
            }
        }
    }
}

/** 卡片内空态: 一个图标加一句话。 */
@Composable
fun KitQuiet(text: String, modifier: Modifier = Modifier, icon: String = "inbox", tone: KitTone = KitTone.Muted) {
    val color = tone.color(Aioa.colors.textSecondary)
    Row(modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(icon, Aioa.colors.textSecondary, 16.dp)
        Paragraph(text, color, BODY_SP)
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

/** 一个标签; live 时前面一个跳动的圆点。 */
@Composable
fun KitTagChip(t: KitTag, color: Color) {
    if (!t.live) return SoftTag(t.text, color)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        LiveDot(color, 6.dp)
        SoftTag(t.text, color)
    }
}
