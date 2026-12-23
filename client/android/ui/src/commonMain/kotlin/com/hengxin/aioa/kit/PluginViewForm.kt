package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.hengxin.hxui.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 插件表单 -> KitForm; 字段值与提交规则在 PvFmt
private val FIELD_TYPES = mapOf(
    "number" to KitFieldType.Number, "select" to KitFieldType.Select, "switch" to KitFieldType.Switch,
    "phone" to KitFieldType.Phone, "code" to KitFieldType.Code, "textarea" to KitFieldType.TextArea,
)

// 自动提交时打字的字段停顿多久才提交, 与协议 VIEW_AUTO_DEBOUNCE_MS 同值 (#932)
private const val AUTO_DEBOUNCE_MS = 400L
private val TYPED_FIELDS = setOf("text", "textarea")

private fun kitField(f: PvField) = KitField(f.name, f.label, FIELD_TYPES[f.type] ?: KitFieldType.Text, f.placeholder, f.options.map { it.value to it.label }, f.hint)

/** 表单: 动作带上全部字段值; auto 为真时改一个字段就用第一个动作提交 (如间隔选择), 打字的字段停顿后才提交 (搜索框)。 */
@Composable
internal fun PvForm(n: PvNode.Form) {
    val host = LocalPvHost.current
    var values by remember(n.id) { mutableStateOf(PvFmt.formInit(n.fields)) }
    val fields = remember(n.fields) { n.fields.map(::kitField) }
    val scope = rememberCoroutineScope()
    var pending by remember(n.id) { mutableStateOf<Job?>(null) }
    KitForm(fields, values, { name, x ->
        values = values + (name to x)
        val a = n.actions.firstOrNull()
        if (n.auto && a != null) {
            pending?.cancel()
            val typed = n.fields.firstOrNull { it.name == name }?.type in TYPED_FIELDS
            if (typed) pending = scope.launch { delay(AUTO_DEBOUNCE_MS); host.act(a, PvFmt.formOut(n.fields, values)) {} }
            else host.act(a, PvFmt.formOut(n.fields, values)) {}
        }
    }) {
        if (!n.auto) n.actions.forEach { a -> KitButtonView(pvButton(a, host) { PvFmt.formOut(n.fields, values) }) }
    }
}
