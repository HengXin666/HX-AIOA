package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// 就地编辑 (#535, docs/design/ui-spec/patterns/inline-edit.md), 对齐 Web ui/kit/inline-edit.tsx: 点名字就地变成输入框, 完成键 / ✓ / 失焦保存; 保存失败留在框里报原因

/** 名字类字段的长度上限, 与 Web KIT_NAME_MAX 同值。 */
const val KIT_NAME_MAX = 80
private const val DONE = "check"
private const val MARK = 18

/** 提交的结果: 取消 (空或没变), 报错 (校验不过), 保存 (去首尾空白后的值)。 */
sealed interface InlineCommit {
    data object Cancel : InlineCommit
    data class Error(val text: String) : InlineCommit
    data class Save(val value: String) : InlineCommit
}

/** 提交规则, 与 Web inlineCommit 同输入同结果: 没变 = 取消; 空 = 取消 (allowEmpty 的字段如群公告除外); 校验不过报原因。 */
fun inlineCommit(draft: String, value: String, validate: (String) -> String? = { null }, allowEmpty: Boolean = false): InlineCommit {
    val v = draft.trim()
    if (v == value.trim() || (v.isEmpty() && !allowEmpty)) return InlineCommit.Cancel
    return validate(v)?.let { InlineCommit.Error(it) } ?: InlineCommit.Save(v)
}

/** 怎么进入编辑: 点一下 (默认), 只由外面打开 (行本身点了要跳转, 改名从长按菜单进)。 */
enum class InlineOpen { Tap, None }

/**
 * 就地编辑: 显示态是一段字, 点了 (或 editing 由外面置 true) 原地换成 [Field]。
 * onSave 抛错 = 保存失败, 留在编辑里显示原因; editing 不给就自己管。
 */
@Composable
fun KitInlineEdit(
    value: String,
    onSave: suspend (String) -> Unit,
    modifier: Modifier = Modifier,
    editing: Boolean? = null,
    onEditingChange: (Boolean) -> Unit = {},
    open: InlineOpen = InlineOpen.Tap,
    validate: (String) -> String? = { null },
    allowEmpty: Boolean = false,
    singleLine: Boolean = true,
    placeholder: String = "",
    label: String = "",
    enabled: Boolean = true,
    sizeSp: Int = 15,
    color: Color = Aioa.colors.text,
) {
    var own by remember { mutableStateOf(false) }
    val on = (editing ?: own) && enabled
    val set: (Boolean) -> Unit = { if (editing == null) own = it else onEditingChange(it) }
    if (!on) {
        val tap = enabled && open == InlineOpen.Tap
        val shown = value.ifEmpty { placeholder }
        Text(shown, if (value.isEmpty()) Aioa.colors.textSecondary else color, sizeSp, if (tap) modifier.pointerTap { set(true) } else modifier, maxLines = if (singleLine) 1 else Int.MAX_VALUE)
        return
    }
    InlineField(value, onSave, { set(false) }, modifier, validate, allowEmpty, singleLine, placeholder, label)
}

@Composable
private fun InlineField(
    value: String,
    onSave: suspend (String) -> Unit,
    close: () -> Unit,
    modifier: Modifier,
    validate: (String) -> String?,
    allowEmpty: Boolean,
    singleLine: Boolean,
    placeholder: String,
    label: String,
) {
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    var draft by remember { mutableStateOf(value) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    val commit: () -> Unit = commit@{
        if (done || busy) return@commit
        when (val c = inlineCommit(draft, value, validate, allowEmpty)) {
            InlineCommit.Cancel -> { done = true; close() }
            is InlineCommit.Error -> error = c.text
            is InlineCommit.Save -> {
                busy = true
                scope.launch {
                    try {
                        onSave(c.value)
                        done = true
                        close()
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
    LaunchedEffect(Unit) { focus.requestFocus() }
    Field(
        draft,
        { draft = if (singleLine) it.take(KIT_NAME_MAX) else it; error = "" },
        modifier,
        label = label,
        placeholder = placeholder,
        error = error,
        singleLine = singleLine,
        minLines = if (singleLine) 1 else 4,
        enabled = !busy,
        keyboardOptions = KeyboardOptions(imeAction = if (singleLine) ImeAction.Done else ImeAction.Default),
        keyboardActions = KeyboardActions(onDone = { commit() }),
        end = { Icon(DONE, Aioa.colors.accent, MARK.dp, Modifier.size(MARK.dp).pointerTap(commit)) },
        inputModifier = Modifier.focusRequester(focus).onFocusChanged {
            if (focused && !it.isFocused && error.isEmpty()) commit()
            focused = it.isFocused
        },
    )
}

/** 新建时取名 (还没有名字可点): 同一套提交规则, 套 [TextDialog]; description 是框里一行说明, initial 是建议的默认名 (如新建 home 库)。改名不用它, 用 [KitInlineEdit]。 */
@Composable
fun KitNameDialog(
    open: Boolean,
    title: String,
    onSubmit: suspend (String) -> Unit,
    onDismiss: () -> Unit,
    placeholder: String = "",
    confirmLabel: String = "确定",
    validate: (String) -> String? = { null },
    description: String = "",
    initial: String = "",
) = TextDialog(open, title, initial, { draft ->
    when (val c = inlineCommit(draft, "", validate)) {
        InlineCommit.Cancel -> Unit
        is InlineCommit.Error -> error(c.text)
        is InlineCommit.Save -> onSubmit(c.value)
    }
}, onDismiss, placeholder = placeholder, confirmLabel = confirmLabel, extra = {
    if (description.isNotEmpty()) Text(description, Aioa.colors.textSecondary, 13, Modifier.padding(horizontal = 12.dp), maxLines = Int.MAX_VALUE)
})
