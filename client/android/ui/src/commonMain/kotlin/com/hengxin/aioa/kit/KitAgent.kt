package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// Agent 一眼看全的件 (#612), 对齐 Web client/web/src/ui/kit/agent.tsx 同名件: 卡片, 分组头, 时间线, 文件片, 需要你看, 自上次查看以来
private const val SMALL_SP = 12
private const val NAME_SP = 15
private const val LINE_SP = 13
private val ICON = 14.dp
private val STRIPE = 3.dp
private val STRIPE_GAP = 10.dp
private val TICK_H = 12.dp
private val TICK_W = 3.dp
private val WHEN_W = 64.dp
const val KIT_PEEK = 6

/** 卡片里的一行: label 前缀 (检查点里是阶段小标), text 正文, note 灰色补充, end 右侧 (时刻或说明)。 */
@Immutable
data class KitLine(val text: String, val label: String? = null, val note: String? = null, val tone: KitTone = KitTone.Default, val end: String? = null)

/** 时间线的一条。 */
@Immutable
data class KitRailItem(val id: String, val time: String, val text: String, val label: String? = null, val tone: KitTone = KitTone.Muted, val note: String? = null, val fresh: Boolean = false)

/** 需要你看的一条; onOpen 给了整行可点 (去处理)。 */
// arrow 为假时不画 › (点了只处理, 不去别处, list-row.md)
class KitAttnRow(val id: String, val who: String, val what: String, val text: String, val tone: KitTone = KitTone.Warning, val time: String? = null, val onOpen: (() -> Unit)? = null, val arrow: Boolean = true)

/** 检查点在等人 (warning / danger, 如 block): 图标换成暂停, 不是打勾。 */
private fun waits(t: KitTone) = t == KitTone.Warning || t == KitTone.Danger

/** 一行; chip 时前缀画成标签 (圆点 + 描边, 与行尾标签同一种), expand 时点一下看全文。 */
@Composable
private fun LineView(icon: String, l: KitLine, chip: Boolean = false, expand: Boolean = false) {
    val c = Aioa.colors
    val color = if (l.tone == KitTone.Default) c.text else l.tone.color(c.text)
    var full by rememberSaveable(l.text) { mutableStateOf(false) }
    val tap = if (expand) Modifier.pointerTap { full = !full } else Modifier
    Row(Modifier.fillMaxWidth().then(tap), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(icon, if (l.tone == KitTone.Default) c.textSecondary else color, ICON, Modifier.padding(top = 2.dp))
        val tag = if (l.tone == KitTone.Default) KitTone.Muted else l.tone
        l.label?.let { if (chip) KitTagChip(KitTag(it, tag), tag.color(c.textSecondary)) else Text(it, c.textSecondary, SMALL_SP) }
        Text(l.text + (l.note?.let { " · $it" } ?: ""), color, SMALL_SP, Modifier.weight(1f), maxLines = if (full) Int.MAX_VALUE else if (chip || expand) 2 else 1)
        l.end?.let { Text(it, c.textSecondary, SMALL_SP) }
    }
}

/** 计划一行: "第 i+1 步 标题", 右侧 i/n, 下面细进度条; 做完时只写标题。 */
@Composable
private fun PlanLine(i: Int, n: Int, step: String) {
    val c = Aioa.colors
    val done = minOf(i, n)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon("list-checks", c.textSecondary, ICON)
            Text(if (done < n) "第 ${done + 1} 步 $step" else step, c.text, SMALL_SP, Modifier.weight(1f))
            Text("$done/$n", c.textSecondary, SMALL_SP, weight = FontWeight.Medium)
        }
        ProgressBar(if (n > 0) done.toFloat() / n else 0f, c.success)
    }
}

