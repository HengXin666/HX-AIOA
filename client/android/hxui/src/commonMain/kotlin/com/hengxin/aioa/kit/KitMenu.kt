// 长按与右键菜单 (#535, docs/design/ui-spec/patterns/context-menu.md): 与 Web KitMenu 同名同义, 一种对象一份菜单项 (数据), 长按与行尾 ⋯ 打开同一份
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue

/** 菜单的一项; sep 为真时是分组线 (其余字段不用), 藏掉的项不画, 落在头尾或连着的分组线也不画。 */
@Immutable
data class KitMenuItem(
    val label: String = "",
    val icon: String? = null,
    val danger: Boolean = false,
    val enabled: Boolean = true,
    val hidden: Boolean = false,
    // 不为空时画成打勾项, 真表示当前选中
    val checked: Boolean? = null,
    val sep: Boolean = false,
    val onClick: () -> Unit = {},
) {
    companion object {
        val Sep = KitMenuItem(sep = true)
    }
}

/** 去掉藏起的项与多余的分组线 (两端同规则, Web KitMenuItems)。 */
fun kitMenuShown(items: List<KitMenuItem>): List<KitMenuItem> {
    val kept = items.filter { !it.hidden }
    return kept.filterIndexed { i, it -> !it.sep || (i > 0 && i < kept.size - 1 && !kept[i + 1].sep) }
}

/** 受控菜单: 放在锚点同一个父布局里, 贴着锚点弹出; 选了一项先关再执行。 */
@Composable
fun KitMenu(expanded: Boolean, onDismiss: () -> Unit, items: List<KitMenuItem>, alignEnd: Boolean = false) {
    // 收起动画 (GlassMenu: 缩到 0.95 + 淡出) 期间还画关之前的那些项, 不先变成空卡
    val kept = remember { arrayOf(items) }
    if (expanded) kept[0] = items
    GlassMenu(expanded, onDismiss, alignEnd = alignEnd) {
        kitMenuShown(kept[0]).forEach { item ->
            val pick = { onDismiss(); item.onClick() }
            when {
                item.sep -> GlassMenuDivider()
                item.checked != null -> CheckItem(item.label, item.checked, pick, enabled = item.enabled, icon = item.icon)
                else -> GlassMenuItem(item.label, pick, icon = item.icon, danger = item.danger, enabled = item.enabled)
            }
        }
    }
}

/** 长按菜单外框: content 拿到 open, 交给行的 onLongClick (和行尾 ⋯); 菜单贴着这一行弹出, 条目在打开时才算。 */
@Composable
fun KitMenuBox(items: () -> List<KitMenuItem>, alignEnd: Boolean = false, content: @Composable (open: () -> Unit) -> Unit) {
    var shown by remember { mutableStateOf(false) }
    Box {
        content { shown = true }
        KitMenu(shown, { shown = false }, if (shown) items() else emptyList(), alignEnd)
    }
}
