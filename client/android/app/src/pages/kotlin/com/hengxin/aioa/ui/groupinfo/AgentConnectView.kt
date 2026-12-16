package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AgentBrand
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitCopy
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentConnect
import com.hengxin.aioa.ui.cloudagent.CloudAccountAvatar
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.AgentProduct
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CloudProduct
import com.hengxin.aioa.proto.ConnectProgress
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.proto.ConnectRoutes
import com.hengxin.aioa.proto.ConnectStep
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWorkspace
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxProduct
import com.hengxin.aioa.proto.picks
import com.hengxin.aioa.proto.shown
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.AgentTemplate
import com.hengxin.aioa.proto.ConnectTemplates

// 接入 Agent 页的画法 (#534 #571 #572 #586): App 的 AgentConnectPage 管状态与颁发, 这里只按 ConnectView 排版; :ui 的截图测试也编这个文件, 截的就是真页面
// 同 Web connect-model: 两个 tab 都先点用的是哪个产品, 再给名称与默认收起的高级设置 (表在 proto/AgentConnect); 每种都有任务框 (接法表 ConnectRoutes, #693); 都点 生成一句话 才颁发
private const val PRODUCT_PICK = "你用的是哪个"
private const val DONE_TITLE = "接入成功"
private val TAG_ICON = 18.dp
// 账号列表限高 (#654 盲审): 100 个账号时名称输入仍在一屏内, 列表自己滚
private val TARGET_LIST_MAX = 232.dp
private val FAMILY_TABS = listOf(AgentFamily.CLOUD, AgentFamily.LOCAL).map { KitTab(it.wire, it.label) }

// 产品与品牌标不同名的 (同 Web BRAND_OF): DSH 用 DeepSeek 的标, ChatGPT 用 OpenAI 的标 (同 Codex), Meta Muse 与 Muse Code 用 Meta 的标
private val BRAND_OF: Map<AgentProduct, AgentBrand> = mapOf(CtxProduct.DSH to AgentBrand.DEEPSEEK, CtxProduct.MUSE to AgentBrand.META, CloudProduct.CHATGPT to AgentBrand.CODEX, CloudProduct.MUSE to AgentBrand.META)

/** tag 上的品牌图标; 兜底的 其他 没有 (画终端图标)。 */
fun productBrand(p: AgentProduct): AgentBrand? = BRAND_OF[p] ?: AgentBrand.entries.firstOrNull { it.name.equals(p.wire, ignoreCase = true) }

/** 服务端解析好的接入 Agent 头像 (#711, 切点 agent.face) 的品牌: 只按 face.product 画, 没有是兜底人形 (同 Web agentKitFace)。 */
fun faceBrand(face: com.hengxin.aioa.proto.AgentFace?): AgentBrand? =
    face?.product?.let { w -> (CtxProduct.entries + CloudProduct.entries).firstOrNull { it.wire == w } }?.let(::productBrand)

