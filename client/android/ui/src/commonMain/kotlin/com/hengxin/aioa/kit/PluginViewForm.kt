package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

private val QUICK_H = 48.dp
private const val QUICK_SP = 16

/** 快速添加栏 (1.8, #1160, 照 NextTodo): 胶囊输入框, 键盘的完成键用第一个动作提交, 成功后清空接着加; 不画标签与按钮。 */
@Composable
private fun PvQuickForm(n: PvNode.Form) {
    val host = LocalPvHost.current
    val c = Aioa.colors
    val f = n.fields.first()
    val a = n.actions.first()
    var text by remember(n.id) { mutableStateOf("") }
    var busy by remember(n.id) { mutableStateOf(false) }
    val send = {
        val t = text.trim()
        if (t.isNotEmpty() && !busy) {
            busy = true
            host.act(a, mapOf(f.name to t)) { ok -> busy = false; if (ok) text = "" }
        }
    }
    Box(
        Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = QUICK_H).clip(RoundedCornerShape(QUICK_H / 2)).background(c.surface).padding(horizontal = 20.dp).semantics { contentDescription = f.label },
        contentAlignment = Alignment.CenterStart,
    ) {
        if (text.isEmpty()) Text(f.placeholder ?: f.label, c.textSecondary, QUICK_SP)
        BasicTextField(
            text,
            { text = it },
            Modifier.fillMaxWidth(),
            enabled = !busy,
            textStyle = TextStyle(color = c.text, fontSize = QUICK_SP.sp),
            cursorBrush = SolidColor(c.accent),
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { send() }),
        )
    }
}

/** 表单: 动作带上全部字段值; auto 为真时改一个字段就用第一个动作提交 (如间隔选择), 打字的字段停顿后才提交 (搜索框)。 */
@Composable
internal fun PvForm(n: PvNode.Form) {
    if (n.quick && n.fields.size == 1) return PvQuickForm(n)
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
