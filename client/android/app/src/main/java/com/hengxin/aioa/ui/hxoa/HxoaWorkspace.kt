package com.hengxin.aioa.ui.hxoa

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.Text
import kotlinx.coroutines.launch
import org.json.JSONObject

private val MONO = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, lineHeight = 17.sp)
// 与 hxoa 的身份名规则一致
private val LABEL_RE = Regex("^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$")

/** 一次要确认的操作: 标题, 说明, 按钮字, 动作。 */
private class Ask(val title: String, val text: String, val confirm: String, val run: suspend () -> Unit)

/** 工作区详情: 开关, 改名, 关联 home 库, 删除; 连接令牌 (复制连接提示, 合并, 删除, 新建)。all 是同一台 hxoa 的全部工作区, server 是它的版本。 */
@Composable
internal fun WorkspacePage(api: HxoaApi, conn: String, ws: HxoaWs, all: List<HxoaWs>, server: String, onBack: () -> Unit, onChanged: () -> Unit) {
    val c = Aioa.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var err by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<Ask?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var newToken by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf<Pair<String, String>?>(null) }
    fun act(f: suspend () -> Unit) {
        if (busy) return
        busy = true
        err = null
        scope.launch {
            runCatching { f() }.onSuccess { onChanged() }.onFailure { err = it.message }
            busy = false
        }
    }
    fun patch(k: String, v: Any) = act { api.patchWorkspace(conn, ws.id, JSONObject().put(k, v)) }
    val tokenById = all.flatMap { it.tokens }.associateBy { it.id }
    FullPage(onBack, ws.name, ws.path, "trash-2" to {
        ask = Ask("删除工作区 ${ws.name}?", "目录本身不动; 它的 ${ws.tokens.size} 个连接令牌立刻失效。", "删除") { api.deleteWorkspace(conn, ws.id); onBack() }
    }) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 12.dp)) {
            err?.let { Text(it, c.danger, 12, Modifier.padding(top = 12.dp)) }
            SectionTitle("设置")
            ListGroup {
                HomeRow("允许执行命令", "关掉后 AI 只能读写文件", end = { FlatSwitch(ws.exec, !busy) { patch("exec", it) } })
                HomeRow("并行编辑 (workers)", if (ws.git) "每个连接在自己的 git 工作树和分支里改" else "需要工作区是 git 仓库", divider = true,
                    end = { FlatSwitch(ws.workers, !busy && (ws.git || ws.workers)) { patch("workers", it) } })
                HomeRow("改名", trail = ws.name, divider = true, onClick = { renaming = true })
            }
            SectionTitle("home 库")
            ListGroup { HomeRowFor(ws, all, server, busy) { patch("home", it) } }
            SectionTitle("连接令牌", ws.tokens.size)
            ListGroup {
                ws.tokens.forEachIndexed { i, t ->
                    TokenRow(t, ws.workers, busy, i > 0, t.home?.let { tokenById[it] } != null,
                        onCopy = { act { copyText(context, api.prompt(conn, t.id)); Toast.makeText(context, "已复制 ${t.label} 的连接提示", Toast.LENGTH_SHORT).show() } },
                        onMerge = { ask = Ask("合并 ${t.label} 的分支?", "把 ${t.branch ?: "它的分支"} 合进工作区当前分支; 有冲突会自动撤销。", "合并") { shown = "合并结果" to api.merge(conn, t.id).ifEmpty { "已合并" } } },
                        onDelete = {
                            val hint = if (t.auto) "下次取配对连接的连接提示时会重新建一个。" else "用它的 AI 立刻断开。已全部合并的 worker 分支和干净的工作树会一起删掉。"
                            ask = Ask("删除连接令牌 ${t.label}?", hint, "删除") { api.deleteToken(conn, t.id) }
                        })
                }
                HomeRow("新建连接令牌", if (ws.tokens.isEmpty()) "还没有连接令牌。新建一个, 把连接提示发给 AI。" else "", divider = ws.tokens.isNotEmpty(),
                    lead = { Glyph("plus", c.accent) }, onClick = { newToken = true })
            }
        }
    }
    ask?.let { a ->
        AlertDialog(
            onDismissRequest = { ask = null },
            title = { androidx.compose.material3.Text(a.title) },
            text = { androidx.compose.material3.Text(a.text) },
            confirmButton = { TextButton({ ask = null; act(a.run) }) { androidx.compose.material3.Text(a.confirm, color = c.danger) } },
            dismissButton = { TextButton({ ask = null }) { androidx.compose.material3.Text("取消") } },
        )
    }
    if (renaming) InputDialog("改名", ws.name, "工作区名字", { renaming = false }) { name ->
        runCatching { api.patchWorkspace(conn, ws.id, JSONObject().put("name", name)) }.map { renaming = false; onChanged(); null }.getOrElse { it.message ?: "失败" }
    }
    if (newToken) InputDialog("新建连接令牌", "", "身份名, 如 hark, claude (字母数字 . _ -)", { newToken = false }, valid = { LABEL_RE.matches(it) }) { label ->
        runCatching { api.addToken(conn, ws.id, label) }.map { p -> newToken = false; onChanged(); shown = "发给 $label 的连接提示" to p; null }.getOrElse { it.message ?: "失败" }
    }
    shown?.let { (title, text) -> TextDialog(title, text) { shown = null } }
}

