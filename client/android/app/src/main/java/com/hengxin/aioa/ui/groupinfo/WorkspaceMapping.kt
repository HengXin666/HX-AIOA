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
import com.hengxin.aioa.proto.WsBind
import com.hengxin.aioa.proto.domainTarget
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// 项目 / 域 / 群设置里的 "工作区映射" 行与选择弹层 (#612 P6, 设计第 3 节; #700 一层多个工作区): 这里取数与保存, 画法在 app/src/pages 的 WorkspaceMappingView.kt

/** 行上的当前值: 本层自己的写工作区, 继承来的写 "继承自项目 X", 都没有 "未设置"。 */
internal fun mappingValue(read: MappingRead, wsName: String?, place: (MappingLevel) -> String?): String {
    read.mapping?.let { return Workspace.bindsLabel(it) ?: wsName ?: Workspace.fallbackName(it.ws) }
    val e = read.effective ?: return Workspace.NONE
    val level = read.level ?: e.level
    return Workspace.inherit(level, place(level))
}

/** 我的接入 → 菜单项: 离线与旧版的停用并写原因, 能选的不带说明 (菜单窄, 名字不被挤掉)。 */
internal fun connItems(list: List<HxoaConn>): List<PickItem> = list.map { c ->
    PickItem(c.id, c.name, if (!c.online) Workspace.OFFLINE else if (c.legacy) Workspace.CONN_LEGACY else "", c.online && !c.legacy)
}

/** 一台的工作区 → 菜单项: 家目录库与已在列表里的不列, 没开 workers 的停用并写原因。 */
internal fun wsItems(state: HxoaState?, taken: Set<String> = emptySet()): List<PickItem>? = state?.workspaces?.filter { !it.homeLib && it.id !in taken }?.map { w ->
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
    // 旧映射没有名字快照时, 自己建的去 hxoa 读一次
    val wsName by produceState<String?>(null, own?.conn, own?.ws) {
        value = own?.takeIf { it.owner == Me.uid && it.binds.size == 1 && it.binds[0].name == null }?.let { m -> runCatching { api.state(m.conn) }.getOrNull()?.workspaces?.firstOrNull { it.id == m.ws }?.name }
    }
    MappingEntryRow(read?.let { mappingValue(it, wsName, place) }.orEmpty(), onOpen)
}

/**
 * 选择弹层 (#700): 已绑定的工作区列表 (增, 删, 每个可写一句用途), 保存整张; 本层有映射且列表删空时 "保存" 换成 "删除本层映射" (KitConfirm, 后果按层写)。
 * 继承中时列表从空开始 (存了就是本层覆盖, 同 Web)。level 是这一层, place 给各层的名字 (标题, 继承自谁, 删了回落到谁)。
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
    val saved = read?.mapping?.binds.orEmpty()
    var binds by remember(read) { mutableStateOf(saved) }
    var conn by remember(conns) { mutableStateOf(conns.orEmpty().firstOrNull { it.online && !it.legacy }?.id) }
    var adding by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    val state by produceState<HxoaState?>(null, conn) { value = conn?.let { c -> runCatching { api.state(c) }.getOrElse { error = it.message.orEmpty(); null } } }
    val pick = MappingPick(
        binds = binds, conns = if (read == null) null else conns?.let(::connItems),
        wss = wsItems(state, binds.filter { it.conn == conn }.map { it.ws }.toSet()), conn = conn, bindNote = note, adding = adding,
        own = read?.mapping != null, changed = binds != saved, busy = busy, error = error,
        title = Workspace.sheetTitle(level, place(level)),
        note = read?.takeIf { it.mapping == null }?.effective?.let { e -> (read?.level ?: e.level).let { l -> Workspace.inheritNote(l, place(l)) } },
    )
    val actions = MappingActions(
        onAdding = { adding = it; if (!it) note = "" },
        onConn = { conn = it },
        onNote = { note = it },
        // 选中工作区即进列表并收起添加区; 整张列表只在 "保存" 时提交一次
        onWs = { id ->
            val c = conn
            val w = state?.workspaces?.firstOrNull { it.id == id }
            if (c != null && w != null && binds.none { it.conn == c && it.ws == w.id }) {
                binds = binds + WsBind(c, w.id, note.trim().ifEmpty { null }, w.name, conns.orEmpty().firstOrNull { it.id == c }?.name, w.path)
                note = ""
                adding = false
            }
        },
        onRemove = { i -> binds = binds.filterIndexed { j, _ -> j != i } },
        onSave = {
            busy = true
            error = ""
            scope.launch {
                try { api.setMapping(key, binds); WorkspaceVersion.bump(); kitToast("已保存"); close() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message.orEmpty() } finally { busy = false }
            }
        },
        onDrop = { dropping = true },
        onClose = close,
    )
    Sheet(close) { MappingSheetBody(pick, actions) }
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