/** 一张 Agent 卡: 色条 (series 为 null 不画, 同 Web 不给 series; 回合卡任何排法都不画 (#808), 进度卡只在 QQ 排法画, #797), 卡顶引用 quote (卡是一条回复时被回复的那条), 名字 + 状态词 + 新变化 (+ 卡头右侧的外链, head), 常驻正文 body, 计划, 检查点, 正在做, 最后错误, 小事实, 右下动作, 收起的详情 (点 fold 展开)。 */
@Composable
fun KitAgentCard(
    title: String,
    state: KitTag,
    modifier: Modifier = Modifier,
    prefix: String? = null,
    fresh: KitTag? = null,
    series: Int? = 0,
    plan: Triple<Int, Int, String>? = null,
    ckpt: KitLine? = null,
    now: KitLine? = null,
    err: KitLine? = null,
    facts: List<KitFact> = emptyList(),
    actions: (@Composable () -> Unit)? = null,
    fold: String? = null,
    detail: (@Composable ColumnScope.() -> Unit)? = null,
    head: (@Composable () -> Unit)? = null,
    body: (@Composable ColumnScope.() -> Unit)? = null,
    quote: (@Composable () -> Unit)? = null,
) {
    val c = Aioa.colors
    var open by rememberSaveable(title, prefix) { mutableStateOf(false) }
    val stripe = series?.let { c.series(it) }
    Card(modifier) {
        // 色条画在背后, 高度跟内容走; 不用 IntrinsicSize 量高 (图片的固有高度比画出来的高, 卡底会多出一截空白)
        Row(
            if (stripe == null) Modifier.fillMaxWidth() else Modifier.fillMaxWidth().drawBehind { drawRoundRect(stripe, size = Size(STRIPE.toPx(), size.height), cornerRadius = CornerRadius(STRIPE.toPx() / 2)) }.padding(start = STRIPE + STRIPE_GAP),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                quote?.invoke()
                val name: @Composable (Modifier, Int) -> Unit = { m, lines ->
                    Row(m, verticalAlignment = Alignment.CenterVertically) {
                        prefix?.let { Text(it, c.textSecondary, NAME_SP) }
                        Text(title, c.text, NAME_SP, weight = FontWeight.SemiBold, maxLines = lines)
                    }
                }
                val tags: @Composable () -> Unit = {
                    KitTagChip(state, state.tone.color(c.textSecondary))
                    fresh?.let { KitTagChip(it, it.tone.color(c.accent)) }
                }
                if (head == null) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        name(Modifier.weight(1f, fill = false), 1)
                        tags()
                    }
                } else {
                    // 卡头有外链 (进度卡) 时手机宽度放不下一行: 名字独占一行 (至多两行), 下一行 状态标签 + 右侧外链
                    name(Modifier, 2)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        tags()
                        Spacer(Modifier.weight(1f))
                        head()
                    }
                }
                body?.let { Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp), content = it) }
                plan?.let { (i, n, step) -> PlanLine(i, n, step) }
                ckpt?.let { LineView(if (waits(it.tone)) "circle-pause" else "circle-check", it, chip = true) }
                now?.let { LineView(if (it.label != null) "clock" else "terminal", it) }
                err?.let { LineView("alert-triangle", it, expand = true) }
                if (facts.isNotEmpty()) KitFacts(facts)
                actions?.let { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { it() } }
                if (fold != null && detail != null) {
                    Row(Modifier.pointerTap { open = !open }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon(if (open) "chevron-up" else "chevron-down", c.textSecondary, ICON)
                        Text(fold, c.textSecondary, SMALL_SP)
                    }
                    if (open) Column(verticalArrangement = Arrangement.spacedBy(10.dp), content = detail)
                }
            }
        }
    }
}

/** 分组头: 图标, 组名, 标签, 一条细线, 计数; 下面是这一组的内容, 不套卡片。 */
@Composable
fun KitGroup(title: String, modifier: Modifier = Modifier, icon: String? = null, badge: KitTag? = null, count: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            icon?.let { Icon(it, c.textSecondary, 16.dp) }
            Text(title, c.text, LINE_SP, weight = FontWeight.SemiBold)
            badge?.let { KitTagChip(it, it.tone.color(c.textSecondary)) }
            Box(Modifier.weight(1f).height(1.dp).background(c.border))
            count?.let { Text(it, c.textSecondary, SMALL_SP) }
        }
        content()
    }
}

/** 还有 n 条 / 收起: 时间线与文件片共用。 */
@Composable
private fun More(open: Boolean, label: String, onToggle: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.pointerTap(onToggle), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(if (open) "chevron-up" else "chevron-down", c.textSecondary, ICON)
        Text(if (open) "收起" else label, c.textSecondary, SMALL_SP)
    }
}

