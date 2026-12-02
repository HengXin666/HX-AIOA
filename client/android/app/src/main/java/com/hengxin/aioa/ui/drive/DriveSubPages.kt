package com.hengxin.aioa.ui.drive

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import com.hengxin.aioa.kit.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.Alignment
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.ui.DialogAction
import com.hengxin.aioa.ui.DialogBody
import com.hengxin.aioa.ui.DialogTitle
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ErrorNote
import com.hengxin.aioa.ui.hxoa.FullPage
import com.hengxin.aioa.ui.hxoa.copyText
import kotlinx.coroutines.launch

/** 选目标文件夹: 面包屑 + 子文件夹, "移到这里"; 不能移到自己里面。 */
@Composable
internal fun MovePicker(api: DriveApi, start: String, n: DriveNode, close: () -> Unit, submit: suspend (String) -> String?) {
    val scope = rememberCoroutineScope()
    var at by remember { mutableStateOf(start) }
    var dirs by remember { mutableStateOf<List<DriveNode>>(emptyList()) }
    var err by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(at) {
        dirs = api.cached(at).orEmpty().filter { it.dir }
        runCatching { api.list(at) }.onSuccess { l -> dirs = l.items.filter { it.dir }; err = null }.onFailure { err = it.message }
    }
    val self = n.path.ifEmpty { null }
    val bad = n.dir && self != null && (at == self || at.startsWith("$self/"))
    AlertDialog(
        onDismissRequest = { if (!busy) close() },
        title = { DialogTitle("移动 ${n.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Crumbs(at, "网盘") { at = it }
                err?.let { Text(it, Aioa.colors.danger, 12, maxLines = 3) }
                LazyColumn(Modifier.heightIn(max = 320.dp)) {
                    itemsIndexed(sortNodes(dirs, DriveSort()).filter { it.id != n.id }, key = { _, d -> d.id }) { i, d ->
                        HomeRow(d.name, divider = i > 0, lead = { Glyph("folder") }, onClick = { at = DrivePaths.join(at, d.name) })
                    }
                }
            }
        },
        confirmButton = {
            DialogAction("移到这里", enabled = !busy && !bad) { busy = true; scope.launch { err = submit(at); busy = false } }
        },
        dismissButton = { DialogAction("取消", enabled = !busy, onClick = close) },
    )
}

/** 新建分享: 选有效期, 可选密码; 建好后显示链接, 复制链接与密码。 */
@Composable
internal fun ShareDialog(api: DriveApi, n: DriveNode, close: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var ttl by remember { mutableIntStateOf(1) }
    var password by remember { mutableStateOf("") }
    var url by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) close() },
        title = { DialogTitle("分享 ${n.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val made = url
                if (made == null) {
                    Text("有效期", Aioa.colors.textSecondary, 13)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { SHARE_TTLS.forEachIndexed { i, (label, _) -> Chip(label, ttl == i) { ttl = i } } }
                    Field(password, { password = it.take(PASSWORD_MAX) }, Modifier.fillMaxWidth(), placeholder = "密码 (可不填)")
                    if (password.isNotEmpty()) Text("有密码的链接浏览器里打不开输入框, 对方要用 App 或带上密码访问", Aioa.colors.textSecondary, 12, maxLines = 3)
                } else {
                    Text(made, Aioa.colors.text, 13, maxLines = 3)
                    if (password.isNotEmpty()) Text("密码: $password", Aioa.colors.text, 13)
                }
                err?.let { Text(it, Aioa.colors.danger, 12, maxLines = 3) }
            }
        },
        confirmButton = {
            val made = url
            if (made != null) DialogAction("复制链接") { copyText(context, made); toast(context, "链接已复制") }
            else DialogAction(if (busy) "生成中..." else "生成链接", enabled = !busy) {
                busy = true
                scope.launch {
                    runCatching { api.share(n.id, SHARE_TTLS[ttl].second, password) }.onSuccess { url = it; err = null }.onFailure { err = it.message }
                    busy = false
                }
            }
        },
        dismissButton = {
            Row {
                if (url != null && password.isNotEmpty()) DialogAction("复制密码") { copyText(context, password); toast(context, "密码已复制") }
                DialogAction("关闭", enabled = !busy, onClick = close)
            }
        },
    )
}

