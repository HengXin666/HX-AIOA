package com.hengxin.aioa.ui.mmb

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.PillButton
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Sparkline
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import java.util.Locale

private const val OFF_ALPHA = 0.55f
private const val PERCENT = 100
private const val SEP = " · "

/** 一个监控项: 名称, 分类, 当前最低价, 较上次的涨跌, 历史最低, 目标, 商城与店铺, 最低那条的标题, 走势; 点开列出报价与操作。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MmbItem(
    row: MmbRow,
    fetching: Boolean,
    expanded: Boolean,
    onToggle: () -> Unit,
    onOn: (Boolean) -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onOffer: (String) -> Unit,
) {
    val c = Aioa.colors
    val w = row.watch
    val s = row.snap
    val best = s?.best
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(Aioa.metrics.radius)).background(c.background).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        // 只有摘要部分点了展开 / 收起, 展开后的按钮与报价各管各的
        Column(Modifier.fillMaxWidth().pressable(onToggle).alpha(if (w.on) 1f else OFF_ALPHA), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(w.title, c.text, 15, Modifier.widthIn(max = 260.dp), FontWeight.SemiBold)
                Mmb.catLabel(w.cat)?.let { SoftTag(it, c.textSecondary) }
                Badges(row, fetching)
            }
            Row(verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) {
                    Text(best?.let { Mmb.yuan(it.p) } ?: "--", if (row.hit) c.success else c.text, 24, weight = FontWeight.SemiBold)
                    Change(row)
                }
                val pts = s?.hist.orEmpty().map { it.second.toFloat() }
                if (pts.size > 1) Sparkline(pts, Modifier.width(96.dp).height(32.dp).padding(bottom = 4.dp))
            }
            val facts = listOfNotNull(
                s?.low?.let { low -> "历史最低 ${Mmb.yuan(low)}" + (s.lowAt?.let { " (${day(it)})" }.orEmpty()) },
                w.target?.let { "目标 ${Mmb.yuan(it)}" },
            )
            if (facts.isNotEmpty()) Text(facts.joinToString(SEP), c.textSecondary, 12)
            best?.let { b ->
                Text(listOfNotNull(b.mall, b.shop).joinToString(SEP), c.text, 13)
                Text(b.title, c.textSecondary, 12)
            }
            s?.takeIf { it.state == Mmb.STATE_ERROR }?.err?.let { Text(it, c.danger, 12, maxLines = 2) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(s?.let { "采于 ${Mmb.agoText(it.at, rememberNow(ROW_TICK))}" } ?: "还没采过", c.textSecondary, 11, Modifier.weight(1f))
                Icon(if (expanded) "chevron-up" else "chevron-down", c.textSecondary, 14.dp)
            }
        }
        if (expanded) Detail(row, onOn, onEdit, onDelete, onOffer)
    }
}

private const val ROW_TICK = 30_000L

@Composable
private fun Badges(row: MmbRow, fetching: Boolean) {
    val c = Aioa.colors
    if (row.hit) SoftTag("到价", c.success)
    if (fetching) SoftTag("采集中", c.accent)
    when (row.snap?.state) {
        Mmb.STATE_NO_MATCH -> SoftTag("没搜到", c.warning)
        Mmb.STATE_ERROR -> SoftTag("出错", c.danger)
    }
    if (!row.watch.on) SoftTag("已停用", c.textSecondary)
}

/** 较上一次最低: 降用成功色, 涨用危险色, 没变或没有可比的不显示。 */
@Composable
private fun Change(row: MmbRow) {
    val c = Aioa.colors
    val p = row.price ?: return
    val before = row.snap?.prev ?: return
    if (p == before) return Text("与上次持平", c.textSecondary, 12)
    val down = p < before
    val pct = if (before > 0) String.format(Locale.ROOT, "%.1f", kotlin.math.abs(row.dropRatio) * PERCENT) + "%" else ""
    Text("${if (down) "↓" else "↑"} ${Mmb.yuan(kotlin.math.abs(before - p))} $pct", if (down) c.success else c.danger, 12, weight = FontWeight.Medium)
}

/** 展开: 筛选条件, 至多 5 条报价 (点开跳商城), 启用开关, 编辑, 删除。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Detail(row: MmbRow, onOn: (Boolean) -> Unit, onEdit: () -> Unit, onDelete: () -> Unit, onOffer: (String) -> Unit) {
    val c = Aioa.colors
    val w = row.watch
    val range = if (w.min != null || w.max != null) "价格 ${w.min?.let(Mmb::yuan) ?: "不限"} - ${w.max?.let(Mmb::yuan) ?: "不限"}" else null
    val rule = listOfNotNull(
        "搜索 \"${w.kw}\"",
        range,
        w.must.takeIf { it.isNotEmpty() }?.let { "必含 ${it.joinToString(" ")}" },
        w.not.takeIf { it.isNotEmpty() }?.let { "排除 ${it.joinToString(" ")}" },
    ).joinToString(SEP)
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Paragraph(rule, c.textSecondary, 12)
        val offers = row.snap?.offers.orEmpty().take(Mmb.MAX_OFFERS)
        if (offers.isEmpty()) Text("这一轮没有报价", c.textSecondary, 12)
        offers.forEach { o -> Offer(o, onOffer) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                FlatSwitch(w.on) { onOn(it) }
                Spacer(Modifier.width(6.dp))
                Text(if (w.on) "监控中" else "已停用", c.text, 13)
            }
            PillButton("编辑", ButtonStyle.Plain, onClick = onEdit)
            PillButton("删除", ButtonStyle.Danger, onClick = onDelete)
        }
    }
}

@Composable
private fun Offer(o: MmbOffer, onOffer: (String) -> Unit) {
    val c = Aioa.colors
    val url = o.url
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(Aioa.metrics.radius)).background(c.surface)
            .pressable(url?.let { { onOffer(it) } }).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(Mmb.yuan(o.p), c.text, 14, Modifier.widthIn(min = 72.dp), FontWeight.SemiBold)
        Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
            Text(listOfNotNull(o.mall, o.shop).joinToString(SEP), c.text, 12)
            Text(o.title, c.textSecondary, 12, maxLines = 2)
        }
        if (url != null) Icon("external-link", c.textSecondary, 14.dp)
    }
}
