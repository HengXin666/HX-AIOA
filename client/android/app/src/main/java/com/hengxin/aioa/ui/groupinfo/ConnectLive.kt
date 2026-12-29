package com.hengxin.aioa.ui.groupinfo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.aioa.proto.ConnectGrantState
import com.hengxin.aioa.proto.ConnectProgress
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.PushFrames
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.PushBus
import com.hengxin.aioa.ui.cloudagent.CaAccount
import com.hengxin.aioa.ui.cloudagent.CaChat
import com.hengxin.aioa.ui.cloudagent.CaEvent
import com.hengxin.aioa.ui.cloudagent.CaQuotaQueue
import com.hengxin.aioa.ui.cloudagent.CaRun
import com.hengxin.aioa.ui.cloudagent.ChatHost
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.ui.cloudagent.CloudAgentChat
import com.hengxin.aioa.ui.cloudagent.StreamState
import com.hengxin.aioa.ui.cloudagent.chip
import com.hengxin.aioa.ui.cloudagent.rememberCloudStream
import com.hengxin.aioa.ui.chat.ChatAgent
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch

private const val EVENT_BUFFER = 64
private const val ASSISTANT = "assistant"

/** 进度要的授权字段 (#653)。 */
internal fun CtxGrant.progressState() = ConnectGrantState(id, created, target, delivered, opened, joined, used)

/** 定时巡群的进度字段 (#693): 群密钥 keyId 当 id, 送达与打开时间记在群资料的 Agent 上。 */
internal fun ChatAgent.progressState() = ConnectGrantState(keyId, created, target, delivered, opened, joined, active)

/**
 * 切点 ui.connect.live (#647 #653 #654, 同 Web ConnectLive): 自动接入后, 账号条与接入进度 (授权的 opened / joined 跟推送帧, 账号忙闲与接入对话里 Agent 的回复跟直连事件流, #1169),
 * 下面就地嵌云 Agent 插件的对话 CloudAgentChat (历史, 实时消息, 输入框发消息, 不画它自己的页头); 画法在 app/src/pages 的 ConnectLiveView, 截图同一份。
 */
