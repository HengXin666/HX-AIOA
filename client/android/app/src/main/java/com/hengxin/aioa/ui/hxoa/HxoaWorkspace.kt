package com.hengxin.aioa.ui.hxoa

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AlertDialog
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.ui.DialogAction
import com.hengxin.aioa.ui.DialogTitle
import kotlinx.coroutines.launch

// 工作区详情页 (#142) 已退役 (#216); 输入框对话框留给新建 home 库与网盘用

/** 输入一行字的对话框 (kit AlertDialog + Field, #230); submit 返回 null 表示成功, 否则是错误文字 (显示在输入框下)。 */
@Composable
internal fun InputDialog(title: String, initial: String, hint: String, onDismiss: () -> Unit, valid: (String) -> Boolean = { it.isNotBlank() }, submit: suspend (String) -> String?) {
    val scope = rememberCoroutineScope()
    var value by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { DialogTitle(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Field(value, { value = it; err = null }, Modifier.fillMaxWidth(), hint = hint, error = err.orEmpty())
            }
        },
        confirmButton = {
            DialogAction(if (busy) "处理中..." else "确定", enabled = !busy && valid(value.trim())) {
                busy = true
                scope.launch {
                    err = submit(value.trim())
                    busy = false
                }
            }
        },
        dismissButton = { DialogAction("取消", enabled = !busy, onClick = onDismiss) },
    )
}
