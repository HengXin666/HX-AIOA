package com.hengxin.aioa.ui.hxoa

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import kotlinx.coroutines.launch

// 工作区详情页 (#142) 已退役 (#216); 输入框对话框留给新建 home 库与网盘用

/** 输入一行字的对话框; submit 返回 null 表示成功, 否则是错误文字。 */
@Composable
internal fun InputDialog(title: String, initial: String, hint: String, onDismiss: () -> Unit, valid: (String) -> Boolean = { it.isNotBlank() }, submit: suspend (String) -> String?) {
    val scope = rememberCoroutineScope()
    var value by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { androidx.compose.material3.Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value, { value = it; err = null }, supportingText = { androidx.compose.material3.Text(hint) }, singleLine = true)
                err?.let { androidx.compose.material3.Text(it, fontSize = 12.sp, color = Aioa.colors.danger) }
            }
        },
        confirmButton = {
            TextButton({
                busy = true
                scope.launch {
                    err = submit(value.trim())
                    busy = false
                }
            }, enabled = !busy && valid(value.trim())) { androidx.compose.material3.Text(if (busy) "处理中..." else "确定") }
        },
        dismissButton = { TextButton(onDismiss, enabled = !busy) { androidx.compose.material3.Text("取消") } },
    )
}
