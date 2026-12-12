package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.MappingRead
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// 项目 / 域 / 群设置里的 "工作区映射" 行与选择弹层 (#612 P6, 设计第 3 节): 行只显示当前值, 点开弹层选自己的 hxoa 接入与工作区, 本层有映射时底部可删
const val POINT_PROJECT_MAPPING = "ui.project.mapping"
private const val SUB = "群信息里看谁在这个工作区做什么"
private val PAD = 20.dp

/** 行上的当前值: 本层自己的写工作区, 继承来的写 "继承自项目 X", 都没有 "未设置"。 */
internal fun mappingValue(read: MappingRead, wsName: String?, place: (MappingLevel) -> String?): String {
    read.mapping?.let { return wsName ?: Workspace.shortId(it.ws) }
    val e = read.effective ?: return Workspace.NONE
    val level = read.level ?: e.level
    return Workspace.inherit(level, place(level))
}

/** "工作区映射" 一行; onOpen 为空时只读 (不是管理员)。 */
@Composable
internal fun MappingEntry(key: String, onOpen: (() -> Unit)?, place: (MappingLevel) -> String? = { null }) {
    val context = LocalContext.current.applicationContext
    val api = remember { WorkspaceApi(context) }
    val read by produceState<MappingRead?>(null, key, WorkspaceVersion.n) { value = runCatching { api.mapping(key) }.getOrNull() }
    val own = read?.mapping
    val wsName by produceState<String?>(null, own?.conn, own?.ws) {
        value = own?.takeIf { it.owner == Me.uid }?.let { m -> runCatching { api.state(m.conn) }.getOrNull()?.workspaces?.firstOrNull { it.id == m.ws }?.name }
    }
    Point(POINT_PROJECT_MAPPING) {
        KitRow(
            Workspace.MAPPING_TITLE, SUB, status = read?.let { mappingValue(it, wsName, place) }.orEmpty(),
            lead = { GlassGlyph("folder") }, end = onOpen?.let { { MetaChevron() } }, onClick = onOpen,
        )
    }
}

/** 选择弹层: 接入 (只列我自己的), 工作区 (没开 workers 的不能选), 保存; 本层有映射时底部 "删除本层映射" (KitConfirm)。 */
@Composable
internal fun MappingSheet(key: String, close: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val api = remember { WorkspaceApi(context) }
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var dropping by remember { mutableStateOf(false) }
    val read by produceState<MappingRead?>(null, key) { value = runCatching { api.mapping(key) }.getOrElse { error = it.message.orEmpty(); MappingRead(null, null, null) } }
    val conns by produceState<List<HxoaConn>?>(null) { value = runCatching { api.conns() }.getOrElse { error = it.message.orEmpty(); emptyList() } }
    var conn by remember(read) { mutableStateOf(read?.mapping?.conn) }
    var ws by remember(read) { mutableStateOf(read?.mapping?.ws) }
    val state by produceState<HxoaState?>(null, conn) { value = conn?.let { c -> runCatching { api.state(c) }.getOrElse { error = it.message.orEmpty(); null } } }
    Sheet(close) {
        Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
            SheetHeader(Workspace.MAPPING_TITLE)
            val list = conns
            when {
                list == null || read == null -> KitLoading(rows = 2)
                list.isEmpty() -> KitQuiet(Workspace.NO_CONN, icon = "server")
                else -> {
                    SheetLabel("选你自己的 hxoa 接入与其中一个工作区")
                    MenuRow("hxoa 接入", list.firstOrNull { it.id == conn }?.name ?: "选一台", lead = { GlassGlyph("server") }) { shut ->
                        list.forEach { c -> CheckItem(c.name, c.id == conn, { if (c.id != conn) { conn = c.id; ws = null }; shut() }, hint = if (c.online) c.base else Workspace.OFFLINE, enabled = c.online && !c.legacy) }
                    }
                    val wss = state?.workspaces.orEmpty().filter { !it.homeLib }
                    MenuRow(Workspace.TITLE, wss.firstOrNull { it.id == ws }?.name ?: "选一个", enabled = state != null, lead = { GlassGlyph("folder") }) { shut ->
                        wss.forEach { w -> CheckItem(w.name, w.id == ws, { ws = w.id; shut() }, hint = if (w.workers) w.path else Workspace.NO_WORKERS, enabled = w.workers) }
                    }
                }
            }
            if (error.isNotEmpty()) Paragraph(error, Aioa.colors.danger, 13, modifier = Modifier.padding(horizontal = PAD))
            val c = conn
            val w = ws
            val same = c == read?.mapping?.conn && w == read?.mapping?.ws
            if (!conns.isNullOrEmpty()) HxButton(
                "保存", {
                    if (c == null || w == null) return@HxButton
                    busy = true
                    error = ""
                    scope.launch {
                        try { api.setMapping(key, c, w); WorkspaceVersion.bump(); kitToast("已保存"); close() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message.orEmpty() } finally { busy = false }
                    }
                },
                Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 8.dp), size = HxButtonSize.Lg, enabled = c != null && w != null && !same, loading = busy,
            )
            if (read?.mapping != null) KitRow(Workspace.DROP, titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = { dropping = true })
        }
    }
    KitConfirm(dropping, "${Workspace.DROP}?", { api.dropMapping(key); WorkspaceVersion.bump(); close() }, { dropping = false }, action = "删除", description = Workspace.DROP_NOTE, danger = true)
}