/** 页面此刻的样子: product 是当前 tab 点的产品, name 与 values 是名称与高级设置, taken 是群里已有的 Agent 名 (重名就地提示), line 是生成好的那句话, busy 是正在生成, joined 非空时是 "<名字> 已接入"。 */
data class ConnectView(
    val family: AgentFamily = AgentFamily.CLOUD,
    val mode: CloudMode = CloudMode.USER,
    val canPoll: Boolean = true,
    val product: AgentProduct? = null,
    val task: String = "",
    val name: String = "",
    val values: Map<String, List<String>> = emptyMap(),
    val taken: List<String> = emptyList(),
    // 单独展示的产品 (服务端下发的实例设置); null = 还在读, 先不画 tag
    val featured: AgentFeatured? = null,
    // 高级设置一开始展开 (截图用), App 里默认收起
    val advanced: Boolean = false,
    val line: String? = null,
    val busy: Boolean = false,
    val copied: Boolean = false,
    val err: String? = null,
    // 切点 ui.connect.rotate-retry (#651): 有值时错误下给 "换一个可用 IP 再接入", true 为正在换
    val rotating: Boolean? = null,
    // 换 IP 自己失败的原话 (#654 盲审): 送达失败的原话与换 IP 按钮都留着, 能再试
    val rotateErr: String? = null,
    val joined: String = "",
    // 群的工作区映射 (#612 P8) 与 "同时接入工作区" 开关
    val workspace: ConnectWorkspace = ConnectWorkspace.NONE,
    // 群所在的层级 (#723): 高级设置的 范围 只列这些
    val place: AgentConnect.Place = AgentConnect.Place(),
    val wsOn: Boolean = ConnectWs.DEFAULT,
    // 映射还在读: 用户触发先不能生成
    val wsReading: Boolean = false,
    // 接哪个账号 (#640 #693): null = 候选还在读, 读完前能直送的接法不能生成; 空列表 = 没有网关, 只能复制
    val targets: List<ConnectTarget>? = null,
    // 怎么交给它 (#693, ConnectRoutes.VIA_*): null 时有候选账号就直接发送, 否则复制
    val via: String? = null,
    val target: String? = null,
    // 每个候选的额度徽标 (#653, 按 value): 没有的按读中, 没绑账号的由 App 给取不到
    val quotas: Map<String, ConnectQuota> = emptyMap(),
    // 切点 ui.connect.progress (#653): 选了网关账号时颁发与送达的进度 (送不到停在第 2 步); null 不画
    val progress: List<ConnectStep>? = null,
    // 任务模板 (#705, 服务端下发的全部); null 且没有 templatesErr = 还在读; template 是选中的 id, draft 是换成模板前自己写的
    val templates: List<AgentTemplate>? = null,
    val templatesErr: String? = null,
    val template: String? = null,
    val draft: String = "",
) {
    val kind: AgentKind get() = if (family == AgentFamily.LOCAL) AgentKind.LOCAL else AgentKind.cloud(if (canPoll) mode else CloudMode.USER)
    // 接法表 (#693): 能不能直送, 任务框文案与是否必填
    val route: ConnectRoutes.Route get() = ConnectRoutes.of(kind, AgentConnect.values(kind, values)["mode"]?.firstOrNull())
    val viaNow: String get() = via ?: ConnectRoutes.viaDefault(route, targets?.size ?: 0)
    // 选了直接发送才有账号列表
    val shownTargets: List<ConnectTarget> get() = if (route.gateway && viaNow == ConnectRoutes.VIA_SEND) targets.orEmpty() else emptyList()
    val locked: Boolean get() = copied || busy
    val offered: Boolean get() = ConnectWs.offers(kind, workspace)
    val withWs: Boolean get() = offered && wsOn
    // 切点 ui.connect.rotate-retry (#654 盲审): 选了网关账号后失败的重试方式, 底部主按钮唯一入口; null 是没失败或没选账号
    val retry: String? get() = if (line != null || copied) null else ConnectWs.retryOf(err, shownTargets.firstOrNull { it.value == target }?.target)
    // 只列这种 Agent 能用的模板; 换种类后不适用就当没选
    val fits: List<AgentTemplate>? get() = templates?.let { ConnectTemplates.fits(it, kind) }
    val templateNow: String? get() = template?.takeIf { id -> fits?.any { it.id == id } == true }
    val targetReady: Boolean get() = !route.gateway || (targets != null && (shownTargets.isEmpty() || target != null))
    val ready: Boolean get() = product != null && AgentConnect.nameError(name, taken).isEmpty() && (!ConnectRoutes.task(route).required || task.isNotBlank()) && !(kind == AgentKind.CLOUD_USER && wsReading) && targetReady
}

/** 名称与默认收起的高级设置 (#586, 同 Web ConnectSettings): afterName 紧贴名称下面 (同时接入工作区那一行, 不随产品与开关挪位, #630), 高级设置一律在它下面; 项目照 AgentConnect.options 画, 接工作区时少几项, 一项不剩就不出折叠段。 */
@Composable
fun ConnectSettings(
    kind: AgentKind, name: String, values: Map<String, List<String>>, enabled: Boolean, onName: (String) -> Unit, onValues: (Map<String, List<String>>) -> Unit,
    taken: List<String> = emptyList(), open: Boolean = false, product: AgentProduct? = null, workspace: Boolean = false, afterName: (@Composable () -> Unit)? = null,
    place: AgentConnect.Place = AgentConnect.Place(),
) {
    val c = Aioa.colors
    Field(name, onName, Modifier.fillMaxWidth(), label = AgentConnect.NAME_LABEL, error = AgentConnect.nameError(name, taken), enabled = enabled)
    afterName?.invoke()
    val options = AgentConnect.options(kind, product, workspace, place)
    if (options.isNotEmpty()) KitFold(AgentConnect.ADVANCED, AgentConnect.summary(kind, values, product, workspace, place), initiallyOpen = open) {
        val all = AgentConnect.values(kind, values)
        options.forEach { o ->
            val on = all.getValue(o.id)
            Text(o.label, c.textSecondary, 12)
            if (o.multi) KitChips(o.choices, { it.first in on }, { o.text(it) }, { ch ->
                val next = if (ch.first in on) on - ch.first else on + ch.first
                if (enabled && next.isNotEmpty()) onValues(values + (o.id to next))
            }, wrap = true)
            else if (o.wrap) KitChips(o.choices, { it.first == on.first() }, { o.text(it) }, { ch -> if (enabled && ch.first != on.first()) onValues(values + (o.id to listOf(ch.first))) }, wrap = true)
            else KitSegment(o.choices, o.choices.first { it.first == on.first() }, { o.text(it) }, { ch -> if (enabled) onValues(values + (o.id to listOf(ch.first))) })
            // 范围选了域, 项目或工作区时下面一句后果 (#723 评审, 同 Web ScopeHint): 本工作区是警告条
            if (o.id == "scope") AgentConnect.scopeHint(on.firstOrNull(), place)?.let { h -> if (h.warn) KitNotice(h.text, KitTone.Warning) else Text(h.text, c.textSecondary, 12) }
        }
    }
}

