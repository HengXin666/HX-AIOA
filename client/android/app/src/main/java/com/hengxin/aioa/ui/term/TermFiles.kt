package com.hengxin.aioa.ui.term

import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.KitMenu
import com.hengxin.aioa.kit.KitMenuItem
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import com.hengxin.aioa.kit.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import com.hengxin.aioa.kit.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ProgressLine
import com.hengxin.aioa.kit.Text as KitText
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

private const val TAR_SUFFIX = ".tar.gz"

private data class Xfer(val name: String, val up: Boolean, val done: Long, val total: Long, val job: Job?)
private sealed interface Ask {
    data class Rename(val e: FsEntry) : Ask
    data class Remove(val e: FsEntry) : Ask
    data object Mkdir : Ask
}

private fun size(n: Long): String = when {
    n < 1024 -> "$n B"
    n < 1024 * 1024 -> "%.1f KB".format(n / 1024.0)
    n < 1024L * 1024 * 1024 -> "%.1f MB".format(n / 1024.0 / 1024)
    else -> "%.1f GB".format(n / 1024.0 / 1024 / 1024)
}

/**
 * 终端文件侧栏 (#206): 默认 shell 当前目录; 点目录进入, 点文件下载 (选保存位置), 长按: 下载 / 打包下载 / 在终端 cd / 改名 / 删除;
 * 上传选手机上的文件放进当前目录。放在终端窗口左栏 (TermSide) 的 "文件" 页, 颜色与按钮用组件库。
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TermFiles(fs: TermFs, live: Boolean, onCd: (String) -> Unit, onClose: (() -> Unit)?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var path by remember { mutableStateOf("") }
    var list by remember { mutableStateOf<List<FsEntry>>(emptyList()) }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf<FsEntry?>(null) }
    var ask by remember { mutableStateOf<Ask?>(null) }
    var xfer by remember { mutableStateOf<Xfer?>(null) }
    var pendingDownload by remember { mutableStateOf<Pair<FsEntry, Boolean>?>(null) }

    fun go(p: String?) = scope.launch {
        busy = true
        err = ""
        try {
            val l = fs.list(p)
            path = l.path
            list = l.entries
        } catch (e: Exception) {
            err = e.message ?: "读取失败"
        } finally {
            busy = false
        }
    }
    fun act(block: suspend () -> Unit) = scope.launch {
        try {
            block()
            go(path)
        } catch (e: Exception) {
            err = e.message ?: "操作失败"
        }
    }
    LaunchedEffect(live) { if (live && path.isEmpty()) go(null) }

    val saveAs = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri: Uri? ->
        val (e, tar) = pendingDownload ?: return@rememberLauncherForActivityResult
        pendingDownload = null
        if (uri == null) return@rememberLauncherForActivityResult
        val job = scope.launch {
            try {
                context.contentResolver.openOutputStream(uri)!!.use { out ->
                    fs.download(joinPath(path, e.name), tar, out) { d, t -> xfer = xfer?.copy(done = d, total = t) }
                }
                xfer = null
            } catch (x: Exception) {
                xfer = null
                err = "下载失败: ${x.message}"
            }
        }
        xfer = Xfer(e.name, false, 0, -1, job)
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        var name = "upload"
        var total = -1L
        context.contentResolver.query(uri, null, null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { name = c.getString(it) ?: name }
                c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 }?.let { total = c.getLong(it) }
            }
        }
        if (total < 0) return@rememberLauncherForActivityResult run { err = "读不到文件大小" }
        val dir = path
        val job = scope.launch {
            try {
                context.contentResolver.openInputStream(uri)!!.use { input -> fs.upload(joinPath(dir, name), total, input) { d, t -> xfer = xfer?.copy(done = d, total = t) } }
                xfer = null
                go(dir)
            } catch (x: Exception) {
                xfer = null
                err = "上传失败: ${x.message}"
            }
        }
        xfer = Xfer(name, true, 0, total, job)
    }
    fun download(e: FsEntry, tar: Boolean) {
        pendingDownload = e to tar
        saveAs.launch(if (tar) "${e.name}$TAR_SUFFIX" else e.name)
    }

    val c = Aioa.colors
    Column(modifier) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Btn("上级", enabled = path.isNotEmpty() && path != "/") { go(parentOf(path)) }
            Btn("主目录", enabled = live) { go("~") }
            Btn("当前", enabled = live) { go(null) }
            Btn("上传", enabled = live && path.isNotEmpty() && xfer == null) { pick.launch(arrayOf("*/*")) }
            Btn("新建", enabled = live && path.isNotEmpty()) { ask = Ask.Mkdir }
            onClose?.let { Btn("收起", onClick = it) }
        }
        // 路径太长时保留结尾 (当前目录名), 开头用省略号
        if (path.isEmpty() && live) KitLoading(Modifier.padding(horizontal = 10.dp, vertical = 2.dp), inline = true)
        else Text(path.ifEmpty { "等终端连上后显示文件" }, color = c.textSecondary, fontSize = 11.sp, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.StartEllipsis, modifier = Modifier.padding(horizontal = 10.dp))
        if (err.isNotEmpty()) KitText(err, c.danger, 12, Modifier.padding(horizontal = 10.dp, vertical = 4.dp))
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 2.dp))
        LazyColumn(Modifier.weight(1f).fillMaxWidth()) {
            items(list, key = { it.name }) { e ->
                Box {
                    Row(
                        Modifier.fillMaxWidth().combinedClickable(onClick = { if (e.dir) go(joinPath(path, e.name)) else if (xfer == null) download(e, false) }, onLongClick = { menu = e })
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(if (e.dir) "folder" else "file", if (e.dir) c.text else c.textSecondary, 14.dp, Modifier.padding(end = 8.dp))
                        KitText(e.name, c.text, 13, Modifier.weight(1f))
                        if (!e.dir) KitText(size(e.size), c.textSecondary, 11)
                    }
                    KitMenu(menu == e, { menu = null }, listOf(
                        KitMenuItem("在终端里 cd 到这里", hidden = !e.dir) { onCd(joinPath(path, e.name)) },
                        KitMenuItem("打包下载 (tar.gz)", hidden = !e.dir, enabled = xfer == null) { download(e, true) },
                        KitMenuItem("下载", hidden = e.dir, enabled = xfer == null) { download(e, false) },
                        KitMenuItem("改名") { ask = Ask.Rename(e) },
                        KitMenuItem("删除", danger = true) { ask = Ask.Remove(e) },
                    ))
                }
            }
        }
        xfer?.let { x ->
            Column(Modifier.fillMaxWidth().padding(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val amount = if (x.total > 0) "${size(x.done)} / ${size(x.total)}" else size(x.done)
                    KitText("${if (x.up) "上传" else "下载"} ${x.name} · $amount", c.text, 12, Modifier.weight(1f))
                    Btn("取消") { x.job?.cancel(); xfer = null }
                }
                if (x.total > 0) ProgressLine(x.done.toFloat() / x.total, Modifier.padding(top = 4.dp))
                else LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = 4.dp))
            }
        }
    }
    ask?.let { a -> AskDialog(a, onClose = { ask = null }) { text ->
        ask = null
        when (a) {
            is Ask.Mkdir -> act { fs.mkdir(joinPath(path, text)) }
            is Ask.Rename -> act { fs.rename(joinPath(path, a.e.name), joinPath(path, text)) }
            is Ask.Remove -> act { fs.rm(joinPath(path, a.e.name)) }
        }
    } }
}

