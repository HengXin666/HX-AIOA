package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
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
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.link.NavTarget
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.proto.CtxPollAgent
import com.hengxin.aioa.proto.MentionDeliveries
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.PushBus
import com.hengxin.aioa.ui.cloudagent.CA_PLUGIN
import com.hengxin.aioa.ui.cloudagent.CaAccount
import com.hengxin.aioa.ui.cloudagent.CaEvent
import com.hengxin.aioa.ui.cloudagent.CaQuotaQueue
import com.hengxin.aioa.ui.cloudagent.CaRun
import com.hengxin.aioa.ui.cloudagent.ChatHost
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.ui.cloudagent.CloudAgentChat
import com.hengxin.aioa.ui.cloudagent.rememberCloudStream
import com.hengxin.aioa.ui.ctx.CtxApi
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitOverlay
import com.hengxin.hxui.KitOverlayKind
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch

// 临时对话的高度: 嵌对话时给定高, 让对话自己滚
private val SHEET_H = 620.dp
private const val EVENT_BUFFER = 64

/** 自己发的 @ 的投递状态 (#661, 切点 agent.mention.status): 消息在屏上时取一次, 之后跟服务端推的 mention_status 帧 (#1169, 同 Web useMentionDeliveries), 不再定时问。 */
@Composable
internal fun rememberDeliveries(channel: String, seq: Long): List<MentionDelivery> {
    val ctx = LocalContext.current.applicationContext
    val items by produceState<List<MentionDelivery>?>(null, channel, seq) {
        val api = CtxApi(ctx)
        val pushed = HashMap<String, MentionDelivery>()
        suspend fun ask() {
            api.mentionStatus(channel, seq).onSuccess { value = MentionDeliveries.merge(it, pushed) }.onFailure { if (value == null) value = emptyList() }
        }
        launch { ask() }
        launch { PushBus.onReconnect { if (MentionDeliveries.onReconnect(value)) ask() } }
        PushBus.frames.collect { f ->
            if (f !is ServerFrame.MentionStatus || f.channel != channel) return@collect
            if (f.seq == seq) pushed[f.item.id] = f.item
            val r = MentionDeliveries.onPush(value, seq, f.seq, f.item)
            value = r.items
            if (r.refetch) launch { ask() }
        }
    }
    return items.orEmpty()
}

/** 气泡下面的投递状态行; 点一颗开临时对话。 */
@Composable
internal fun DeliveryLine(channel: String, seq: Long, onOpen: (MentionDelivery) -> Unit) {
    MentionDeliveryLine(rememberDeliveries(channel, seq), onOpen)
}

/** Agent 的次行: 种类与谁接入, 没接入的再标一句。 */
// 同 Web AgentChat: 种类 · 模式 (只读 / 桥接 / 读写, #672; 没接入写未接入) · 谁接入
internal fun botSub(b: CtxChatBot): String = "${b.kind?.title ?: AgentKinds.UNKNOWN} · ${AgentKinds.railTag(b.joined, b.canMention, b.mode)} · ${b.issuer.name} 接入"

/**
 * 切点 ui.chat.agent.chat (#661, 同 Web AgentChat): 临时窗口 (KitOverlay 底部弹层, 右上 X), 画法在 app/src/pages 的 AgentChatView; 是我接入且接了网关账号的就地嵌云 Agent 插件的对话,
 * "打开完整对话" 去云 Agent 页; 别人接入的或没有单独对话的写一句在哪里和它说话, 送达失败时不写 (MentionDeliveries.note); quote 是被点的那条群消息, 回显在状态下面。
 */
@Composable
internal fun AgentChatSheet(bot: CtxChatBot?, name: String, status: MentionDelivery?, quote: String? = null, poll: CtxPollAgent? = null, onClose: () -> Unit) {
    val target = bot?.target?.takeIf { bot.issuer.id == Me.uid }
    val title = bot?.name ?: name
    // 嵌的对话里 Agent 用网关账号自己的名字, 次行写明是哪个账号 (同 Web AgentChat)
    var account by remember { mutableStateOf<String?>(null) }
    KitOverlay(onClose, KitOverlayKind.Sheet) {
        AgentChatView(
            title, MentionDeliveries.sub(bot?.let(::botSub) ?: poll?.let { AgentKinds.pollSub(it.taskTitle != null) }.orEmpty(), account, title), status,
            onOpenFull = target?.let { t -> { onClose(); NavRouter.open(NavTarget.Plugin(CA_PLUGIN, ConnectWs.path(t))) } },
            onClose = onClose,
            modifier = if (target != null) Modifier.height(SHEET_H) else Modifier,
            note = pollNote(poll, status) ?: MentionDeliveries.note(bot?.canMention, bot?.target != null, status?.state == MentionState.FAILED),
            chat = target?.let { t -> { m -> TargetChat(t, m) { account = it } } },
            quote = quote,
        )
    }
}

/** 定时巡群接了网关账号 (#754, 同 Web AgentChat): 写 @ 转进了它哪个任务对话; 任务对话在群主的网关账号里, 成员打不开, 不给跳转; 送达失败时照失败原因, 返回 null。 */
private fun pollNote(poll: CtxPollAgent?, status: MentionDelivery?): String? {
    val title = poll?.taskTitle ?: return null
    if (status?.state == MentionState.FAILED) return null
    return MentionDeliveries.pollNote(title, status?.state == MentionState.DELIVERED || status?.state == MentionState.REPLIED)
}

/** 就地嵌的云 Agent 对话 (同 ConnectLive 下半截, 不画接入进度): 找到接的账号, 收实时事件, 画插件的 CloudAgentChat。 */
@Composable
private fun TargetChat(target: CtxGrantTarget, modifier: Modifier, onAccount: (String?) -> Unit) {
    val gw = target.gateway
    val ctx = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val ca = remember { CloudAgentApi(ctx) }
    var account by remember { mutableStateOf<CaAccount?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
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
        err = null
        runCatching { ca.accounts(gw) }.onSuccess { l -> account = l.accounts.firstOrNull { it.id == target.accountId }; onAccount(account?.label); if (account == null) err = "云 Agent 里没有找到接入的账号" }.onFailure { err = it.message ?: "读取失败" }
        target.accountId?.let { queue.fetchOne(it) }
        loadRuns()
    }
    val a = account
    when {
        a != null -> CloudAgentChat(
            ChatHost(
                ca, gw, queue.entries[a.id], runs, null, events, stream, null, keep = true, visible = true, embedded = true,
                onNotify = {}, onBack = {}, onInfo = {}, onSent = { loadRuns() }, onSettled = { loadRuns(); scope.launch { queue.fetchOne(a.id) } },
            ),
            a, session, { session = it }, modifier,
        )
        err != null -> KitError(err!!, modifier, title = "读不到这个账号", onRetry = { reload++ })
        else -> KitLoading(modifier, rows = 4)
    }
}
