package com.hengxin.aioa.ui.groupinfo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.CtxProduct
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.agents.OneTimePrompts
import com.hengxin.aioa.ui.agents.PollDraft
import com.hengxin.aioa.ui.agents.PollForm
import com.hengxin.aioa.ui.ctx.CtxApi
import com.hengxin.aioa.ui.ctx.CtxGrants
import kotlinx.coroutines.launch

private const val F_NAME = "name"
const val POLL_OWNER_ONLY = "只有群主能接入定时巡群的云 Agent, 它用群密钥读写本群。"

/**
 * 群成员 + 里选了接入本地 / 云 Agent 就推到这页 (#534, 同 Web AgentConnect): 本地选产品与名字, 云 Agent 两个 tab (用户触发 | 定时巡群), 每个 tab 一行说明;
 * 范围就是本群, 权限取这种 Agent 的上限 (协议种类表)。生成后换成只给一句话接入的结果页。canPoll: 只有群主能接定时巡群。
 */
@Composable
internal fun AgentConnectPage(model: ChatModel, group: String, family: AgentFamily, canPoll: Boolean, onDone: (GsPage.Connected) -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf(CloudMode.USER) }
    var product by remember { mutableStateOf(CtxProduct.DEFAULT) }
    var name by remember { mutableStateOf("") }
    var poll by remember(group) { mutableStateOf(PollDraft()) }
    var err by remember { mutableStateOf<String?>(null) }
    val kind = if (family == AgentFamily.LOCAL) AgentKind.LOCAL else AgentKind.cloud(mode)
    // 名字还是某个产品名 (或空) 时跟着换产品, 用户改过就不动
    val pick = { p: CtxProduct ->
        if (name.isEmpty() || CtxProduct.entries.any { it.title == name }) name = if (p == CtxProduct.OTHER) "" else p.title
        product = p
    }
    val create: (() -> Unit) -> Unit = { done ->
        val who = (if (kind == AgentKind.CLOUD_POLL) poll.name else name).trim()
        if (who.isEmpty()) {
            err = "先写它叫什么"
            done()
        } else scope.launch {
            err = null
            if (kind.token) {
                val req = CtxGrantCreate(who, CtxScope.Room(group), kind.perms.mapNotNull { CtxPerm.of(it) }, kind = kind, product = product.takeIf { kind == AgentKind.LOCAL })
                api.issue(req).onSuccess { r ->
                    CtxGrants.mine?.let { CtxGrants.set(it + r.grant) }
                    onDone(GsPage.Connected(r.grant.name, kind, r.prompt))
                }.onFailure { err = it.message }
            } else {
                model.groups.directory.addAgent(group, who, listOf(group), task = poll.task.trim().ifEmpty { null }, mode = poll.mode).onSuccess { r ->
                    OneTimePrompts.put(r)
                    onDone(GsPage.Connected(r.agent.name, kind, r.prompt))
                }.onFailure { err = it.message }
            }
            done()
        }
    }
    KitPage("接入${family.label}", subtitle = family.line, onBack = onBack) {
        if (family == AgentFamily.LOCAL) {
            KitText(kind.line, color = Aioa.colors.textSecondary)
            KitBlock("产品", icon = "terminal") {
                KitRowGroup {
                    CtxProduct.entries.forEachIndexed { i, p ->
                        KitRow(p.title, p.hint, divider = i > 0, value = if (p == product) "已选" else null, valueTone = KitTone.Primary, onClick = { pick(p) })
                    }
                }
            }
            NameForm(name) { name = it }
        } else {
            KitTabs(CloudMode.entries.map { KitTab(it.wire, it.tab) }, mode.wire, { id -> CloudMode.entries.firstOrNull { it.wire == id }?.let { mode = it; err = null } }) { id ->
                val m = CloudMode.entries.firstOrNull { it.wire == id } ?: CloudMode.USER
                KitText(AgentKind.cloud(m).line, color = Aioa.colors.textSecondary)
                when {
                    m == CloudMode.USER -> NameForm(name) { name = it }
                    canPoll -> PollForm(poll) { poll = it }
                    else -> KitNotice(POLL_OWNER_ONLY, KitTone.Muted)
                }
            }
        }
        err?.let { KitNotice(it, KitTone.Danger, title = "没有生成") }
        if (kind != AgentKind.CLOUD_POLL || canPoll) KitActions(listOf(KitButton("生成一句话接入", KitTone.Primary, icon = "sparkles", run = create)))
    }
}

@Composable
private fun NameForm(name: String, set: (String) -> Unit) {
    KitForm(listOf(KitField(F_NAME, "叫什么", placeholder = "在群里显示的名字", hint = "群里 @ 它时用这个名字")), mapOf(F_NAME to name), { _, v -> set(v.toString().take(Ctx.NAME_MAX)) })
}
