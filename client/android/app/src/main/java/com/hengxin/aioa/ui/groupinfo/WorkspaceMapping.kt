package com.hengxin.aioa.ui.groupinfo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.MappingRead
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// 项目 / 域 / 群设置里的 "工作区映射" 行与选择弹层 (#612 P6, 设计第 3 节): 这里取数与保存, 画法在 app/src/pages 的 WorkspaceMappingView.kt

/** 行上的当前值: 本层自己的写工作区, 继承来的写 "继承自项目 X", 都没有 "未设置"。 */
internal fun mappingValue(read: MappingRead, wsName: String?, place: (MappingLevel) -> String?): String {
    read.mapping?.let { return wsName ?: Workspace.fallbackName(it.ws) }
    val e = read.effective ?: return Workspace.NONE
    val level = read.level ?: e.level
    return Workspace.inherit(level, place(level))
}

/** 我的接入 → 菜单项: 离线与旧版的停用并写原因, 能选的不带说明 (菜单窄, 名字不被挤掉)。 */
internal fun connItems(list: List<HxoaConn>): List<PickItem> = list.map { c ->
    PickItem(c.id, c.name, if (!c.online) Workspace.OFFLINE else if (c.legacy) Workspace.CONN_LEGACY else "", c.online && !c.legacy)
}

/** 一台的工作区 → 菜单项: 家目录库不列, 没开 workers 的停用并写原因。 */
internal fun wsItems(state: HxoaState?): List<PickItem>? = state?.workspaces?.filter { !it.homeLib }?.map { w ->
    PickItem(w.id, w.name, if (w.workers) "" else Workspace.NO_WORKERS, w.workers)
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
    MappingEntryRow(read?.let { mappingValue(it, wsName, place) }.orEmpty(), onOpen)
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
    val pick = MappingPick(
        conns = if (read == null) null else conns?.let(::connItems), wss = wsItems(state), conn = conn, ws = ws,
        own = read?.mapping != null, same = conn == read?.mapping?.conn && ws == read?.mapping?.ws, busy = busy, error = error,
    )
    Sheet(close) {
        MappingSheetBody(
            pick, onConn = { if (it != conn) { conn = it; ws = null } }, onWs = { ws = it },
            onSave = {
                val c = conn
                val w = ws
                if (c != null && w != null) {
                    busy = true
                    error = ""
                    scope.launch {
                        try { api.setMapping(key, c, w); WorkspaceVersion.bump(); kitToast("已保存"); close() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message.orEmpty() } finally { busy = false }
                    }
                }
            },
            onDrop = { dropping = true },
        )
    }
    KitConfirm(dropping, "${Workspace.DROP}?", { api.dropMapping(key); WorkspaceVersion.bump(); close() }, { dropping = false }, action = Workspace.DROP_ACTION, description = Workspace.DROP_NOTE, danger = true)
}
