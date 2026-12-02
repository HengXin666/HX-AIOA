package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text as M3Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaColors

// 亮暗分界: 背景亮度低于它按暗色画
private const val DARK_LUMA = 0.5f

/** 与 App 的 Shell.kt materialScheme 同一映射, 让这里的 M3 件和手机上一个样子。 */
private fun appScheme(c: AioaColors): ColorScheme {
    val dark = c.background.luminance() < DARK_LUMA
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = c.accent, onPrimary = c.onAccent, background = c.background, onBackground = c.text,
        surface = c.background, onSurface = c.text, surfaceVariant = c.surface, onSurfaceVariant = c.textSecondary,
        surfaceContainer = c.surface, surfaceContainerHigh = c.surfaceAlt, outline = c.textSecondary, outlineVariant = c.border, error = c.danger,
    )
}

@Composable
private fun M3(content: @Composable () -> Unit) = MaterialTheme(colorScheme = appScheme(Aioa.colors)) { content() }

@Composable
fun M3Buttons() = M3 {
    Sample("TextButton", 120, m3 = true) { TextButton({}) { M3Text("取消") } }
    Sample("Button", 5, m3 = true) { Button({}) { M3Text("保存") } }
    Sample("OutlinedButton", 1, m3 = true) { OutlinedButton({}) { M3Text("编辑") } }
}

@Composable
fun M3Chip() = M3 {
    var on by remember { mutableStateOf(true) }
    Sample("FilterChip", 3, m3 = true) { FilterChip(on, { on = !on }, { M3Text("仅未读") }) }
}

@Composable
fun M3Toggles() = M3 {
    var a by remember { mutableStateOf(true) }
    var b by remember { mutableStateOf(true) }
    Sample("Switch", 6, m3 = true) { Switch(a, { a = it }) }
    Sample("Checkbox", 1, m3 = true) { Checkbox(b, { b = it }) }
}

@Composable
fun M3Inputs() = Shelf("输入框", "OutlinedTextField 32 处是 M3; 另有 7 处 BasicTextField 自己画的; 组件库的输入件只在 KitForm 里") {
    M3 {
        var t by remember { mutableStateOf("") }
        Sample("OutlinedTextField", 32, m3 = true) {
            OutlinedTextField(t, { t = it }, Modifier.width(260.dp), label = { M3Text("群名") }, singleLine = true)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun M3Overlays() = M3 {
    var dialog by remember { mutableStateOf(false) }
    var sheet by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var date by remember { mutableStateOf(false) }
    Sample("AlertDialog", 49, m3 = true) {
        TextButton({ dialog = true }) { M3Text(OPEN_LABEL) }
        if (dialog) AlertDialog({ dialog = false }, { TextButton({ dialog = false }) { M3Text("确定") } },
            dismissButton = { TextButton({ dialog = false }) { M3Text("取消") } }, title = { M3Text("退出群聊?") }, text = { M3Text("退出后不再收到消息") })
    }
    Sample("ModalBottomSheet", 22, m3 = true) {
        TextButton({ sheet = true }) { M3Text(OPEN_LABEL) }
        if (sheet) ModalBottomSheet({ sheet = false }) {
            Column(Modifier.padding(16.dp)) { M3Text("群设置"); HorizontalDivider(); M3Text("免打扰"); M3Text("置顶") }
        }
    }
    Sample("DropdownMenu", 5, m3 = true) {
        Box {
            TextButton({ menu = true }) { M3Text(OPEN_LABEL) }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ M3Text("复制") }, { menu = false })
                DropdownMenuItem({ M3Text("删除") }, { menu = false })
            }
        }
    }
    Sample("DatePickerDialog", 1, m3 = true) {
        TextButton({ date = true }) { M3Text(OPEN_LABEL) }
        if (date) {
            val st = rememberDatePickerState()
            DatePickerDialog({ date = false }, { TextButton({ date = false }) { M3Text("确定") } }) { DatePicker(st) }
        }
    }
}

@Composable
fun M3Progress() = M3 {
    Sample("LinearProgressIndicator", 2, m3 = true) { LinearProgressIndicator({ 0.5f }, Modifier.width(140.dp)) }
    Sample("CircularProgressIndicator", 2, m3 = true) { CircularProgressIndicator() }
}
