// 对齐 HX-UI ConfirmDialog (title / description / confirmLabel / cancelLabel / tone, onConfirm 可异步): 二次确认, 提交中不能关, 失败留在框里显示原因
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private const val CANCEL = "取消"
private const val FAILED = "操作失败"

/** 与 HX-UI ConfirmDialog 的 tone 同名: Destructive 用于停止, 删除这类结束进程或不能撤销的操作, 主按钮变红。 */
enum class ConfirmTone { Default, Destructive }

/**
 * 确认对话框: open 为真时弹出; onConfirm 成功后调 onDismiss 关掉, 抛错则留在框里显示原因 (可重试);
 * 提交中按钮停用, 点外面与返回键都不关。
 */
@Composable
fun ConfirmDialog(
    open: Boolean,
    title: String,
    onConfirm: suspend () -> Unit,
    onDismiss: () -> Unit,
    description: String = "",
    confirmLabel: String = "确定",
    cancelLabel: String = CANCEL,
    tone: ConfirmTone = ConfirmTone.Default,
) {
    if (!open) return
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    Dialog(onDismissRequest = { if (!busy) onDismiss() }, properties = DialogProperties(dismissOnBackPress = !busy, dismissOnClickOutside = !busy)) {
        ConfirmCard(title, description, confirmLabel, cancelLabel, tone, busy, error, onCancel = onDismiss) {
            busy = true
            error = ""
            scope.launch {
                try {
                    onConfirm()
                    onDismiss()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = e.message ?: FAILED
                } finally {
                    busy = false
                }
            }
        }
    }
}

/** 对话框里的那张卡 (单独拿出来给画廊与截图测试用, 不带弹层)。 */
@Composable
internal fun ConfirmCard(
    title: String,
    description: String,
    confirmLabel: String,
    cancelLabel: String,
    tone: ConfirmTone,
    busy: Boolean,
    error: String,
    onCancel: () -> Unit,
    onConfirm: () -> Unit,
) {
    val shape = RoundedCornerShape(AioaShape.dialog)
    // 琉璃浮层 (liuli.css §7, acrylic-high 0.94): 对话框在另一个窗口, 主窗口的模糊取不到, 只铺叠色; 字色按身后算
    WithLiuli(LiuliRecipes.float, shape, blurBehind = false) { skin, engine ->
    val c = Aioa.colors
    Column(
        Modifier.widthIn(max = 360.dp).fillMaxWidth().then(if (engine) skin else Modifier.clip(shape).background(c.popover)).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(title, c.text, 17, weight = FontWeight.SemiBold, maxLines = 2)
        if (description.isNotEmpty()) Paragraph(description, c.textSecondary, 15)
        if (error.isNotEmpty()) Paragraph(error, c.danger, 13)
        // 两个按钮平分一行, 确认在右; 提交中确认键保留文字并转圈
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton(cancelLabel, onCancel, Modifier.weight(1f), variant = HxButtonVariant.Secondary, enabled = !busy)
            HxButton(
                confirmLabel,
                onConfirm,
                Modifier.weight(1f),
                variant = if (tone == ConfirmTone.Destructive) HxButtonVariant.Destructive else HxButtonVariant.Default,
                loading = busy,
            )
        }
    }
    }
}

/** 给画廊用: 不弹层直接画那张卡。 */
@Composable
fun ConfirmDialogPreview(title: String, description: String, confirmLabel: String, tone: ConfirmTone, error: String = "") =
    ConfirmCard(title, description, confirmLabel, CANCEL, tone, busy = false, error = error, onCancel = {}, onConfirm = {})