// 表单里每段的标签 (你用的是哪个, 怎么交给它, 接哪个账号): 与 Web 的 text-sm font-medium 同一层级
@Composable
private fun SectionLabel(text: String, modifier: Modifier = Modifier) = Text(text, Aioa.colors.text, 14, modifier, weight = FontWeight.Medium)

/** 切点 ui.connect.quota (#653): 账号行与实时条上的额度标签, 读中是行内骨架 (放行尾), 其余是带语气点的标签。 */
fun quotaTags(q: ConnectQuota): List<KitTag> = if (q.state == ConnectQuota.State.LOADING) emptyList() else listOf(KitTag(q.text, KitTone.entries.first { it.key == q.tone }))

/** 接哪个账号 (#640 #653, 同 Web TargetPick): 一列账号行 (头像, 名称, 邮箱 · 忙闲, 额度标签), 分组标题一行小字, 选中行高亮打勾; 账号多时列表内搜索并滚动; 选中后标题行右侧直达云 Agent。 */
@Composable
private fun TargetPick(list: List<ConnectTarget>, value: String?, quotas: Map<String, ConnectQuota>, enabled: Boolean, onChange: (String) -> Unit, onGo: (ConnectTarget?) -> Unit) {
    val c = Aioa.colors
    var query by remember { mutableStateOf("") }
    if (list.isEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SectionLabel(ConnectWs.TARGET_PICK)
            KitQuiet(ConnectWs.TARGET_NONE, icon = "cloud", action = { HxButton(ConnectWs.TARGET_GO, onClick = { onGo(null) }, variant = HxButtonVariant.Secondary) })
        }
        return
    }
    val needle = query.trim().lowercase()
    val shown = list.filter { t ->
        needle.isEmpty() || listOf(t.label, t.gatewayName, t.accountName, t.accountEmail, t.target.accountId).any { it?.lowercase()?.contains(needle) == true }
    }
    val groups = shown.map { it.gateway }.distinct()
    val many = list.map { it.gateway }.distinct().size > 1
    val selected = list.firstOrNull { it.value == value }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            SectionLabel(ConnectWs.TARGET_PICK, Modifier.weight(1f))
            selected?.let { t -> HxButton(ConnectWs.MANAGE, onClick = { onGo(t) }, variant = HxButtonVariant.Link, size = HxButtonSize.Xs) }
        }
        if (list.size > 5) Field(query, { query = it }, Modifier.fillMaxWidth(), placeholder = "搜索 ${list.size} 个账号", enabled = enabled)
        if (shown.isEmpty()) KitQuiet("没有匹配的账号。")
        else LazyColumn(Modifier.fillMaxWidth().heightIn(max = TARGET_LIST_MAX)) {
            groups.forEach { g ->
                val rows = shown.filter { it.gateway == g }
                ConnectWs.sections(rows).forEach { (sec, items) ->
                    val head = listOf(if (many) "${ConnectWs.TARGET_GATEWAY} · ${rows.first().gatewayName}" else "", sec).filter { it.isNotEmpty() }.joinToString(" · ")
                    if (head.isNotEmpty()) item(key = "s_${g}_$sec") {
                        Text("$head  ${items.size}", c.textSecondary, 12, Modifier.padding(start = 4.dp, top = 8.dp, bottom = 2.dp))
                    }
                    items(items, key = { it.value }) { t ->
                        val on = t.value == value
                        val q = quotas[t.value] ?: ConnectQuota.LOADING
                        KitRow(
                            title = t.label,
                            sub = listOfNotNull(t.accountEmail ?: t.accountName, ConnectWs.targetStatusLabel(t.status).takeIf { t.status == "working" || t.status == "busy" || t.status == "unread" }).joinToString(" · "),
                            tags = quotaTags(q),
                            selected = on,
                            dim = !enabled && !on,
                            lead = { CloudAccountAvatar(t.target.accountId ?: t.value, 32.dp) },
                            end = {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (q.state == ConnectQuota.State.LOADING) KitLoading(inline = true)
                                    if (on) Icon("circle-check", c.accent, 18.dp)
                                }
                            },
                            onClick = { if (enabled && !on) onChange(t.value) },
                        )
                    }
                }
            }
        }
        // 选中账号额度偏低或出错: 列表下一条提醒, 不拦着发
        ConnectWs.quotaWarn(value?.let { quotas[it] }).takeIf { it.isNotEmpty() }?.let { KitNotice(it, KitTone.Warning) }
    }
}

