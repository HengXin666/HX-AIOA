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
import com.hengxin.aioa.proto.domainTarget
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

/** 删了这一层回落到哪: 域回落到项目, 群回落到所在的域 (没有域时项目)。 */
private fun parentOf(level: MappingLevel, place: (MappingLevel) -> String?): String? = when (level) {
    MappingLevel.PROJECT -> null
    MappingLevel.DOMAIN -> place(MappingLevel.PROJECT)?.let { "项目 $it" }
    MappingLevel.ROOM -> place(MappingLevel.DOMAIN)?.let { "域 $it" } ?: place(MappingLevel.PROJECT)?.let { "项目 $it" }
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

/**
 * 选择弹层: 接入 (只列我自己的), 工作区 (没开 workers 的不能选), 保存; 本层有映射时底部 "删除本层映射" (KitConfirm, 后果按层写)。
 * level 是这一层, place 给各层的名字 (标题, 继承自谁, 删了回落到谁)。
 */
@Composable
internal fun MappingSheet(key: String, level: MappingLevel, place: (MappingLevel) -> String?, close: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val api = remember { WorkspaceApi(context) }
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var dropping by remember { mutableStateOf(false) }
    val read by produceState<MappingRead?>(null, key) { value = runCatching { api.mapping(key) }.getOrElse { error = it.message.orEmpty(); MappingRead(null, null, null) } }
    val conns by produceState<List<HxoaConn>?>(null) { value = runCatching { api.conns() }.getOrElse { error = it.message.orEmpty(); emptyList() } }
    // 继承中时接入先选生效的那台 (是我的才选得上), 工作区不预选, 占位写继承的名字 (同 Web)
    val inherited = read?.takeIf { it.mapping == null }?.effective
    var conn by remember(read, conns) { mutableStateOf(read?.mapping?.conn ?: inherited?.conn?.takeIf { c -> conns.orEmpty().any { it.id == c } }) }
    var ws by remember(read) { mutableStateOf(read?.mapping?.ws) }
    val state by produceState<HxoaState?>(null, conn) { value = conn?.let { c -> runCatching { api.state(c) }.getOrElse { error = it.message.orEmpty(); null } } }
    val pick = MappingPick(
        conns = if (read == null) null else conns?.let(::connItems), wss = wsItems(state), conn = conn, ws = ws,
        own = read?.mapping != null, same = conn == read?.mapping?.conn && ws == read?.mapping?.ws, busy = busy, error = error,
        title = Workspace.sheetTitle(level, place(level)),
        wsHint = inherited?.takeIf { it.conn == conn }?.let { e -> state?.workspaces?.firstOrNull { it.id == e.ws }?.name }?.let { "继承中: $it" },
        note = read?.takeIf { it.mapping == null }?.effective?.let { e -> (read?.level ?: e.level).let { l -> Workspace.inheritNote(l, place(l)) } },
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
    KitConfirm(dropping, "${Workspace.DROP}?", { api.dropMapping(key); WorkspaceVersion.bump(); close() }, { dropping = false }, action = Workspace.DROP_ACTION, description = Workspace.dropNote(level, parentOf(level, place)), danger = true)
}

/** 本项目里哪些域单独设了工作区映射 (域行次行与 ⋯ 菜单写出来); 映射改了 (WorkspaceVersion) 重读, 读不到的当没设。 */
@Composable
internal fun domainOverrides(ids: List<String>): Set<String> {
    val context = LocalContext.current.applicationContext
    val api = remember { WorkspaceApi(context) }
    val got by produceState(emptySet<String>(), ids, WorkspaceVersion.n) {
        value = ids.filter { id -> runCatching { api.mapping(domainTarget(id)).mapping != null }.getOrDefault(false) }.toSet()
    }
    return got
}