/** 关联 home 库的一行: 版本不够时说明怎么升; 被人当 home 库时说明是谁; 否则点开在下方挑一个 (或不关联)。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HomeRowFor(ws: HxoaWs, all: List<HxoaWs>, server: String, busy: Boolean, pick: (String) -> Unit) {
    if (!hxoaAtLeast(server, HXOA_HOME_SINCE)) {
        HomeRow("关联 home 库", "需要 hxoa $HXOA_HOME_SINCE+, 在 hxoa 面板一键升级后可用", subLines = 2)
        return
    }
    val h = homeChoices(all, ws.id)
    if (h.usedBy.isNotEmpty()) {
        HomeRow("这是 home 库", "${h.usedBy.joinToString(", ") { it.name }} 的连接在这里自动配了同名令牌", subLines = 2)
        return
    }
    var open by remember { mutableStateOf(false) }
    val current = all.firstOrNull { it.id == ws.home }?.name
    val chips: @Composable ColumnScope.() -> Unit = {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip("不关联", ws.home == null) { if (!busy && ws.home != null) pick(""); open = false }
            h.choices.forEach { w -> Chip(w.name, w.id == ws.home) { if (!busy && w.id != ws.home) pick(w.id); open = false } }
        }
    }
    HomeRow("关联 home 库", current ?: "不关联; 关联后连接提示同时带上 home 库登录", trail = if (current != null) "已关联" else "", subLines = 2, onClick = { open = !open }, extra = if (open) chips else null)
}

@Composable
private fun TokenRow(t: HxoaToken, workers: Boolean, busy: Boolean, divider: Boolean, paired: Boolean, onCopy: () -> Unit, onMerge: () -> Unit, onDelete: () -> Unit) {
    val c = Aioa.colors
    val worker = t.branch?.let { b -> listOfNotNull(b, t.ahead?.let { "领先 $it" }, if (t.dirty > 0) "${t.dirty} 个未提交" else null).joinToString(" · ") }
    val sub = listOfNotNull(if (t.online) "在线" else "离线", "${t.ops} 次操作", worker, if (paired) "带 home 库登录" else null, if (t.auto) "自动配对" else null).joinToString(" · ")
    HomeRow(t.label, sub, divider = divider, subLines = 2, lead = { Dot(if (t.online) c.success else c.textSecondary) }, end = {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            HxButton(onClick = onCopy, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "copy", enabled = !busy)
            if (workers && t.branch != null) HxButton(onClick = onMerge, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "git-pull-request", enabled = !busy)
            HxButton(onClick = onDelete, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "trash-2", enabled = !busy)
        }
    })
}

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

/** 展示一段可复制的文字 (连接提示, 合并输出)。 */
@Composable
private fun TextDialog(title: String, text: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { androidx.compose.material3.Text(title) },
        text = {
            Box(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                SelectionContainer { androidx.compose.material3.Text(text, style = MONO, color = Aioa.colors.text) }
            }
        },
        confirmButton = { TextButton({ copyText(context, text); onDismiss() }) { androidx.compose.material3.Text("复制") } },
        dismissButton = { TextButton(onDismiss) { androidx.compose.material3.Text("关闭") } },
    )
}
