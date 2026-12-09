package com.hengxin.aioa.ui.groupinfo

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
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
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxPerm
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

private enum class Step(val title: String) { PICK("接入 Agent"), LINE("把这句话发给它"), DONE("接入成功") }
private val FAMILIES = listOf(AgentFamily.CLOUD, AgentFamily.LOCAL)
private val FAMILY_ICON = mapOf(AgentFamily.CLOUD to "cloud", AgentFamily.LOCAL to "laptop")
private const val CLIP_LABEL = "接入 Agent"

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与 agent_joined 帧对上; 没复制过的关页时收回
private class Cred(val kind: AgentKind, val ref: String, val line: String) {
    var copied by mutableStateOf(false)
}

/**
 * 群成员的 + → 接入 Agent (#534, 同 Web AgentConnect; 主人: "只能点击关闭才能关闭, 需小心误触"; "UI 要非常简洁"): 选云 / 本地 → 一句话与复制 → 正在等待接入 → 已接入。
 * 返回键不关 (GsStack.back), 只有右上的关闭; 第二步进来才颁发, 每种只颁一次; 不问名字与产品。canPoll: 只有群主能接定时巡群。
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
    val asked = remember { mutableSetOf<AgentKind>() }
    var err by remember { mutableStateOf<String?>(null) }
    var joined by remember { mutableStateOf("") }
    val kind = if (family == AgentFamily.LOCAL) AgentKind.LOCAL else AgentKind.cloud(if (canPoll) mode else CloudMode.USER)
    val close = {
        val unused = creds.values.filter { !it.copied }
        model.viewModelScope.launch {
            unused.forEach { u -> if (u.kind.token) api.revoke(u.ref) else model.groups.directory.removeAgent(group, u.ref) }
        }
        onClose()
    }
    // 颁发放在 viewModelScope: 换 tab 或换种类不取消正在发的请求, 否则 asked 记过的那种再也拿不到一句话
    LaunchedEffect(step, kind) {
        if (step != Step.LINE || !asked.add(kind)) return@LaunchedEffect
        err = null
        model.viewModelScope.launch { issue(model, api, group, kind).onSuccess { creds[kind] = it }.onFailure { err = it.message } }
    }
    LaunchedEffect(AgentJoins.version) {
        val f = AgentJoins.last ?: return@LaunchedEffect
        if (creds.values.any { it.ref == f.ref }) {
            joined = f.name
            step = Step.DONE
        }
    }
    KitPage(step.title, actions = { HxButton(onClick = close, variant = HxButtonVariant.Ghost, icon = "x") }) {
        when (step) {
            Step.PICK -> {
                KitRowGroup {
                    FAMILIES.forEach { f ->
                        KitRow(
                            f.label, selected = family == f, lead = { GlassGlyph(FAMILY_ICON.getValue(f)) },
                            end = if (family == f) ({ Icon("check", c.accent, 18.dp) }) else null, onClick = { family = f },
                        )
                    }
                }
                KitActions(listOf(KitButton("确定", KitTone.Primary) { done -> step = Step.LINE; done() }))
            }
            Step.LINE -> {
                if (family == AgentFamily.CLOUD && canPoll) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CloudMode.entries.forEach { m -> Chip(m.tab, mode == m) { mode = m } }
                }
                if (family == AgentFamily.CLOUD) KitText(kind.line, color = c.textSecondary)
                val cred = creds[kind]
                when {
                    cred != null -> {
                        CodeBlock(cred.line, lineNumbers = false, wrap = true)
                        KitActions(listOf(KitButton("复制", KitTone.Primary, icon = "copy") { done -> copySecret(context, cred.line); cred.copied = true; done() }))
                    }
                    err != null -> KitNotice(err!!, KitTone.Danger)
                    else -> Spinner()
                }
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
private suspend fun issue(model: ChatModel, api: CtxApi, group: String, kind: AgentKind): Result<Cred> =
    if (kind.token) {
        api.issue(CtxGrantCreate(null, CtxScope.Room(group), kind.perms.mapNotNull { CtxPerm.of(it) }, kind = kind)).map { r ->
            CtxGrants.mine?.let { CtxGrants.set(it + r.grant) }
            Cred(kind, r.grant.id, r.prompt)
        }
    } else {
        model.groups.directory.addAgent(group, null, listOf(group)).map { r ->
            OneTimePrompts.put(r)
            Cred(kind, r.agent.keyId, r.prompt)
        }
    }

// 一句话里带凭据: 复制时标为敏感内容, 剪贴板预览不显示
private fun copySecret(context: Context, text: String) {
    val clip = ClipData.newPlainText(CLIP_LABEL, text)
    clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
    Capsule.show("已复制")
}
