package com.hengxin.aioa.ui.groupinfo

import com.hengxin.aioa.ui.clipWrite
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewModelScope
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentProduct
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.products
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.agents.OneTimePrompts
import com.hengxin.aioa.ui.ctx.CtxApi
import com.hengxin.aioa.ui.ctx.CtxGrants
import kotlinx.coroutines.launch

/** 服务端说某个凭据第一次被用上了 (agent_joined 帧, #534): 接入页据此结束等待, 群资料据此重拉在读。 */
object AgentJoins {
    var version by mutableIntStateOf(0)
        private set
    var last: ServerFrame.AgentJoined? = null
        private set

    fun put(f: ServerFrame.AgentJoined) {
        last = f
        version++
    }
}

// 一格一句话: 每种 Agent 按产品各一格 ("<种类>:<产品>"); 换格时没复制的那句收回
private fun slotOf(kind: AgentKind, product: AgentProduct?): String? = product?.let { "${kind.wire}:${it.wire}" }
private fun kindOf(slot: String): AgentKind = AgentKind.of(slot.substringBefore(':')) ?: AgentKind.CLOUD_USER
private fun productOf(slot: String): AgentProduct? = kindOf(slot).family.products.firstOrNull { it.wire == slot.substringAfter(':') }

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与 agent_joined 帧对上; 没复制过的关页或换格时收回
private class Cred(val slot: String, val ref: String, val line: String) {
    var copied by mutableStateOf(false)
}

/**
 * 会话输入卡 + 或群成员的 + → 接入 Agent (#534 #565 #571, 同 Web AgentConnect; 主人: "本地 Agent 只需要进行接入, 不需要说什么让他做什么"):
 * 状态与颁发在这里, 画法在 AgentConnectView (截图测试同一份)。返回键不关 (GsStack.back), 只有右上的关闭。canPoll: 只有群主能接定时巡群。
 */
@Composable
internal fun AgentConnectPage(model: ChatModel, group: String, canPoll: Boolean, onClose: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    var family by remember { mutableStateOf(AgentFamily.CLOUD) }
    var mode by remember { mutableStateOf(CloudMode.USER) }
    // 两个 tab 各记各点的产品, 换 tab 回来还在
    val picked = remember { mutableStateMapOf<AgentFamily, AgentProduct>() }
    var task by remember { mutableStateOf("") }
    val creds = remember { mutableStateMapOf<String, Cred>() }
    val pending = remember { mutableSetOf<String>() }
    var busy by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var joined by remember { mutableStateOf("") }
    val kind = ConnectView(family, mode, canPoll).kind
    val product = picked[family]
    val slot = slotOf(kind, product)
    val current by rememberUpdatedState(slot)
    val cred = slot?.let { creds[it] }
    val drop = { d: Cred -> model.viewModelScope.launch { if (kindOf(d.slot).token) api.revoke(d.ref) else model.groups.directory.removeAgent(group, d.ref) } }
    // 颁发放在 viewModelScope: 换格不取消正在发的请求, 回来时已不在这一格就收回
    val make = { s: String ->
        if (pending.add(s)) {
            err = null
            busy = s
            val t = task
            model.viewModelScope.launch {
                issue(model, api, group, s, t).onSuccess { if (current == s) creds[s] = it else drop(it) }.onFailure { if (current == s) err = it.message }
                pending.remove(s)
                if (busy == s) busy = null
            }
        }
    }
    val forget = { s: String -> creds[s]?.takeIf { !it.copied }?.let { creds.remove(s); drop(it) } }
    val close = {
        creds.values.filter { !it.copied }.forEach { drop(it) }
        onClose()
    }
    // 到了一格就颁发 (定时巡群除外), 离开时收回没复制的那句
    DisposableEffect(slot) {
        if (slot != null && kindOf(slot) != AgentKind.CLOUD_POLL && creds[slot] == null) make(slot)
        onDispose { slot?.let { forget(it) } }
    }
    LaunchedEffect(AgentJoins.version) {
        val f = AgentJoins.last ?: return@LaunchedEffect
        if (creds.values.any { it.ref == f.ref }) joined = f.name
    }
    AgentConnectView(
        ConnectView(family, mode, canPoll, product, task, cred?.line, slot != null && busy == slot, cred?.copied == true, err, joined),
        onFamily = { family = it },
        onMode = { mode = it },
        onPick = { picked[family] = it },
        onTask = { v -> if (cred?.copied != true) { slot?.let { forget(it) }; task = v } },
        onMake = { slot?.let { make(it) } },
        onCopied = { cred?.copied = true },
        onClose = close,
        write = { clipWrite(context, it, sensitive = true) },
    )
}

// 本地 Agent 与用户触发拿外接令牌 (名字服务端给), 定时巡群拿群密钥 (可读本群, 完整接入, 每轮任务是主人写的); 都带主人点的产品
private suspend fun issue(model: ChatModel, api: CtxApi, group: String, slot: String, task: String): Result<Cred> {
    val kind = kindOf(slot)
    return if (kind.token) {
        api.issue(CtxGrantCreate(null, CtxScope.Room(group), kind.perms.mapNotNull { CtxPerm.of(it) }, kind = kind, product = productOf(slot))).map { r ->
            CtxGrants.mine?.let { CtxGrants.set(it + r.grant) }
            Cred(slot, r.grant.id, r.prompt)
        }
    } else {
        model.groups.directory.addAgent(group, null, listOf(group), task = task.trim(), product = productOf(slot)?.wire).map { r ->
            OneTimePrompts.put(r)
            Cred(slot, r.agent.keyId, r.prompt)
        }
    }
}
