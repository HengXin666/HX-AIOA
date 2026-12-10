package com.hengxin.aioa.ui.groupinfo

import com.hengxin.aioa.ui.clipWrite
import com.hengxin.aioa.kit.KitCopy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewModelScope
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.AgentBrand
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentProduct
import com.hengxin.aioa.proto.CloudProduct
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.CtxProduct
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

// 同 Web connect-model: 两个 tab 都先点用的是哪个产品; 只教 Agent 怎么接进群, 要它做什么由群里的人 @ 它说; 只有定时巡群写每轮任务 (#571)
private const val PRODUCT_PICK = "你用的是哪个"
private const val USER_NOTE = "接入后在群里 @ 它下指令"
private const val POLL_TASK = "每轮做什么"
private const val POLL_HINT = "比如: 看 linux.do 最新帖子, 挑出福利, 开源项目和 AI 资讯发到本群, 跳过广告; 没有新的就不出声"
private val TAG_ICON = 18.dp
private val FAMILY_TABS = listOf(AgentFamily.CLOUD, AgentFamily.LOCAL).map { KitTab(it.wire, it.label) }

// 一格一句话: 每种 Agent 按产品各一格 ("<种类>:<产品>"); 换格时没复制的那句收回
private fun slotOf(kind: AgentKind, product: AgentProduct?): String? = product?.let { "${kind.wire}:${it.wire}" }
private fun kindOf(slot: String): AgentKind = AgentKind.of(slot.substringBefore(':')) ?: AgentKind.CLOUD_USER
private fun productOf(slot: String): AgentProduct? = kindOf(slot).family.products.firstOrNull { it.wire == slot.substringAfter(':') }

// 产品与品牌标不同名的 (同 Web BRAND_OF): DSH 用 DeepSeek 的标, ChatGPT 用 OpenAI 的标 (同 Codex), Meta Muse 用 Meta 的标
private val BRAND_OF: Map<AgentProduct, AgentBrand> = mapOf(CtxProduct.DSH to AgentBrand.DEEPSEEK, CloudProduct.CHATGPT to AgentBrand.CODEX, CloudProduct.MUSE to AgentBrand.META)

/** tag 上的品牌图标; 兜底的 其他 没有 (画终端图标)。 */
private fun productBrand(p: AgentProduct): AgentBrand? = BRAND_OF[p] ?: AgentBrand.entries.firstOrNull { it.name.equals(p.wire, ignoreCase = true) }

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与 agent_joined 帧对上; 没复制过的关页或换格时收回
private class Cred(val slot: String, val ref: String, val line: String) {
    var copied by mutableStateOf(false)
}

/**
 * 会话输入卡 + 或群成员的 + → 接入 Agent (#534 #565 #571, 同 Web AgentConnect; 主人: "本地 Agent 只需要进行接入, 不需要说什么让他做什么"):
 * 顶部 云 Agent | 本地 Agent; 两边都先点用的是哪个, 本地与用户触发点了就给那句话, 定时巡群写了每轮任务才颁发。返回键不关 (GsStack.back), 只有右上的关闭。canPoll: 只有群主能接定时巡群。
 */
@Composable
internal fun AgentConnectPage(model: ChatModel, group: String, canPoll: Boolean, onClose: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    val c = Aioa.colors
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
    val kind = if (family == AgentFamily.LOCAL) AgentKind.LOCAL else AgentKind.cloud(if (canPoll) mode else CloudMode.USER)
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
    KitPage(if (joined.isEmpty()) com.hengxin.aioa.Constants.CONNECT_AGENT else "接入成功", actions = { HxButton(onClick = close, variant = HxButtonVariant.Ghost, icon = "x") }) {
        if (joined.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon("circle-check", c.success, 48.dp)
                Text("$joined 已接入", c.text, 16)
            }
            KitActions(listOf(KitButton("完成", KitTone.Primary) { done -> close(); done() }))
        } else {
            val line: @Composable () -> Unit = {
                when {
                    cred != null -> KitCopy(cred.line, field = true, multiline = true, label = "复制", write = { clipWrite(context, it, sensitive = true) }, onCopied = { cred.copied = true })
                    slot != null && busy == slot -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Spinner()
                        Text("正在生成", c.textSecondary, 13)
                    }
                }
                err?.let { KitNotice(it, KitTone.Danger) }
                if (cred?.copied == true) Row(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                    Spinner()
                    Text("正在等待接入", c.textSecondary, 14)
                }
            }
            KitTabs(FAMILY_TABS, family.wire, { id -> family = AgentFamily.entries.first { it.wire == id } }) {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    val pick: @Composable () -> Unit = {
                        KitText(PRODUCT_PICK, color = c.textSecondary)
                        KitChips(
                            family.products, { it == product }, { it.title }, { picked[family] = it }, wrap = true,
                            icon = { if (productBrand(it) == null) "square-terminal" else null },
                            lead = { p -> productBrand(p)?.let { b -> @Composable { BrandAvatar(b, TAG_ICON) } } },
                        )
                    }
                    if (family == AgentFamily.CLOUD) {
                        if (canPoll) KitSegment(CloudMode.entries, mode, { it.tab }, { mode = it })
                        KitText(kind.line, color = c.textSecondary)
                        pick()
                        if (product != null && kind == AgentKind.CLOUD_POLL) {
                            Field(task, { v -> if (cred?.copied != true) { slot?.let { forget(it) }; task = v } }, Modifier.fillMaxWidth(), label = POLL_TASK, placeholder = POLL_HINT, singleLine = false, minLines = 3, maxLines = 6, enabled = cred?.copied != true && busy != slot)
                            if (cred == null && busy != slot) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                HxButton("生成一句话", onClick = { slot?.let { make(it) } }, enabled = task.isNotBlank())
                            }
                            line()
                        } else if (product != null) {
                            line()
                            Text(USER_NOTE, c.textSecondary, 12)
                        }
                    } else {
                        pick()
                        if (product != null) line()
                    }
                }
            }
        }
    }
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
