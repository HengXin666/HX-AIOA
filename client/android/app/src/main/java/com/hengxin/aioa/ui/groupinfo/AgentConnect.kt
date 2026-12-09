package com.hengxin.aioa.ui.groupinfo

import com.hengxin.aioa.ui.clipWrite
import com.hengxin.aioa.kit.KitCopy
import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewModelScope
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.CtxProduct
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

private enum class Step(val title: String) { PICK(com.hengxin.aioa.Constants.CONNECT_AGENT), LINE("把这句话发给它"), DONE("接入成功") }
private val FAMILIES = listOf(AgentFamily.CLOUD, AgentFamily.LOCAL)
private val FAMILY_ICON = mapOf(AgentFamily.CLOUD to "cloud", AgentFamily.LOCAL to "laptop")
// 同 Web connect-model TASK_HINT
private val TASK_HINT = mapOf(
    AgentKind.LOCAL to "比如: 被 @ 时按群里说的改这个仓库的代码, 改完开 PR",
    AgentKind.CLOUD_USER to "比如: 把本群今天的讨论整理成纪要发回来",
    AgentKind.CLOUD_POLL to "比如: 看 linux.do 最新帖子, 挑出福利, 开源项目和 AI 资讯发到本群, 跳过广告; 没有新的就不出声",
)

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与 agent_joined 帧对上; 没复制过的关页时收回
private class Cred(val kind: AgentKind, val ref: String, val line: String) {
    var copied by mutableStateOf(false)
}

/**
 * 会话输入卡 + 或群成员的 + → 接入 Agent (#534 #565, 同 Web AgentConnect; 主人: "只能点击关闭才能关闭, 需小心误触"; "UI 要非常简洁"): 选云 / 本地 → 一句话与复制 → 正在等待接入 → 已接入。
 * 返回键不关 (GsStack.back), 只有右上的关闭; 第二步主人写任务 (本地再选产品, #571) 后点 生成一句话 才颁发; 不问名字。canPoll: 只有群主能接定时巡群。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AgentConnectPage(model: ChatModel, group: String, canPoll: Boolean, onClose: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    val c = Aioa.colors
    var step by remember { mutableStateOf(Step.PICK) }
    var family by remember { mutableStateOf(AgentFamily.CLOUD) }
    var mode by remember { mutableStateOf(CloudMode.USER) }
    val creds = remember { mutableStateMapOf<AgentKind, Cred>() }
    var err by remember { mutableStateOf<String?>(null) }
    var task by remember { mutableStateOf("") }
    var product by remember { mutableStateOf(CtxProduct.CLAUDE) }
    var busy by remember { mutableStateOf(false) }
    var joined by remember { mutableStateOf("") }
    val kind = if (family == AgentFamily.LOCAL) AgentKind.LOCAL else AgentKind.cloud(if (canPoll) mode else CloudMode.USER)
    val close = {
        val unused = creds.values.filter { !it.copied }
        model.viewModelScope.launch {
            unused.forEach { u -> if (u.kind.token) api.revoke(u.ref) else model.groups.directory.removeAgent(group, u.ref) }
        }
        onClose()
    }
    // 颁发放在 viewModelScope: 换种类不取消正在发的请求
    val generate = {
        err = null
        busy = true
        val k = kind
        model.viewModelScope.launch {
            issue(model, api, group, k, task, product).onSuccess { creds[k] = it }.onFailure { err = it.message }
            busy = false
        }
    }
    // 没复制前改了内容: 收回旧的, 重新生成
    val edit = { fn: () -> Unit ->
        val old = creds[kind]
        if (old?.copied != true) {
            if (old != null) {
                creds.remove(kind)
                model.viewModelScope.launch { if (old.kind.token) api.revoke(old.ref) else model.groups.directory.removeAgent(group, old.ref) }
            }
            fn()
        }
    }
    LaunchedEffect(AgentJoins.version) {
        val f = AgentJoins.last ?: return@LaunchedEffect
        if (creds.values.any { it.ref == f.ref }) {
            joined = f.name
            step = Step.DONE
        }
    }
    KitPage(if (step == Step.LINE && creds[kind] == null) "交代任务" else step.title, actions = { HxButton(onClick = close, variant = HxButtonVariant.Ghost, icon = "x") }) {
        when (step) {
            Step.PICK -> {
                // 两行各带一句说明, 点即进下一步 (#569: 原来只有两个名字和 "确定", 看着像没加载出来)
                KitRowGroup {
                    FAMILIES.forEach { f ->
                        KitRow(f.label, f.line, lead = { GlassGlyph(FAMILY_ICON.getValue(f)) }, end = { MetaChevron() }, onClick = { family = f; step = Step.LINE })
                    }
                }
            }
            Step.LINE -> {
                if (family == AgentFamily.CLOUD && canPoll) KitSegment(CloudMode.entries, mode, { it.tab }, { m -> edit { mode = m } })
                if (family == AgentFamily.LOCAL) KitSegment(CtxProduct.entries, product, { it.title }, { p -> edit { product = p } })
                KitText(kind.line, color = c.textSecondary)
                val cred = creds[kind]
                Field(task, { v -> edit { task = v } }, Modifier.fillMaxWidth(), label = if (kind == AgentKind.CLOUD_POLL) "每轮做什么" else "让它做什么", placeholder = TASK_HINT.getValue(kind), singleLine = false, minLines = 3, maxLines = 6, enabled = cred?.copied != true)
                if (cred != null) {
                    KitCopy(cred.line, field = true, multiline = true, label = "复制", write = { clipWrite(context, it, sensitive = true) }, onCopied = { cred.copied = true })
                } else {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        HxButton("生成一句话", onClick = { generate() }, enabled = task.isNotBlank() && !busy, loading = busy)
                    }
                }
                err?.let { KitNotice(it, KitTone.Danger) }
                if (cred?.copied == true) Row(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                    Spinner()
                    Text("正在等待接入", c.textSecondary, 14)
                }
            }
            Step.DONE -> {
                Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon("circle-check", c.success, 48.dp)
                    Text("$joined 已接入", c.text, 16)
                }
                KitActions(listOf(KitButton("完成", KitTone.Primary) { done -> close(); done() }))
            }
        }
    }
}

// 本地 Agent 与用户触发拿外接令牌 (名字服务端给), 定时巡群拿群密钥 (可读本群, 完整接入)
private suspend fun issue(model: ChatModel, api: CtxApi, group: String, kind: AgentKind, task: String, product: CtxProduct): Result<Cred> =
    if (kind.token) {
        val p = if (kind == AgentKind.LOCAL) product else null
        api.issue(CtxGrantCreate(null, CtxScope.Room(group), kind.perms.mapNotNull { CtxPerm.of(it) }, kind = kind, product = p, task = task.trim())).map { r ->
            CtxGrants.mine?.let { CtxGrants.set(it + r.grant) }
            Cred(kind, r.grant.id, r.prompt)
        }
    } else {
        model.groups.directory.addAgent(group, null, listOf(group), task = task).map { r ->
            OneTimePrompts.put(r)
            Cred(kind, r.agent.keyId, r.prompt)
        }
    }

