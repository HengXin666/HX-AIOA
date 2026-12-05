package com.hengxin.aioa.ui.ctx

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.TextDialog

/** 一条规则的弹层: 动作与消息类型用菜单, 其余每个字段一行显示当前值, 点开单字段对话框; 改动即时写回草稿, 页头保存才提交; 删除这条要二次确认。 */
@Composable
internal fun RuleSheet(no: Int, r: RuleDraft, onChange: (RuleDraft) -> Unit, onDelete: () -> Unit, close: () -> Unit) {
    var editing by remember { mutableStateOf<KitField?>(null) }
    var dropping by remember { mutableStateOf(false) }
    val values = r.values()
    val fields = r.fields()
    Sheet(close) {
        SheetHeader("规则 $no · ${actionLabel(r.action)}")
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 18.dp)) {
            fields.filter { it.type == KitFieldType.Select }.forEach { f ->
                MenuRow(f.label, f.options.firstOrNull { it.first == values[f.name] }?.second.orEmpty()) { shut ->
                    f.options.forEach { (v, label) -> CheckItem(label, values[f.name] == v, { onChange(r.set(f.name, v)); shut() }) }
                }
            }
            val kinds = fields.filter { it.type == KitFieldType.Switch }
            if (kinds.isNotEmpty()) MenuRow("消息类型", kinds.filter { values[it.name] == true }.joinToString(", ") { it.label }.ifEmpty { "不限" }) { _ ->
                kinds.forEach { f -> CheckItem(f.label, values[f.name] == true, { onChange(r.set(f.name, values[f.name] != true)) }) }
            }
            fields.filter { it.type == KitFieldType.Text }.forEach { f ->
                val v = values[f.name]?.toString().orEmpty()
                MetaRow(f.label, status = v.ifEmpty { f.placeholder.orEmpty() }, statusColor = if (v.isEmpty()) Aioa.colors.textTertiary else Aioa.colors.textSecondary, end = { MetaChevron() }, onClick = { editing = f })
            }
            r.problem()?.let { KitNotice(it, KitTone.Warning) }
            MetaRow("删除这条规则", titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = { dropping = true })
        }
    }
    ConfirmDialog(
        dropping, "删除这条规则", { onDelete() }, { dropping = false },
        description = "规则 $no 从这个过滤器里去掉, 页头保存后生效。", confirmLabel = "删除", tone = ConfirmTone.Destructive,
    )
    editing?.let { f ->
        TextDialog(true, f.label, values[f.name]?.toString().orEmpty(), { onChange(r.set(f.name, it.trim())) }, { editing = null }, label = f.label, placeholder = f.placeholder.orEmpty())
    }
}
