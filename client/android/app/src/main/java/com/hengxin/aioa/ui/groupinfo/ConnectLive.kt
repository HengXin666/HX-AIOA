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
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.proto.ConnectGrantState
import com.hengxin.aioa.proto.ConnectProgress
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.ui.cloudagent.CaAccount
import com.hengxin.aioa.ui.cloudagent.CaChat
import com.hengxin.aioa.ui.cloudagent.CaEvent
import com.hengxin.aioa.ui.cloudagent.CaQuotaQueue
import com.hengxin.aioa.ui.cloudagent.CaRun
import com.hengxin.aioa.ui.cloudagent.ChatHost
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.ui.cloudagent.CloudAgentChat
import com.hengxin.aioa.ui.cloudagent.chip
import com.hengxin.aioa.ui.cloudagent.rememberCloudStream
import com.hengxin.aioa.ui.chat.ChatAgent
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch

// 等待接入时每隔多久重读授权, 账号忙闲与接入对话 (#647 #653, 同 Web ConnectLive): 只给进度用, 对话本身由插件的 CloudAgentChat 自己读与收实时事件
private const val POLL_MS = 2500L
private const val EVENT_BUFFER = 64

/** 进度要的授权字段 (#653)。 */
internal fun CtxGrant.progressState() = ConnectGrantState(id, created, target, delivered, opened, joined, used)

/** 定时巡群的进度字段 (#693): 群密钥 keyId 当 id, 送达与打开时间记在群资料的 Agent 上。 */
internal fun ChatAgent.progressState() = ConnectGrantState(keyId, created, target, delivered, opened, joined, active)

/**
 * 切点 ui.connect.live (#647 #653 #654, 同 Web ConnectLive): 自动接入后, 账号条与接入进度 (轮询授权读接口的 opened / joined, 账号忙闲与接入对话里 Agent 的消息),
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
    val stream = rememberCloudStream(ca, gw, true) { e ->
        if (e is CaEvent.Activity) return@rememberCloudStream
        events.tryEmit(e)
        if (e is CaEvent.Done) loadRuns()
    }
    LaunchedEffect(gw, target.accountId, reload) {
        accountErr = null
        runCatching { ca.accounts(gw) }.onSuccess { l -> account = l.accounts.firstOrNull { it.id == target.accountId }; if (account == null) accountErr = "云 Agent 里没有找到接入的账号" }.onFailure { accountErr = it.message ?: "读取失败" }
        target.accountId?.let { queue.fetchOne(it) }
        loadRuns()
    }
    LaunchedEffect(grant.id) {
        while (true) {
            runCatching { refresh() }.getOrNull()?.let { g = it }
            ca.workspaceAgents(gw).onSuccess { l -> status = l.firstOrNull { it.id == target.agentId }?.status }
            val acc = target.accountId
            val p = target.projectId
            if (acc != null && p != null) runCatching { ca.messages(CaChat(gw, acc, p)) }.onSuccess { m -> replies = m.filter { !it.mine }.map { it.at } }
            delay(POLL_MS)
        }
    }
    val steps = ConnectProgress.steps(g, replies = replies, status = status, joinedAt = joinedAt)
    val quota = target.accountId?.let { id -> if (queue.entries.containsKey(id)) queue.entries[id]?.q.chip() else ConnectQuota.LOADING } ?: ConnectQuota.MISSING
    val data = ConnectLiveData(account?.label ?: pick?.label ?: target.agentId, target.accountId ?: target.agentId, pick?.accountEmail, steps, g.created, quota)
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
