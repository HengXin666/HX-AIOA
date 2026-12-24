package com.hengxin.aioa.ui.groupinfo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.ChatWorkspace
import com.hengxin.aioa.proto.MappedAgent
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.proto.PushFrames
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.PushBus
import com.hengxin.aioa.ui.ctx.CtxGrants
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** 页面在前台 (至少 STARTED) 才兜底慢读, 退到后台就停。 */
@Composable
internal fun rememberStarted(): Boolean {
    val owner = LocalLifecycleOwner.current
    var on by remember { mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, _ -> on = owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    return on
}

/** 继承来源的名字: 项目名, 或群所在的域名; 群自己的不用写。 */
internal fun placeName(view: ProjectsView, group: String, level: MappingLevel): String? {
    val p = view.projects.firstOrNull { p -> p.chats.any { it.channel == group } } ?: return null
    return when (level) {
        MappingLevel.PROJECT -> p.name
        MappingLevel.DOMAIN -> p.chats.first { it.channel == group }.domain?.let { d -> p.domains.firstOrNull { it.id == d }?.name }
        MappingLevel.ROOM -> null
    }
}

/**
 * 群信息 "工作区" 段 (#612 P6): 读 GET /chats/{群}/workspace, 跟 workspace_update 帧 (连接命中本群映射的绑定) 与长连接重连重读 (#1169, 同 Web useChatWorkspace),
 * 兜底只在前台每 60 秒读一次, 切回前台立刻读; 没有映射时不画 (建映射在群管理的 "工作区映射" 行)。
 * 映射主人读自己的 hxoa 拿接入与工作区的真名, 别人看服务端给的 wsName 或短 id; 映射主人与颁发人能吊销与重置会话, 都先 KitConfirm。
 */
@Composable
internal fun WorkspaceSection(model: ChatModel, group: String, onMapping: (() -> Unit)?) {
    val context = LocalContext.current.applicationContext
    val api = remember { WorkspaceApi(context) }
    val visible = rememberStarted()
    val view by model.projects.view.collectAsState()
    var ws by remember(group) { mutableStateOf<ChatWorkspace?>(null) }
    var error by remember(group) { mutableStateOf<String?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    var revoking by remember { mutableStateOf<MappedAgent?>(null) }
    var resetting by remember { mutableStateOf<MappedAgent?>(null) }
    var manual by remember(group) { mutableStateOf<WsManual?>(null) }
    LaunchedEffect(group, visible, tick, WorkspaceVersion.n) {
        if (!visible) return@LaunchedEffect
        val load: suspend () -> Unit = {
            try {
                val w = api.chat(group)
                ws = w
                error = null
                WorkspacePending.settle(group, w.mapping?.conn, w.status?.online == true)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: Workspace.READ_FAIL
            }
        }
        launch { PushBus.on({ it is ServerFrame.WorkspaceUpdate && PushFrames.workspaceHit(ws?.mapping, it.conn) }, load) }
        while (true) {
            load()
            delay(PushFrames.WORKSPACE_FALLBACK_MS)
        }
    }
    LaunchedEffect(Unit) { CtxGrants.ensure(context) }
    val m = ws?.mapping
    val mine = m != null && m.owner == Me.uid
    // 映射主人: 读自己的 hxoa 拿真名 (只在映射变了时读一次)
    val names by produceState<Pair<String?, String?>>(null to null, m?.conn, m?.ws, mine) {
        value = null to null
        if (!mine || m == null) return@produceState
        val conn = runCatching { api.conns() }.getOrNull()?.firstOrNull { it.id == m.conn }
        val wsName = conn?.let { runCatching { api.state(it.id) }.getOrNull() }?.workspaces?.firstOrNull { it.id == m.ws }?.name
        value = wsName to conn?.name
    }
    val myGrants = CtxGrants.mine.orEmpty().map { it.id }.toSet()
    val agents = ws?.status?.agents.orEmpty()
    val acts = agents.filter { mine || (it.grant != null && it.grant in myGrants) }.map { it.tok }.toSet()
    val level = ws?.level ?: m?.level
    val show = WorkspaceShow(
        ws = ws, error = error, place = level?.let { placeName(view, group, it) },
        wsLabel = names.first, connLabel = names.second, acts = acts,
        pending = WorkspacePending.of(group), manual = manual, now = System.currentTimeMillis(),
    )
    WorkspaceView(show, onRetry = { tick++ }, onMapping = onMapping, onRevoke = { revoking = it }, onReset = { resetting = it }, onManualDone = { manual = null })
    revoking?.let { a ->
        KitConfirm(true, Workspace.revokeTitle(a.name), {
            if (api.revoke(group, a.tok)) WorkspacePending.add(group, m?.conn, a)
            tick++
        }, { revoking = null }, action = Workspace.REVOKE, description = if (a.grant != null) Workspace.REVOKE_LINKED else Workspace.REVOKE_TOKEN, danger = true)
    }
    resetting?.let { a ->
        KitConfirm(true, Workspace.resetTitle(a.name), {
            val r = api.reset(group, a.tok)
            val paste = r.manual
            if (paste != null) manual = WsManual(a.name, r.gen, paste) else kitToast("已重置, 第 ${r.gen} 轮")
            tick++
        }, { resetting = null }, action = Workspace.RESET_ACTION, description = Workspace.resetNote(a))
    }
}