/**
 * 切点 ui.connect.progress (#653, 同 Web ConnectProgress): 接入进度, 头上一句正在等哪一步与已等多久, 下面五步竖排, 每步 状态图标 + 名称 + 状态 · 时间 + 判断依据;
 * 失败的那一步下面给 action (换 IP 再接入)。now 由调用方每秒刷新 (截图给定值)。
 */
@Composable
fun ConnectProgressView(steps: List<ConnectStep>, now: Long, since: Long? = null, action: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    val failed = steps.any { it.state == "failed" }
    KitRowGroup {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(ConnectProgress.TITLE, c.text, 13)
                Text(ConnectProgress.line(steps, now, since), if (failed) c.danger else c.textSecondary, 12)
            }
            steps.forEachIndexed { i, s ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    when (s.state) {
                        "done" -> Icon("circle-check", c.success, 16.dp)
                        "active" -> Spinner()
                        "failed" -> Icon("alert-triangle", c.danger, 16.dp)
                        "revoked" -> Icon("undo-2", c.textSecondary, 16.dp)
                        else -> Icon("circle-dashed", c.textSecondary, 16.dp)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("${i + 1}. ${s.title}", if (s.state == "pending") c.textSecondary else c.text, 13)
                        Text(ConnectProgress.STATE_TEXT.getValue(s.state) + (s.at?.let { " · ${clock(it)}" } ?: ""), c.textSecondary, 11)
                        Text(s.basis, if (s.state == "failed") c.danger else c.textSecondary, 11)
                        if (s.state == "failed") action?.invoke()
                    }
                }
            }
        }
    }
}

private fun clock(ms: Long): String {
    val cal = java.util.Calendar.getInstance().apply { timeInMillis = ms }
    return "%02d:%02d:%02d".format(cal.get(java.util.Calendar.HOUR_OF_DAY), cal.get(java.util.Calendar.MINUTE), cal.get(java.util.Calendar.SECOND))
}

/** 切点 ui.connect.workspace (#612 P8, 同 Web ConnectWorkspace): 群有映射时 "同时接入工作区" 开关与一句说明; 映射离线时下面一条警告。 */
@Composable
fun ConnectWorkspaceRow(state: ConnectWorkspace, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    KitRowGroup { KitRow(ConnectWs.TITLE, ConnectWs.NOTE, subLines = 2, end = { FlatSwitch(on, enabled, onChange = onChange) }) }
    if (on && state == ConnectWorkspace.OFFLINE) KitNotice(ConnectWs.OFFLINE, KitTone.Warning)
}

/**
 * 接入 Agent (主人: "接入的时候你也没有这个名称给我选择 ... 权限的话, 你就在更多或者高级设置里面展开嘛"): 顶部 云 Agent | 本地 Agent; 两边都先点用的是哪个,
 * 再给名称, 高级设置与任务 (#693), 点 生成一句话 才颁发; 只有右上的关闭。write: 写剪贴板 (App 标成敏感内容), 不给用 kit 默认。
 */