@Composable
internal fun ConnectLive(grant: ConnectGrantState, refresh: suspend () -> ConnectGrantState?, pick: ConnectTarget?, joinedAt: Long?, now: Long, modifier: Modifier, onOpen: (List<String>) -> Unit) {
    val target = grant.target ?: return
    val gw = target.gateway
    val ctx = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val ca = remember { CloudAgentApi(ctx) }
    var g by remember { mutableStateOf(grant) }
    var status by remember { mutableStateOf(pick?.status) }
    var replies by remember { mutableStateOf<List<Long>>(emptyList()) }
    var account by remember { mutableStateOf<CaAccount?>(null) }
    var accountErr by remember { mutableStateOf<String?>(null) }
    var runs by remember { mutableStateOf<List<CaRun>>(emptyList()) }
    var session by remember { mutableStateOf(target.projectId) }
    var reload by remember { mutableStateOf(0) }
    val events = remember { MutableSharedFlow<CaEvent>(extraBufferCapacity = EVENT_BUFFER) }
    val queue = remember(gw) { CaQuotaQueue({ ca.quota(gw, it) }, initial = CaQuotaQueue.restore(gw)) }
    DisposableEffect(queue) { onDispose { CaQuotaQueue.keep(gw, queue) } }
    val loadRuns = { scope.launch { runCatching { ca.runs(gw) }.onSuccess { runs = it } } }
    val replied = { at: Long -> if (at !in replies) replies = replies + at }
    val stream = rememberCloudStream(ca, gw, true) { e ->
        // 账号忙闲与 Agent 回复直接从事件流认, 不再重读 (#1169)
        if (e is CaEvent.Busy && e.accountId == target.accountId) status = PushFrames.busyStatus(status, e.busy)
        if (e is CaEvent.Activity) {
            e.items.firstOrNull { PushFrames.sameTarget(it.agentId, it.accountId, target.agentId, target.accountId) }?.let { status = PushFrames.busyStatus(status, it.busy) }
            return@rememberCloudStream
        }
        events.tryEmit(e)
        if (e !is CaEvent.Done) return@rememberCloudStream
        loadRuns()
        if (e.role == ASSISTANT && PushFrames.sameTarget(e.agentId, e.accountId, target.agentId, target.accountId)) replied(System.currentTimeMillis())
    }
    LaunchedEffect(gw, target.accountId, reload) {
        accountErr = null
        runCatching { ca.accounts(gw) }.onSuccess { l -> account = l.accounts.firstOrNull { it.id == target.accountId }; if (account == null) accountErr = "云 Agent 里没有找到接入的账号" }.onFailure { accountErr = it.message ?: "读取失败" }
        target.accountId?.let { queue.fetchOne(it) }
        loadRuns()
    }
    // 授权: 进窗口读一次; 外接令牌等 agent_joined / ctx_grant 帧, 定时巡群跟群资料 (chat_sync, 读本机), 长连接重连后补读
    val token = grant.id.startsWith(Ctx.ID_PREFIX)
    LaunchedEffect(grant.id) {
        val read: suspend () -> Unit = { runCatching { refresh() }.getOrNull()?.let { g = it } }
        read()
        PushBus.on({ f ->
            if (!token) f is ServerFrame.ChatSync
            else PushFrames.grantHit(grant.id, (f as? ServerFrame.AgentJoined)?.ref, (f as? ServerFrame.CtxGrantOpened)?.id)
        }, read)
    }
    // 账号忙闲与接入对话: 进窗口, 回到前台, 事件流 (重新) 连上, 长连接重连与 ca_reply 时读一次; 事件流断着时 (没有推送源) 前台才慢读兜底
    val live = stream == StreamState.Live
    val visible = rememberStarted()
    LaunchedEffect(grant.id, live, visible) {
        val read: suspend () -> Unit = {
            ca.workspaceAgents(gw).onSuccess { l -> status = l.firstOrNull { it.id == target.agentId }?.status }
            val acc = target.accountId
            val p = target.projectId
            if (acc != null && p != null) runCatching { ca.messages(CaChat(gw, acc, p)) }.onSuccess { m -> replies = m.filter { !it.mine }.map { it.at } }
        }
        if (!visible) return@LaunchedEffect
        read()
        launch { PushBus.on({ !live && it is ServerFrame.CaReply && it.gateway == gw }, read) }
        if (live) return@LaunchedEffect
        while (true) {
            delay(PushFrames.CONNECT_FALLBACK_MS)
            read()
        }
    }
    val steps = ConnectProgress.steps(g, replies = replies, status = status, joinedAt = joinedAt)
    val quota = target.accountId?.let { id -> if (queue.entries.containsKey(id)) queue.entries[id]?.q.chip() else ConnectQuota.LOADING } ?: ConnectQuota.MISSING
    val data = ConnectLiveData(account?.label ?: pick?.label ?: target.agentId, target.accountId ?: target.agentId, pick?.accountEmail, steps, g.created, quota, target.gateway)
    ConnectLiveView(data, now, { onOpen(ConnectWs.path(target.copy(projectId = session ?: target.projectId))) }, modifier) { m ->
        val a = account
        when {
            a != null -> CloudAgentChat(
                ChatHost(
                    ca, gw, queue.entries[a.id], runs, null, events, stream, null, keep = true, visible = true, embedded = true,
                    onNotify = {}, onBack = {}, onInfo = {}, onSent = { loadRuns() }, onSettled = { loadRuns(); scope.launch { queue.fetchOne(a.id) } },
                ),
                a, session, { session = it }, m,
            )
            accountErr != null -> KitError(accountErr!!, m, title = "读不到这个账号", onRetry = { reload++ })
            else -> KitLoading(m, rows = 4)
        }
    }
}
