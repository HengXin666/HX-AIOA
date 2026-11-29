package com.hengxin.aioa.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.text.AnnotatedString
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Text

/** 长按菜单的一项 (#167, 对齐 Web 右键)。 */
data class LongItem(val label: String, val danger: Boolean = false, val onClick: () -> Unit)

/** 长按弹出的菜单: content 拿到 open, 交给行的 onLongClick; 菜单贴着这一行弹出。 */
@Composable
fun LongMenuBox(items: () -> List<LongItem>, content: @Composable (open: () -> Unit) -> Unit) {
    val c = Aioa.colors
    var shown by remember { mutableStateOf(false) }
    Box {
        content { shown = true }
        DropdownMenu(shown, { shown = false }) {
            if (shown) items().forEach { item ->
                DropdownMenuItem(text = { Text(item.label, if (item.danger) c.danger else c.text, 14) }, onClick = {
                    shown = false
                    item.onClick()
                })
            }
        }
    }
}

/** 复制并 Toast 提示 */
fun copyTo(context: Context, clip: ClipboardManager, text: String, what: String) {
    clip.setText(AnnotatedString(text))
    Toast.makeText(context, "已复制$what", Toast.LENGTH_SHORT).show()
}

/** 用浏览器打开链接 */
fun openUrl(context: Context, url: String) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}
