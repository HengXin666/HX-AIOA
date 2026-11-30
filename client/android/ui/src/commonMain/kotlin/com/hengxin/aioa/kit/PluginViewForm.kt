package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val FIELD_SHAPE = RoundedCornerShape(HxUi.Radius.sm)
private val FIELD_MAX = 260.dp
private val AREA_MAX = 520.dp
private const val AREA_LINES = 5
private val NUMERIC = setOf("number", "phone", "code")

/** 动作按钮 (HxButton): 写了 confirm 先在原地确认一次 (共享组件库里没有对话框); 执行中禁用; 列表行里用小号。 */
@Composable
internal fun PvButton(a: PvAction, small: Boolean = false, form: (() -> Map<String, Any>)? = null) {
    val host = LocalPvHost.current
    var busy by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    val variant = when (a.tone) {
        "danger" -> HxButtonVariant.Destructive
        "primary" -> HxButtonVariant.Default
        else -> HxButtonVariant.Secondary
    }
    val size = if (small) HxButtonSize.Sm else HxButtonSize.Default
    val run = {
        busy = true
        asking = false
        host.act(a, form?.invoke()) { busy = false }
    }
    if (asking && a.confirm != null) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(a.confirm, Aioa.colors.text, 13, maxLines = 3)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("取消", { asking = false }, variant = HxButtonVariant.Secondary, size = size)
                HxButton(a.label, { run() }, variant = variant, size = size, enabled = !busy)
            }
        }
    } else HxButton(a.label, { if (a.confirm != null) asking = true else run() }, variant = variant, size = size, enabled = !busy)
}

@Composable
private fun PvInput(f: PvField, v: Any, set: (Any) -> Unit) {
    val c = Aioa.colors
    when (f.type) {
        PV_SWITCH -> FlatSwitch(v == true) { set(it) }
        PV_SELECT -> Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            f.options.forEach { o -> Chip(o.label, v.toString() == o.value) { set(o.value) } }
        }
        else -> BasicTextField(
            v.toString(),
            { set(it) },
            Modifier.widthIn(min = 120.dp, max = if (f.type == PV_TEXTAREA) AREA_MAX else FIELD_MAX).clip(FIELD_SHAPE).background(c.surfaceAlt).padding(horizontal = 12.dp, vertical = 8.dp),
            textStyle = TextStyle(color = c.text, fontSize = 14.sp),
            cursorBrush = SolidColor(c.accent),
            singleLine = f.type != PV_TEXTAREA,
            minLines = if (f.type == PV_TEXTAREA) AREA_LINES else 1,
            maxLines = if (f.type == PV_TEXTAREA) AREA_LINES * 2 else 1,
            keyboardOptions = KeyboardOptions(keyboardType = if (f.type in NUMERIC) KeyboardType.Number else KeyboardType.Text),
            decorationBox = { inner -> if (v.toString().isEmpty()) Text(f.placeholder ?: f.label, c.textSecondary, 14) else Unit; inner() },
        )
    }
}

/** 表单: 字段换行排开, 动作带上全部字段值; auto 为真时改一个字段就用第一个动作提交 (如间隔选择)。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PvForm(n: PvNode.Form) {
    val host = LocalPvHost.current
    var values by remember(n.id) { mutableStateOf(PvFmt.formInit(n.fields)) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        n.fields.forEach { f ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(f.label, Aioa.colors.textSecondary, 12)
                PvInput(f, values[f.name] ?: "") { x ->
                    values = values + (f.name to x)
                    if (n.auto) n.actions.firstOrNull()?.let { host.act(it, PvFmt.formOut(n.fields, values)) {} }
                }
                f.hint?.let { Text(it, Aioa.colors.textSecondary, 11, maxLines = 2) }
            }
        }
        if (!n.auto) n.actions.forEach { a -> PvButton(a) { PvFmt.formOut(n.fields, values) } }
    }
}