@Composable
fun AgentConnectView(
    v: ConnectView,
    onFamily: (AgentFamily) -> Unit = {},
    onMode: (CloudMode) -> Unit = {},
    onPick: (AgentProduct) -> Unit = {},
    onTask: (String) -> Unit = {},
    onTemplate: (String?) -> Unit = {},
    onTemplatesRetry: () -> Unit = {},
    onName: (String) -> Unit = {},
    onValues: (Map<String, List<String>>) -> Unit = {},
    onWorkspace: (Boolean) -> Unit = {},
    onTarget: (String) -> Unit = {},
    onVia: (String) -> Unit = {},
    onGo: (ConnectTarget?) -> Unit = {},
    onRotate: () -> Unit = {},
    // 切点 ui.connect.live (#647 #654): 自动接入后的实时视图 (ConnectLiveView), 给它占满页面的 Modifier; 有它时整页只画它
    live: (@Composable (Modifier) -> Unit)? = null,
    onMake: () -> Unit = {},
    onCopied: () -> Unit = {},
    onClose: () -> Unit = {},
    write: ((String) -> Unit)? = null,
    copyModifier: Modifier = Modifier,
    // 接入进度 "已等多久" 的此刻; App 每秒刷新, 截图给定值
    now: Long = System.currentTimeMillis(),
) {
    val c = Aioa.colors
    // 主按钮固定在底部 (#654 盲审, 同 Web 弹窗底部): 直接发送时写明发到哪个产品的账号, 复制时是 生成一句话; 失败后是唯一的重试入口 (网关没送到 换 IP 再接入, 别的 重试接入);
    // 颁发中与换 IP 时禁用; 已发出不再给, 免得再发一把令牌; 接入成功给 完成
    val joinLabel = if (v.retry != null) ConnectWs.RETRY else if (v.shownTargets.isNotEmpty()) ConnectWs.sendLabel(v.product?.title.orEmpty()) else AgentConnect.MAKE
    val rotating = v.rotating == true
    val primary: (@Composable () -> Unit)? = when {
        v.joined.isNotEmpty() -> ({ HxButton("完成", onClick = onClose, modifier = Modifier.fillMaxWidth()) })
        v.retry == ConnectWs.RETRY_ROTATE && !v.busy -> ({ HxButton(if (rotating) ConnectWs.ROTATING else ConnectWs.ROTATE_RETRY, onClick = onRotate, modifier = Modifier.fillMaxWidth(), enabled = !rotating, loading = rotating) })
        v.line == null && !v.copied -> ({ HxButton(joinLabel, onClick = onMake, modifier = Modifier.fillMaxWidth(), enabled = v.ready && !v.busy, loading = v.busy) })
        else -> null
    }
    // 接入进度出现或失败, 复制后开始监听时滚到眼前 (同 Web scrollIntoView), 失败的第 2 步与 监听中 不落在屏外
    val scroll = rememberScrollState()
    val failedNow = v.progress?.any { it.state == "failed" } == true
    LaunchedEffect(v.progress != null, failedNow, v.copied) {
        if (v.progress == null && !v.copied) return@LaunchedEffect
        withFrameNanos {}
        scroll.animateScrollTo(scroll.maxValue)
    }
    Column(Modifier.fillMaxSize()) {
    // 内嵌对话自己滚动, 整页不滚 (#653)
    KitPage(if (v.joined.isEmpty()) AgentKinds.CONNECT else if (live != null) "${v.joined} 已接入" else DONE_TITLE, Modifier.weight(1f), scroll = live == null, scrollState = scroll, actions = {
        HxButton(onClick = onClose, variant = HxButtonVariant.Ghost, icon = "x")
    }) {
        // 切点 ui.connect.live (#647 #653, 同 Web): 已自动接入就只留账号条, 接入进度与内嵌对话, Agent 登录后也留着
        if (live != null) {
            live(Modifier.weight(1f))
            return@KitPage
        }
        if (v.joined.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon("circle-check", c.success, 48.dp)
                Text("${v.joined} 已接入", c.text, 17)
            }
            return@KitPage
        }
        // 换 IP 自己失败的原话留在第 2 步下面; 重试只在底部主按钮
        val rotateNote: (@Composable () -> Unit)? = v.rotateErr?.let { e -> { Text("换 IP 没成: $e", c.danger, 11) } }
        val line: @Composable () -> Unit = if (v.progress != null) ({ ConnectProgressView(v.progress, now, action = rotateNote) }) else ({
            when {
                v.line != null -> KitCopy(v.line, copyModifier, field = true, multiline = true, label = "复制", write = write, onCopied = onCopied)
                v.busy -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spinner()
                    Text(if (v.target != null) ConnectWs.JOINING else "正在生成", c.textSecondary, 13)
                }
                else -> {}
            }
            v.err?.let { KitNotice(it, KitTone.Danger) }
            // 复制后面板在听, 接上后整页变成 <名字> 已接入
            if (v.copied) Column(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spinner()
                    Text(ConnectRoutes.WAIT, c.text, 13)
                }
                Text(ConnectRoutes.WAIT_NOTE, c.textSecondary, 12)
            }
        })
        KitTabs(FAMILY_TABS, v.family.wire, { id -> onFamily(AgentFamily.entries.first { it.wire == id }) }) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                val pick: @Composable () -> Unit = {
                    SectionLabel(PRODUCT_PICK)
                    if (v.featured == null) Spinner() else KitChips(
                        v.family.picks(v.featured), { it == v.product }, { it.title }, onPick, wrap = true,
                        icon = { if (productBrand(it) == null) "square-terminal" else null },
                        lead = { p -> productBrand(p)?.let { b -> @Composable { BrandAvatar(b, TAG_ICON) } } },
                    )
                }
                val kind = v.kind
                val form: @Composable () -> Unit = {
                    if (v.product != null) {
                        // 选中产品后紧跟的一句 (#630): Hark 只在自己对话里派活画成提示条, 其他用户触发是一行说明; 选了账号后的说明只跟着 直接发送
                        val note = ConnectWs.noteOf(kind, v.product, v.target != null)
                        if (note.isNotEmpty() && v.target == null) {
                            if (ConnectWs.noteIsLimit(kind, v.product)) KitNotice(note, KitTone.Primary, icon = "message-square") else KitText(note, color = c.textSecondary)
                        }
                        ConnectTemplatesView(v.fits, v.templatesErr, v.templateNow, v.draft, !v.locked, onTemplate, onTemplatesRetry)
                        // 任务是主线: 选完 Agent 就写, 直接发送与复制提示词都带上; 示例产物在它下面, 名称与高级设置往后放
                        val tf = ConnectRoutes.task(v.route)
                        Field(v.task, onTask, Modifier.fillMaxWidth(), label = tf.label, placeholder = tf.hint, singleLine = false, minLines = 3, maxLines = 6, enabled = !v.locked)
                        v.fits?.firstOrNull { it.id == v.templateNow }?.let { ConnectTemplateSample(it) }
                        // 接哪个账号 (#640) 与同时接入工作区都紧贴名称下面, 高级设置一律在它们下面 (#630)
                        val wsRow: (@Composable () -> Unit)? = if (v.offered) ({ ConnectWorkspaceRow(v.workspace, v.wsOn, !v.locked, onWorkspace) }) else null
                        // 怎么交给它 (#693): 能直送且有候选时两条路都给; 复制时不画账号列表, 没有网关照旧给 "去接入网关"
                        if (v.route.gateway && !v.targets.isNullOrEmpty()) {
                            SectionLabel(ConnectRoutes.VIA_LABEL)
                            KitSegment(ConnectRoutes.VIA_TEXT.keys.toList(), v.viaNow, { ConnectRoutes.VIA_TEXT.getValue(it) }, { if (!v.locked) onVia(it) })
                            if (v.viaNow == ConnectRoutes.VIA_COPY) KitText(ConnectRoutes.VIA_COPY_NOTE, color = c.textSecondary)
                            else if (note.isNotEmpty() && v.target != null) KitText(note, color = c.textSecondary)
                        }
                        // 先选账号再命名 (#645): 名称默认跟选中的账号走
                        if (v.route.gateway) {
                            if (v.targets == null) KitLoading(rows = 2) else if (v.targets.isEmpty() || v.viaNow == ConnectRoutes.VIA_SEND) TargetPick(v.targets, v.target, v.quotas, !v.locked, onTarget, onGo)
                        }
                        ConnectSettings(kind, v.name, v.values, enabled = !v.locked, onName = onName, onValues = onValues, taken = v.taken, open = v.advanced, product = v.product, workspace = v.withWs, afterName = { wsRow?.invoke() }, place = v.place)
                        line()
                    }
                }
                if (v.family == AgentFamily.CLOUD) {
                    if (v.canPoll) KitSegment(CloudMode.entries, v.mode, { it.tab }, onMode)
                    KitText(kind.line, color = c.textSecondary)
                }
                pick()
                form()
            }
        }
    }
    primary?.let { Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) { it() } }
    }
}