private const val PASSWORD_MAX = 64

/** 回收站: 恢复, 彻底删除, 清空。 */
@Composable
internal fun TrashPage(api: DriveApi, modifier: Modifier, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    var list by remember { mutableStateOf<List<DriveNode>?>(null) }
    var err by remember { mutableStateOf<DriveError?>(null) }
    var emptying by remember { mutableStateOf(false) }
    LaunchedEffect(tick) { runCatching { api.trash() }.onSuccess { list = it; err = null }.onFailure { err = it as? DriveError } }
    val act = { f: suspend () -> Unit -> scope.launch { runCatching { f() }.onFailure { err = it as? DriveError }; tick++ } }
    Column(modifier.fillMaxSize()) {
        FullPage(back, "回收站", "删除的文件留在这里, 可以恢复", "trash-2" to { emptying = true }) {
            err?.let { e -> ErrorNote(e.message ?: "出错了", Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 8.dp), e.kind, onRetry = { tick++ }) { err = null } }
            val items = list
            // 加载 / 空 走统一状态外壳, 有内容时整列一张分组卡片 (#230)
            if (items.isNullOrEmpty()) StatePad(if (items == null) CardState.Loading else CardState.Empty, "回收站是空的", "trash-2")
            else LazyColumn(Modifier.fillMaxSize(), contentPadding = LIST_PAD) {
                item {
                    ListGroup {
                        items.forEachIndexed { i, n ->
                            HomeRow(n.name, listOf(if (n.dir) "文件夹" else sizeText(n.size), "删除于 ${timeText(n.deletedAt)}").joinToString(" · "), divider = i > 0, lead = { Glyph(iconOf(n)) }, end = {
                                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                    ToolIcon("undo-2") { act { api.restore(n.id) } }
                                    ToolIcon("x") { act { api.purge(n.id) } }
                                }
                            })
                        }
                    }
                }
            }
        }
    }
    if (emptying) AlertDialog(
        onDismissRequest = { emptying = false },
        title = { DialogTitle("清空回收站?") },
        text = { DialogBody("彻底删除, 不能恢复。") },
        confirmButton = { DialogAction("清空", danger = true) { emptying = false; act { api.emptyTrash() } } },
        dismissButton = { DialogAction("取消") { emptying = false } },
    )
}

/** 我的分享: 链接, 到期, 有没有密码; 复制与撤销。 */
@Composable
internal fun SharesPage(api: DriveApi, modifier: Modifier, back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    var list by remember { mutableStateOf<List<DriveShare>?>(null) }
    var err by remember { mutableStateOf<DriveError?>(null) }
    LaunchedEffect(tick) { runCatching { api.shares() }.onSuccess { list = it; err = null }.onFailure { err = it as? DriveError } }
    val c = Aioa.colors
    val now = System.currentTimeMillis()
    Column(modifier.fillMaxSize()) {
        FullPage(back, "我的分享", "链接打开的是 Drive 的公开地址") {
            err?.let { e -> ErrorNote(e.message ?: "出错了", Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 8.dp), e.kind, onRetry = { tick++ }) { err = null } }
            val items = list
            if (items.isNullOrEmpty()) StatePad(if (items == null) CardState.Loading else CardState.Empty, "还没有分享", "link")
            else LazyColumn(Modifier.fillMaxSize(), contentPadding = LIST_PAD) {
                item {
                    ListGroup {
                        items.forEachIndexed { i, s ->
                            val exp = s.expiresAt
                            val sub = if (exp == null) "永久有效" else if (exp < now) "已过期" else "${timeText(exp)} 到期"
                            HomeRow(s.name, sub, divider = i > 0, lead = { Glyph("link") }, end = {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                    if (s.hasPassword) SoftTag("密码", c.warning)
                                    ToolIcon("copy") { copyText(context, s.url); toast(context, "链接已复制") }
                                    ToolIcon("x") { scope.launch { runCatching { api.unshare(s.id) }.onFailure { err = it as? DriveError }; tick++ } }
                                }
                            })
                        }
                    }
                }
            }
        }
    }
}
