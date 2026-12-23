package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// 从 SettingMenus.kt 搬来 (#1107 仓内划界)
private const val CHECK = "check"

// 从 SettingMenus.kt 搬来 (#1107 仓内划界)
private val MARK = 16.dp

// 从 SettingMenus.kt 搬来 (#1107 仓内划界)
private val TEXT_CARD = 360.dp

// 从 SettingMenus.kt 搬来 (#1107 仓内划界)
/** 菜单里的单选 / 多选项: 选中的右边打勾 (主色), 没选的留同宽空位, 字不跳。 */
@Composable
fun CheckItem(label: String, checked: Boolean, onClick: () -> Unit, hint: String = "", enabled: Boolean = true, icon: String? = null) =
    GlassMenuItem(label, onClick, icon = icon, hint = hint, enabled = enabled, trailing = {
        // 勾选弹出 / 收起 (motion.md 2 芯片选中)
        Box(Modifier.size(MARK)) { AnimatedVisibility(checked, enter = kitPopIn(), exit = kitPopOut()) { Icon(CHECK, Aioa.colors.accent, MARK) } }
    })

// 从 SettingMenus.kt 搬来 (#1107 仓内划界)
/**
 * 单字段对话框 (改名, 新建这类): 标题, 一个 [Field], 可选的附加行, 取消 + 主键平分一行。
 * onConfirm 抛错时留在框里显示原因, 成功后调 onDismiss; 提交中返回键与点外面都不关, 平时等于取消。
 */
@Composable
fun TextDialog(
    open: Boolean,
    title: String,
    initial: String,
    onConfirm: suspend (String) -> Unit,
    onDismiss: () -> Unit,
    label: String = "",
    placeholder: String = "",
    confirmLabel: String = "保存",
    // 标题下的一行说明 (同 Web KitOverlay description)
    description: String = "",
    // 空着也能提交 (可选理由这类)
    allowEmpty: Boolean = false,
    extra: @Composable ColumnScope.() -> Unit = {},
) {
    if (!open) return
    val scope = rememberCoroutineScope()
    var text by remember(initial) { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val submit: () -> Unit = {
        busy = true
        error = ""
        scope.launch {
            try {
                onConfirm(text.trim())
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
    GlassDialog({ if (!busy) onDismiss() }, Modifier.widthIn(max = TEXT_CARD), dismissible = !busy) {
        TextDialogBody(title, text, { text = it; error = "" }, onDismiss, submit, label, placeholder, confirmLabel, error, busy, description, allowEmpty, extra)
    }
}

// 从 SettingMenus.kt 搬来 (#1107 仓内划界)
/** [TextDialog] 卡里的内容; 截图测试 (Dialog 窗口画不进场景) 直接摆它。 */
@Composable
fun TextDialogBody(
    title: String,
    text: String,
    onText: (String) -> Unit,
    onCancel: () -> Unit,
    onSubmit: () -> Unit,
    label: String = "",
    placeholder: String = "",
    confirmLabel: String = "保存",
    error: String = "",
    busy: Boolean = false,
    description: String = "",
    allowEmpty: Boolean = false,
    extra: @Composable ColumnScope.() -> Unit = {},
) {
    // 附加行多是 KitRow (自带 16 边距), 只再缩 4 与输入框左缘对齐; 附加的非行内容自己补 16
    val edge = Modifier.padding(horizontal = DIALOG_PAD)
    Column(Modifier.fillMaxWidth().padding(vertical = DIALOG_PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(title, Aioa.colors.text, 17, edge, weight = FontWeight.SemiBold)
        if (description.isNotEmpty()) Paragraph(description, Aioa.colors.textSecondary, 13, modifier = edge)
        Field(text, onText, edge, label = label, placeholder = placeholder, error = error, enabled = !busy)
        Column(Modifier.fillMaxWidth().padding(horizontal = 4.dp)) { extra() }
        Row(edge.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton(CANCEL, onCancel, Modifier.weight(1f), variant = HxButtonVariant.Secondary, enabled = !busy)
            HxButton(confirmLabel, onSubmit, Modifier.weight(1f), enabled = allowEmpty || text.isNotBlank(), loading = busy)
        }
    }
}

// 从 SettingMenus.kt 搬来 (#1107 仓内划界)
private val DIALOG_PAD = 20.dp