@Composable
private fun AskDialog(a: Ask, onClose: () -> Unit, onOk: (String) -> Unit) {
    if (a is Ask.Remove) {
        KitConfirm(
            true, "删除 ${a.e.name}?", { onOk("") }, onClose,
            action = "删除", description = if (a.e.dir) "整个文件夹连同里面的文件都会删掉, 不能恢复。" else "删掉后不能恢复。", danger = true,
        )
        return
    }
    var text by remember { mutableStateOf(if (a is Ask.Rename) a.e.name else "") }
    val title = when (a) {
        is Ask.Mkdir -> "新建文件夹"
        is Ask.Rename -> "改名"
        is Ask.Remove -> "删除 ${a.e.name}?"
    }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(title) },
        text = { if (a is Ask.Remove) Text(if (a.e.dir) "整个文件夹连同里面的文件都会删掉, 不能恢复。" else "删掉后不能恢复。") else Field(text, { text = it }) },
        confirmButton = { TextButton(onClick = { onOk(text.trim()) }, enabled = a is Ask.Remove || text.isNotBlank()) { Text(if (a is Ask.Remove) "删除" else "确定") } },
        dismissButton = { TextButton(onClick = onClose) { Text("取消") } },
    )
}

@Composable
private fun Btn(label: String, enabled: Boolean = true, onClick: () -> Unit) =
    HxButton(label, onClick, variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs, enabled = enabled)
