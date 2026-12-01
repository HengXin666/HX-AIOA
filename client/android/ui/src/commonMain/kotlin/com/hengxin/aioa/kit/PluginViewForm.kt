package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue

// 插件表单 -> KitForm; 字段值与提交规则在 PvFmt
private val FIELD_TYPES = mapOf(
    "number" to KitFieldType.Number, "select" to KitFieldType.Select, "switch" to KitFieldType.Switch,
    "phone" to KitFieldType.Phone, "code" to KitFieldType.Code, "textarea" to KitFieldType.TextArea,
)

private fun kitField(f: PvField) = KitField(f.name, f.label, FIELD_TYPES[f.type] ?: KitFieldType.Text, f.placeholder, f.options.map { it.value to it.label }, f.hint)

/** 表单: 动作带上全部字段值; auto 为真时改一个字段就用第一个动作提交 (如间隔选择)。 */
@Composable
internal fun PvForm(n: PvNode.Form) {
    val host = LocalPvHost.current
    var values by remember(n.id) { mutableStateOf(PvFmt.formInit(n.fields)) }
    val fields = remember(n.fields) { n.fields.map(::kitField) }
    KitForm(fields, values, { name, x ->
        values = values + (name to x)
        if (n.auto) n.actions.firstOrNull()?.let { host.act(it, PvFmt.formOut(n.fields, values)) {} }
    }) {
        if (!n.auto) n.actions.forEach { a -> KitButtonView(pvButton(a, host) { PvFmt.formOut(n.fields, values) }) }
    }
}
