package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 插件界面 1.13 的 Kit 件 (协议 ui-kit.ts, 与 Web ui/kit 同名): HX-UI-KT 0.4.1 没有 Metric / Meter / Kbd / Toolbar 这几个件, 这里用库里的
// Card, TickMeter, MiniSpark, CodeBlock, KitCopy, KitSegment, KitTagChip, Field 拼, 库发版后换成库件 (对应 HX-UI H4 的 Metric / Timeline / Toolbar)
private const val LABEL_SP = 12
private const val BODY_SP = 13
private const val VALUE_SP = 22
private const val PCT = 100f
private val KEY_SHAPE = RoundedCornerShape(HxUi.Radius.sm)
private val SPARK_H = 28.dp

/** 指标卡 (对齐 HX-UI Metric): 标签, 大号值 + 单位, 变化, 小走势, 一行说明; plain 时外面已是卡片, 不再套一层。 */
@Composable
fun KitMetric(label: String, value: String, modifier: Modifier = Modifier, unit: String? = null, delta: KitTag? = null, spark: List<Float> = emptyList(), hint: String? = null, tone: KitTone = KitTone.Default, plain: Boolean = true) {
    val c = Aioa.colors
    val body: @Composable ColumnScope.() -> Unit = {
        Text(label, c.textSecondary, LABEL_SP)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(value, tone.color(c.text), VALUE_SP, weight = FontWeight.SemiBold)
            unit?.let { Text(it, c.textSecondary, BODY_SP, Modifier.padding(bottom = 3.dp)) }
            delta?.let { Text(it.text, it.tone.color(c.textSecondary), LABEL_SP, Modifier.padding(start = 4.dp, bottom = 4.dp), FontWeight.Medium) }
        }
        if (spark.size > 1) MiniSpark(spark, tone.color(chartPalette().primary), Modifier.fillMaxWidth(), height = SPARK_H, plain = true)
        hint?.let { Text(it, c.textSecondary, LABEL_SP, maxLines = 2) }
    }
    if (plain) Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp), content = body)
    else Card(modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp), content = body) }
}

/** 计量条的一段。 */
data class KitMeterPart(val value: Float, val tone: KitTone = KitTone.Default, val label: String? = null)

/** 计量条 (对齐 HX-UI Progress, 刻度画法同 TickMeter): 0 到 max 的占用, 可分几段各带语气, 段名写在下面。 */
@Composable
fun KitMeter(value: Float, modifier: Modifier = Modifier, max: Float = PCT, label: String? = null, tone: KitTone = KitTone.Default, segments: List<KitMeterPart> = emptyList(), plain: Boolean = true) {
    val c = Aioa.colors
    val base = tone.takeIf { it != KitTone.Default }?.color(c.accent) ?: c.accent
    val top = max.takeIf { it > 0f } ?: PCT
    val parts = if (segments.isEmpty()) listOf(TickPart(value / top, base)) else segments.map { TickPart(it.value / top, it.tone.takeIf { t -> t != KitTone.Default }?.color(c.accent) ?: base, it.label.orEmpty()) }
    val used = if (segments.isEmpty()) value else segments.sumOf { it.value.toDouble() }.toFloat()
    val body: @Composable ColumnScope.() -> Unit = {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label.orEmpty(), c.textSecondary, LABEL_SP, Modifier.weight(1f))
            Text("${(used / top * PCT).toInt()}%", c.text, BODY_SP, weight = FontWeight.Medium)
        }
        TickMeter(parts)
        if (segments.any { it.label != null }) TickLegend(parts.filter { it.label.isNotEmpty() })
    }
    if (plain) Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp), content = body)
    else Card(modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp), content = body) }
}

/** 状态 (对齐 HX-UI Badge dot): 语气圆点 + 字, live 时圆点跳动, 可带一句说明。 */
@Composable
fun KitBadge(text: String, modifier: Modifier = Modifier, tone: KitTone = KitTone.Default, live: Boolean = false, hint: String? = null) {
    val c = Aioa.colors
    val dot = tone.takeIf { it != KitTone.Default }?.color(c.textSecondary) ?: c.textSecondary
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (live) LiveDot(dot) else Dot(dot)
        Text(text, c.text, BODY_SP, weight = FontWeight.Medium)
        hint?.let { Text(it, c.textSecondary, LABEL_SP) }
    }
}

/** 一组标签 (同 KitRow 的标签胶囊)。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitBadge(items: List<KitTag>, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items.forEach { KitTagChip(it, it.tone.takeIf { t -> t != KitTone.Default }?.color(c.textSecondary) ?: c.textSecondary) }
    }
}

/** 分段的一项; count 跟在字后面。 */
data class KitSegItem(val value: String, val label: String, val icon: String? = null, val count: String? = null)