/** 时间线: 一条一行 (时刻, 类别色条, 类别, 内容, 补充), 上次查看后的标 "新"; 默认露前 peek 条。 */
@Composable
fun KitRail(items: List<KitRailItem>, modifier: Modifier = Modifier, peek: Int = KIT_PEEK, empty: String? = null) {
    val c = Aioa.colors
    var open by rememberSaveable(items.firstOrNull()?.id) { mutableStateOf(false) }
    if (items.isEmpty()) return Text(empty ?: "还没有记录", c.textSecondary, SMALL_SP, modifier)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        (if (open) items else items.take(peek)).forEach { x ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(x.time, c.textSecondary, SMALL_SP, Modifier.width(WHEN_W))
                Box(Modifier.size(TICK_W, TICK_H).clip(CircleShape).background(x.tone.color(c.textSecondary)))
                x.label?.let { Text(it, c.textSecondary, SMALL_SP) }
                Text(x.text, c.text, SMALL_SP, Modifier.weight(1f), weight = if (x.fresh) FontWeight.Medium else FontWeight.Normal)
                x.note?.let { Text(it, c.textSecondary, SMALL_SP) }
                if (x.fresh) KitTagChip(KitTag("新", KitTone.Primary), KitTone.Primary.color())
            }
        }
        if (items.size > peek) More(open, "还有 ${items.size - peek} 条") { open = !open }
    }
}

/** 只读的一排小片: path 时目录灰, 文件名在前; 超过 peek 个折成 +n。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitChipList(items: List<String>, modifier: Modifier = Modifier, title: String? = null, path: Boolean = false, peek: Int = KIT_PEEK) {
    val c = Aioa.colors
    var open by rememberSaveable(items.size, title) { mutableStateOf(false) }
    if (items.isEmpty()) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        title?.let { Text("$it ${items.size}", c.textSecondary, SMALL_SP) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            (if (open) items else items.take(peek)).forEach { f ->
                val k = if (path) f.lastIndexOf('/') else -1
                Row(Modifier.clip(CircleShape).background(c.surfaceAlt).padding(horizontal = 8.dp, vertical = 2.dp)) {
                    if (k > 0) Text(f.substring(0, k + 1), c.textSecondary, SMALL_SP)
                    Text(f.substring(k + 1), c.text, SMALL_SP)
                }
            }
            if (items.size > peek) {
                Text(if (open) "收起" else "+${items.size - peek}", c.textSecondary, SMALL_SP, Modifier.clip(CircleShape).border(1.dp, c.border, CircleShape).pointerTap { open = !open }.padding(horizontal = 8.dp, vertical = 2.dp))
            }
        }
    }
}

/** 需要你看: 一块 (行直接贴在块里, 不再套一层板), 每条一行 KitRow (谁, 原文在次行, 什么事是语义色圆点标签, 右侧多久); 没有就不画。 */
@Composable
fun KitAttention(rows: List<KitAttnRow>, modifier: Modifier = Modifier, title: String = "需要你看") {
    if (rows.isEmpty()) return
    KitBlock(title, modifier, icon = "bell-ring", count = rows.size, flush = true) {
        rows.forEach { r ->
            KitRow(r.who, r.text, status = r.time.orEmpty(), tags = listOf(KitTag(r.what, r.tone)), onClick = r.onOpen, end = r.onOpen?.takeIf { r.arrow }?.let { { MetaChevron() } })
        }
    }
}

/** 自上次查看以来: 一条横排, 计数有数才着色, 来自谁, 右侧动作; 没有变化时一句 quiet。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitDigest(title: String, items: List<KitFact>, modifier: Modifier = Modifier, quiet: String? = null, note: String? = null, action: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    Card(modifier) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon("eye", c.textSecondary, ICON)
            Text(title, c.textSecondary, SMALL_SP)
            if (items.isEmpty()) Text(quiet ?: "没有新变化", c.textSecondary, SMALL_SP)
            items.forEach { Text("${it.value} ${it.label}", it.tone.color(c.text), SMALL_SP, weight = FontWeight.Medium) }
            note?.let { Text(it, c.textSecondary, SMALL_SP) }
            action?.invoke()
        }
    }
}
