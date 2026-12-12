package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.ui.cloudagent.AccountQuota
import com.hengxin.aioa.ui.cloudagent.CaBody
import com.hengxin.aioa.ui.cloudagent.CaChat
import com.hengxin.aioa.ui.cloudagent.CaMessage
import com.hengxin.aioa.ui.cloudagent.CaQuotaAccount
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.cloudagent.CloudAccountAvatar
import kotlinx.coroutines.delay

// 等待接入时每隔多久重读对话 (#647, 同 Web ConnectLive)
private const val POLL_MS = 2500L

/** 切点 ui.connect.live (#647, 同 Web ConnectLive): 自动接入后等待, 就地看账号状态, 剩余额度与接入对话的实时消息, 可跳到云 Agent 里的完整对话。 */
@Composable
internal fun ConnectLive(target: CtxGrantTarget, pick: ConnectTarget?, name: String, onOpen: (List<String>) -> Unit) {
    val c = Aioa.colors
    val ctx = LocalContext.current.applicationContext
    val ca = remember { CloudAgentApi(ctx) }
    var msgs by remember { mutableStateOf<List<CaMessage>?>(null) }
    var quota by remember { mutableStateOf<CaQuotaAccount?>(null) }
    var quotaLoaded by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf(pick?.status) }
    val list = rememberLazyListState()
    // 消息, 状态与额度一起随轮询刷新
    LaunchedEffect(target) {
        while (true) {
            val acc = target.accountId
            // 没有对话 (旧网关没回 projectId) 就按空, 不一直转圈
            if (acc != null && target.projectId != null) runCatching { ca.messages(CaChat(target.gateway, acc, target.projectId!!)) }.onSuccess { msgs = it } else msgs = emptyList()
            ca.workspaceAgents(target.gateway).onSuccess { l -> status = l.firstOrNull { it.id == target.agentId }?.status }
            if (acc != null) runCatching { ca.quota(target.gateway, acc) }.onSuccess { quota = it }
            quotaLoaded = true
            delay(POLL_MS)
        }
    }
    LaunchedEffect(msgs?.size) { msgs?.let { if (it.isNotEmpty()) list.scrollToItem(it.size - 1) } }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        KitRowGroup {
            KitRow(
                title = name.ifEmpty { pick?.label ?: target.agentId },
                sub = listOfNotNull(pick?.gatewayName, pick?.groupName).joinToString(" · "),
                status = ConnectWs.targetStatusLabel(status),
                lead = { CloudAccountAvatar(target.accountId ?: target.agentId, 36.dp) },
            )
        }
        AccountQuota(quotaLoaded, quota)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Spinner()
            Text("${ConnectWs.LIVE_TITLE} · 正在等待接入", c.textSecondary, 12, Modifier.weight(1f))
            HxButton(ConnectWs.LIVE_OPEN, onClick = { onOpen(ConnectWs.path(target)) }, variant = HxButtonVariant.Ghost)
        }
        val m = msgs
        when {
            m == null -> KitLoading(rows = 2)
            m.isEmpty() -> KitQuiet(ConnectWs.LIVE_EMPTY)
            else -> LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp), state = list, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(m, key = { it.id }) { x ->
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (x.mine) Alignment.End else Alignment.Start) {
                        Text(if (x.mine) "我" else (pick?.label ?: "Agent"), c.textSecondary, 11)
                        CaBody(x, c.text)
                    }
                }
            }
        }
    }
}