/** 插件界面里的分段 (宿主件 KitSegment 的节点入口): 选了就回调, label 写在左边。KitSegment 不画图标, icon 暂不显示。 */
@Composable
fun KitSegmentView(items: List<KitSegItem>, value: String?, onChange: (String) -> Unit, modifier: Modifier = Modifier, label: String? = null) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        label?.let { Text(it, Aioa.colors.textSecondary, LABEL_SP) }
        KitSegment(items, items.firstOrNull { it.value == value }, { i -> i.count?.let { "${i.label} $it" } ?: i.label }, { onChange(it.value) })
    }
}

/** 快捷键 (对齐 HX-UI Kbd + KbdGroup): 一组键帽, 可带说明。 */
@Composable
fun KitKbd(keys: List<String>, modifier: Modifier = Modifier, label: String? = null) {
    val c = Aioa.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        label?.let { Text(it, c.textSecondary, LABEL_SP, Modifier.padding(end = 4.dp)) }
        keys.forEach { k -> Box(Modifier.raisedSkin(KEY_SHAPE).padding(horizontal = 6.dp, vertical = 2.dp)) { Text(k, c.text, LABEL_SP, weight = FontWeight.Medium) } }
    }
}

/** 代码块 (对齐 HX-UI agent CodeBlock): 等宽, 语言名, 标题, 超过 maxLines 收起可展开, 右上复制 (KitCopy)。 */
@Composable
fun KitCode(code: String, modifier: Modifier = Modifier, lang: String? = null, title: String? = null, maxLines: Int? = null, copy: Boolean = true) {
    val lines = remember(code) { code.trimEnd('\n').split('\n') }
    var all by rememberSaveable(code) { mutableStateOf(false) }
    val cut = maxLines != null && lines.size > maxLines && !all
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.fillMaxWidth()) {
            CodeBlock(if (cut) lines.take(maxLines).joinToString("\n") else code, Modifier.fillMaxWidth(), title = title, language = lang, lineNumbers = false)
            if (copy) KitCopy(code, Modifier.align(Alignment.TopEnd))
        }
        if (cut) HxButton("展开全部 ${lines.size} 行", { all = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
    }
}

private const val MASK = "••••••"

/** 一个可复制的值 (宿主件 KitCopy 的节点入口): 标签 + 只读等宽框 + 复制; mask 时框里打码, 复制的仍是原值。 */
@Composable
fun KitCopyView(label: String, value: String, modifier: Modifier = Modifier, mask: Boolean = false) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, Aioa.colors.textSecondary, LABEL_SP)
        if (!mask) KitCopy(value, field = true)
        else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CodeBlock(value.take(2) + MASK, Modifier.weight(1f), lineNumbers = false)
            KitCopy(value)
        }
    }
}

/** 工具条的搜索框: 回车提交。 */
data class KitSearch(val placeholder: String?, val value: String?, val onSubmit: (String) -> Unit)

/** 工具条 (对齐 HX-UI Toolbar): 搜索框占一行, 分段与动作在下一行, 动作靠右; 手机宽度放不下一行。 */
@Composable
fun KitToolbar(modifier: Modifier = Modifier, search: KitSearch? = null, segment: (@Composable () -> Unit)? = null, actions: (@Composable () -> Unit)? = null) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        search?.let { s ->
            var q by rememberSaveable(s.value) { mutableStateOf(s.value.orEmpty()) }
            Field(q, { q = it }, Modifier.fillMaxWidth(), placeholder = s.placeholder.orEmpty(), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { s.onSubmit(q) }))
        }
        if (segment != null || actions != null) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { segment?.invoke() }
            actions?.invoke()
        }
    }
}

// 并排列每列至少这么宽才横排 (手机竖屏 412 放不下两列, 平板与横屏放得下); 列距同 Web gap-4
private val COL_MIN = 280.dp
private val COL_GAP = 16.dp

/** 并排列能不能横排: cols 列加列距放得进 width。 */
fun kitColumnsFit(cols: Int, width: Dp): Boolean = cols > 1 && width >= COL_MIN * cols + COL_GAP * (cols - 1)

/** 并排列 (对齐 Web KitColumns): 宽度放得下 cols 列时等宽横排 (平板, 横屏), 放不下竖排 (同 Web 窄屏)。 */
@Composable
fun KitColumns(cols: Int, items: List<@Composable () -> Unit>, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        // 多于 cols 个时按 cols 一行折下去, 末行不足的留空格子 (同 grid)
        if (kitColumnsFit(cols, maxWidth)) Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(COL_GAP)) {
            items.chunked(cols).forEach { line ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(COL_GAP)) {
                    line.forEach { Column(Modifier.weight(1f)) { it() } }
                    repeat(cols - line.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        } else Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(if (cols > 2) 8.dp else 10.dp)) { items.forEach { it() } }
    }
}
