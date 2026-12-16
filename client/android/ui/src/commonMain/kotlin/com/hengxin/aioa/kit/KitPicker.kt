// 选择器 (#535, docs/design/ui-spec/patterns/picker.md), 与 Web kit 同名: KitSegment 是 2 到 5 个互斥选项且总有一个选中 (切换视图或一个值), KitChips 是一排筛选标签 (单选可回到 "全部", 或多选)。
package com.hengxin.aioa.kit

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val SEG_PAD = 3.dp
private val SEG_GAP = 2.dp
private val SEG_RADIUS = 12.dp
private val SEG_ITEM_RADIUS = 9.dp
private val SEG_ITEM_H = 32.dp
private val SEG_ITEM_PAD = 12.dp
private const val SEG_SP = 13
private const val SEG_TRACK = 0.08f
private val CHIP_GAP = 8.dp

/**
 * 分段 (panel.css .liuli-seg): 底板 onGlass 8%, 选中项 primaryContainer + onPrimaryContainer, 切换 140ms。
 * selected 为空时一项都不亮 (数据还没到); 点已选中的项不回调; fill 时各项平分整行。
 */
@Composable
fun <T> KitSegment(items: List<T>, selected: T?, label: (T) -> String, onPick: (T) -> Unit, modifier: Modifier = Modifier, fill: Boolean = false) {
    val c = Aioa.colors
    Row(
        (if (fill) modifier.fillMaxWidth() else modifier).clip(RoundedCornerShape(SEG_RADIUS)).background(c.text.copy(alpha = SEG_TRACK)).padding(SEG_PAD),
        horizontalArrangement = Arrangement.spacedBy(SEG_GAP),
    ) {
        items.forEach { item ->
            val on = item == selected
            val spec = liuliSpec(tween<Color>(LiuliMotion.FAST_MS, easing = LiuliMotion.cssEase))
            val bg by animateColorAsState(if (on) c.primaryContainer else c.primaryContainer.copy(alpha = 0f), spec, label = "seg")
            // 没选中的用正文色: 浅色下次要色压在淡底上对比度不够 (#723 评审)
            val fg by animateColorAsState(if (on) c.onPrimaryContainer else c.text, spec, label = "segText")
            Box(
                (if (fill) Modifier.weight(1f) else Modifier).height(SEG_ITEM_H).clip(RoundedCornerShape(SEG_ITEM_RADIUS)).background(bg)
                    .liuliPress { if (!on) onPick(item) }.padding(horizontal = SEG_ITEM_PAD),
                contentAlignment = Alignment.Center,
            ) { Text(label(item), fg, SEG_SP, weight = if (on) FontWeight.Medium else FontWeight.Normal) }
        }
    }
}

/**
 * 一排筛选标签 (对齐 HX-UI ChipGroup), 放不下横向滚动; wrap 时换行 (表单里的单选, 选项要一眼看全)。单选 / 多选由调用方的 isOn 与 onPick 决定;
 * all 不为空时最前面是 "全部" (默认在一个都没选时亮, 点了 onAll); count 有值时跟在字后面; lead 给字前自带颜色的小件 (品牌头像)。
 */
@Composable
fun <T> KitChips(
    items: List<T>,
    isOn: (T) -> Boolean,
    label: (T) -> String,
    onPick: (T) -> Unit,
    modifier: Modifier = Modifier,
    all: String? = null,
    allOn: Boolean = items.none(isOn),
    onAll: () -> Unit = {},
    count: (T) -> Int? = { null },
    icon: (T) -> String? = { null },
    wrap: Boolean = false,
    lead: (T) -> (@Composable () -> Unit)? = { null },
) {
    val chips: @Composable () -> Unit = {
        if (all != null) Chip(all, allOn, onAll)
        items.forEach { item -> Chip(count(item)?.let { "${label(item)} $it" } ?: label(item), isOn(item), icon(item), lead = lead(item)) { onPick(item) } }
    }
    if (wrap) FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(CHIP_GAP), verticalArrangement = Arrangement.spacedBy(CHIP_GAP)) { chips() }
    else Row(modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(CHIP_GAP), verticalAlignment = Alignment.CenterVertically) { chips() }
}
