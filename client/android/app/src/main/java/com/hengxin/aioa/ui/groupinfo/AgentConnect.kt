package com.hengxin.aioa.ui.groupinfo

import com.hengxin.aioa.ui.clipWrite
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import com.hengxin.aioa.ui.cloudagent.CaAccountList
import com.hengxin.aioa.ui.cloudagent.LocalCaPhoto
import com.hengxin.aioa.ui.cloudagent.caPhoto
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewModelScope
import com.hengxin.aioa.proto.AgentConnect
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentProduct
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.ConnectAgent
import com.hengxin.aioa.proto.ConnectGateway
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWorkspace
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.ConnectWsReport
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.CtxRoomBots
import com.hengxin.aioa.proto.ConnectProgress
import com.hengxin.aioa.proto.ConnectGrantState
import com.hengxin.aioa.proto.ConnectRoutes
import com.hengxin.aioa.proto.ConnectTemplates
import com.hengxin.aioa.proto.TemplatePick
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.proto.CtxMention
import com.hengxin.aioa.proto.CtxMentionMode
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.products
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.agents.OneTimePrompts
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.ui.cloudagent.CA_PLUGIN
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.link.NavTarget
import com.hengxin.aioa.ui.cloudagent.CA_QUOTA_POLL_MS
import com.hengxin.aioa.ui.cloudagent.CaQuotaQueue
import com.hengxin.aioa.ui.cloudagent.chip
import com.hengxin.aioa.ui.ctx.CtxApi
import com.hengxin.aioa.ui.ctx.CtxGrants
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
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
// target: 服务端已经网关送到时 (#645) 授权的目标 (带对话), 等待时就地看那个对话 (#647)
// live: 同时带回的授权或定时巡群的 Agent (#653 #693), 接入进度从它起步, 之后重读刷新
// ws: 勾了工作区却有项没接上时的逐项说明 (#926), 全接上为 null
private class Cred(val slot: String, val ref: String, val line: String, val target: CtxGrantTarget? = null, val live: ConnectGrantState? = null, val ws: String? = null) {
    var copied by mutableStateOf(false)
}

/**
 * 会话输入卡 + 或群成员的 + → 接入 Agent (#534 #565 #571 #586, 同 Web AgentConnect): 点产品后给名称 (预填产品名, 避开群里重名) 与默认收起的高级设置, 点 生成一句话 才颁发;
 * 状态与颁发在这里, 画法在 AgentConnectView (截图测试同一份)。返回键不关 (GsStack.back), 只有右上的关闭。canPoll: 只有群主能接定时巡群。
 */
@Composable
internal fun AgentConnectPage(model: ChatModel, group: String, canPoll: Boolean, onClose: () -> Unit, onGo: () -> Unit = {}, topic: AgentConnect.Topic? = null) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    var family by remember { mutableStateOf(AgentFamily.CLOUD) }
    var mode by remember { mutableStateOf(CloudMode.USER) }
    // 第三个页签 消息推送 (#747)
    var push by remember { mutableStateOf(false) }
    // 两个 tab 各记各点的产品, 换 tab 回来还在; 名称按格记 (没改过是默认名), 高级设置按种类记
    val picked = remember { mutableStateMapOf<AgentFamily, AgentProduct>() }
    var task by remember { mutableStateOf("") }
    val names = remember { mutableStateMapOf<String, String>() }
    val values = remember { mutableStateMapOf<AgentKind, Map<String, List<String>>>() }
    val creds = remember { mutableStateMapOf<String, Cred>() }
    val pending = remember { mutableSetOf<String>() }
    var busy by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var rotating by remember { mutableStateOf(false) }
    var rotateErr by remember { mutableStateOf<String?>(null) }
    var joined by remember { mutableStateOf("") }
    var joinedAt by remember { mutableStateOf<Long?>(null) }
    // 选中的任务模板 (#705): 模板随本群在读下发; draft 是换成模板前自己写的 (选回 自己写 换回)
    var tpl by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf("") }
    // 接入进度 "已等多久" 每秒走一格
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(TICK_MS); now = System.currentTimeMillis() } }
    // 这页颁发过的名字 (自己那把不算重名) 与服务端回过重名的名字
    val issued = remember { mutableStateListOf<String>() }
    val rejected = remember { mutableStateListOf<String>() }
    // 单独展示的产品与任务模板随本群在读一起读 (#589 #705); 读不到时产品只剩 其他, 模板区给原因与重试 (roomTry 加一重读)
    // 模板切点出错 (templatesError) 只进模板区; 重试时已读到的产品留着, 只有模板区回到在读 (同 Web)
    var roomTry by remember { mutableIntStateOf(0) }
    var roomErr by remember { mutableStateOf<String?>(null) }
    var roomReading by remember { mutableStateOf(true) }
    var roomOf by remember { mutableStateOf<String?>(null) }
    val room by produceState<CtxRoomBots?>(null, group, roomTry) {
        if (roomOf != group) value = null
        roomReading = true
        roomErr = null
        value = api.room(group).getOrElse { e -> roomErr = e.message ?: e.toString(); CtxRoomBots(emptyList(), value?.featured ?: AgentFeatured(emptyList(), emptyList())) }
        roomOf = group
        roomReading = false
    }
    val tplErr = (roomErr ?: room?.templatesError).takeIf { !roomReading }
    val bots = room?.bots.orEmpty()
    // 接哪个账号 (#640): 进页读一次已接入的网关与工作区 Agent; 读完前不给生成, 读不到按空 (允许只接本群)
    var tpick by remember { mutableStateOf<String?>(null) }
    // 列表里改名, 移组, 新建分组后 tload 加一重读 (#747), 重读时列表留着不闪; caLists 给编辑菜单列分组
    var tload by remember { mutableIntStateOf(0) }
    var caLists by remember { mutableStateOf<Map<String, CaAccountList>>(emptyMap()) }
    var targets by remember(group) { mutableStateOf<List<ConnectTarget>?>(null) }
    LaunchedEffect(group, tload) {
        val ca = CloudAgentApi(context.applicationContext)
        val gws = runCatching { ca.gateways() }.getOrElse { emptyList() }
        val loaded = gws.map { g -> g to ca.workspaceAgents(g.id).getOrElse { emptyList() } }
        // 切点 ui.connect.target-group (#647, 同 Web): 分组照云 Agent 插件, 账号的分组换成组名, 候选按插件里的分组顺序排
        val lists = gws.associate { g -> g.id to runCatching { ca.accounts(g.id) }.getOrNull() }
        caLists = lists.mapNotNull { (k, v) -> v?.let { k to it } }.toMap()
        val rows = ConnectWs.targetsOf(loaded.map { (g, agents) ->
            val al = lists[g.id]
            val order = al?.groups.orEmpty().map { it.name }
            val groupOf = al?.accounts.orEmpty().associate { a -> a.id to al!!.groups.firstOrNull { it.id == a.groupId }?.name }
            fun rank(n: String?) = if (n == null) order.size + 1 else order.indexOf(n).let { if (it < 0) order.size else it }
            ConnectGateway(g.id, g.name, agents.map { ConnectAgent(it.id, it.name, it.accountId, it.status, accountName = it.accountName, accountEmail = it.accountEmail, groupName = it.accountId?.let { id -> groupOf[id] }) }.sortedBy { rank(it.groupName) })
        })
        targets = rows
    }
    // 切点 ui.connect.quota (#653, 同 Web useAccountQuotas): 额度按账号取, 每个网关一个插件同款 CaQuotaQueue (共用进程内缓存, 两个两个补), 列表先出, 不挡选账号与生成
    val ca = remember { CloudAgentApi(context.applicationContext) }
    val queues = remember { mutableMapOf<String, CaQuotaQueue>() }
    fun queueOf(gw: String) = queues.getOrPut(gw) { CaQuotaQueue({ id -> ca.quota(gw, id) }, initial = CaQuotaQueue.restore(gw)) }
    LaunchedEffect(targets) {
        val list = targets ?: return@LaunchedEffect
        coroutineScope { list.groupBy { it.gateway }.forEach { (gw, ts) -> launch { queueOf(gw).sweep(ts.mapNotNull { it.target.accountId }.distinct()) } } }
    }
    DisposableEffect(Unit) { onDispose { queues.forEach { (gw, q) -> CaQuotaQueue.keep(gw, q) } } }
    // 群的工作区映射 (#612 P8): 有映射且选用户触发时出 "同时接入工作区", 默认开; 409 后重读
    var wsOn by remember { mutableStateOf(ConnectWs.DEFAULT) }
    var wsLoad by remember { mutableIntStateOf(0) }
    // null = 在读 (含 409 后重读): 读到前不画这一行, 用户触发也先不让生成, 免得按没有映射发出去
    val wsRead by produceState<ConnectWorkspace?>(null, group, wsLoad) { value = null; value = api.workspace(group) }
    val workspace = wsRead ?: ConnectWorkspace.NONE
    LaunchedEffect(Unit) { CtxGrants.ensure(context.applicationContext) }
    val kind = ConnectView(family = family, mode = mode, canPoll = canPoll).kind
    // 换了种类: 没改过的模板原话跟着换成这种的 (定时带节奏, 被 @ 的是一次性的)
    var lastKind by remember { mutableStateOf(kind) }
    LaunchedEffect(kind) {
        val from = lastKind
        lastKind = kind
        val list = room?.templates ?: return@LaunchedEffect
        if (from != kind) task = ConnectTemplates.switchKind(TemplatePick(tpl, task, draft), list, from, kind, model.groups.directory.metas[group]?.title.orEmpty()).task
    }
    val product = picked[family]
    val slot = slotOf(kind, product)
    val current by rememberUpdatedState(slot)
    val cred = slot?.let { creds[it] }
    // 名字只在本群判重名 (#586): 默认名避开群里所有 Agent, 我在别的群的令牌不算
    val roomTitle = model.groups.directory.metas[group]?.title.orEmpty()
    val inRoom = AgentConnect.roomNames(bots.map { it.label }, model.groups.directory.metas[group]?.agents.orEmpty().map { it.name })
    val typed = slot?.let { names[it] }
    val base = slot?.let { typed ?: AgentConnect.defaultName(AgentConnect.baseName(kind, product), inRoom) }.orEmpty()
    // 接法表 (#693): 能直送的接法给 "怎么交给它" 与接哪个账号; 选了直接发送才有账号, 没手动选时按同名默认 (单个候选直接选)
    // 范围 (#723): 只列这个群所在的域, 项目与工作区; 从议题里打开时多 本议题 并默认选它 (#844)
    val projectsView by model.projects.view.collectAsState()
    val place = remember(projectsView, group, topic) { AgentConnect.placeOf(projectsView, group).copy(topic = topic) }
    val opts = values[kind] ?: AgentConnect.topicValues(place)
    var via by remember { mutableStateOf<String?>(null) }
    val route = ConnectRoutes.of(kind, AgentConnect.values(kind, opts)["mode"]?.firstOrNull())
    val viaNow = via ?: ConnectRoutes.viaDefault(route, targets?.size ?: 0)
    val tlist = if (route.gateway && viaNow == ConnectRoutes.VIA_SEND) targets.orEmpty() else emptyList()
    val tval = tpick ?: ConnectWs.targetDefault(tlist, base)
    val target = tlist.firstOrNull { it.value == tval }
    // 选中的账号先取 (缓存里没有或过了刷新间隔才取)
    LaunchedEffect(target?.value) {
        val t = target?.target ?: return@LaunchedEffect
        val id = t.accountId ?: return@LaunchedEffect
        val q = queueOf(t.gateway)
        if (System.currentTimeMillis() - (q.entries[id]?.at ?: 0L) > CA_QUOTA_POLL_MS) q.fetchOne(id)
    }
    val quotas = tlist.associate { t -> t.value to (t.target.accountId?.let { id -> queueOf(t.gateway).entries[id]?.q.let { e -> if (queueOf(t.gateway).entries.containsKey(id)) e.chip() else ConnectQuota.LOADING } } ?: ConnectQuota.MISSING) }
    // 选了账号 (#645): 名称默认跟账号名, 主人改过就用他的
    val name = typed ?: target?.let { ConnectWs.targetName(it, inRoom) } ?: base
    val roomNames = inRoom.filterNot { AgentConnect.nameTaken(it, issued) } + rejected
    val withWs = ConnectWs.offers(kind, workspace) && wsOn
    val drop = { d: Cred -> model.viewModelScope.launch { if (kindOf(d.slot).token) api.revoke(d.ref) else model.groups.directory.removeAgent(group, d.ref) } }
    // 颁发放在 viewModelScope: 换格不取消正在发的请求, 回来时已不在这一格就收回
    val make = { s: String ->
        if (pending.add(s)) {
            err = null
            rotateErr = null
            busy = s
            // 默认名定下来, 颁发后自己那把令牌不再把它挤成 "Hark 2"
            val wasTyped = names[s] != null
            names[s] = name.trim()
            val ask = Ask(name, task, opts, withWs, target?.target, place)
            model.viewModelScope.launch {
                issue(model, api, group, s, ask).onSuccess { issued += ask.name.trim(); if (current == s) creds[s] = it else drop(it) }.onFailure {
                    // 没成: 名称回到跟账号走 (#645)
                    if (!wasTyped) names.remove(s)
                    if (it.message == AgentConnect.NAME_TAKEN) rejected += ask.name.trim() else if (current == s) err = it.message
                    if (ask.workspace && it.message == ConnectWs.issueError(HTTP_CONFLICT)) wsLoad++
                }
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
    // 生成后再改名称, 设置或任务: 没复制的那句收回, 要重新生成
    val edit = { apply: () -> Unit -> if (cred?.copied != true) { slot?.let { forget(it) }; apply() } }
    // 离开一格时收回没复制的那句
    DisposableEffect(slot) { onDispose { slot?.let { forget(it) } } }
    LaunchedEffect(AgentJoins.version) {
        val f = AgentJoins.last ?: return@LaunchedEffect
        if (creds.values.any { it.ref == f.ref }) { joined = f.name; joinedAt = System.currentTimeMillis() }
    }
    val pk = rememberPushKey(push)
    val targetEdit = rememberTargetEdit(caLists) { tload++ }
    CompositionLocalProvider(LocalCaPhoto provides { id -> caPhoto(id) }) {
    AgentConnectView(
        ConnectView(
            push = push,
            family = family, mode = mode, canPoll = canPoll, product = product, task = task, name = name, values = opts, taken = roomNames, featured = room?.featured, place = place,
            line = cred?.line?.ifEmpty { null }, busy = slot != null && busy == slot, copied = cred?.copied == true, err = err, rotating = rotating.takeIf { slot != null && ConnectWs.canRotate(err, target?.target) }, rotateErr = rotateErr, joined = joined, workspace = workspace, wsOn = wsOn, wsReport = cred?.ws, wsReading = wsRead == null,
            targets = if (route.gateway) targets else null, via = via, target = target?.value, quotas = quotas,
            templates = room?.templates?.takeIf { !roomReading && tplErr == null }, templatesErr = tplErr, template = tpl, draft = draft,
            // 切点 ui.connect.progress (#653, 同 Web): 选了网关账号时颁发与送达画成进度, 送不到停在第 2 步, 原话与换 IP 在那一步下面
            progress = if (target != null && slot != null && cred == null && (busy == slot || ConnectWs.canRotate(err, target.target))) ConnectProgress.steps(null, issuing = busy == slot, err = err.takeIf { ConnectWs.canRotate(err, target.target) }) else null,
        ),
        onFamily = { family = it },
        onMode = { mode = it },
        onPick = { picked[family] = it },
        onTask = { v -> edit { task = v } },
        // 选模板 (#705, 同 Web 与协议 pickTemplate): 任务框填这种 Agent 的原话, 自己写的存进 draft, 选回 自己写 换回; 定时巡群按它切干活方式
        onTemplate = { id ->
            edit {
                val fits = room?.templates?.let { ConnectTemplates.fits(it, kind) }.orEmpty()
                val s = ConnectTemplates.pick(TemplatePick(tpl?.takeIf { t -> fits.any { it.id == t } }, task, draft), fits, id, kind, roomTitle)
                tpl = s.id
                task = s.task
                draft = s.draft
                fits.firstOrNull { it.id == s.id }?.let { t -> values[kind] = ConnectTemplates.values(t, kind, opts) }
            }
        },
        onTemplatesRetry = { roomTry++ },
        onName = { v -> edit { slot?.let { names[it] = v } } },
        onValues = { v -> edit { values[kind] = v } },
        onWorkspace = { on -> edit { wsOn = on; err = null } },
        onTarget = { v -> edit { tpick = v; err = null } },
        onVia = { v -> edit { via = v; err = null } },
        // 切点 ui.connect.rotate-retry (#651, 同 Web): 换这个账号的出口 IP, 换成就重新接入
        onRotate = {
            val gw = target?.target?.gateway
            val acc = target?.target?.accountId
            val s = slot
            if (gw != null && acc != null && s != null && !rotating) model.viewModelScope.launch {
                rotating = true
                rotateErr = null
                runCatching { CloudAgentApi(context.applicationContext).rotateProxy(gw, acc) }.onSuccess { make(s) }.onFailure { rotateErr = it.message ?: "换 IP 失败" }
                rotating = false
            }
        },
        // 切点 ui.connect.target-open (#647, 同 Web): 详情按钮直达云 Agent 里这个账号
        onGo = { t -> if (t == null) onGo() else { onClose(); NavRouter.open(NavTarget.Plugin(CA_PLUGIN, ConnectWs.path(t.target))) } },
        live = cred?.live?.takeIf { cred.copied && it.target != null }?.let { g ->
            val ref = cred.ref
            // 进度重读 (#693): 外接令牌读授权列表, 定时巡群读群资料里的这个 Agent
            val reload: suspend () -> ConnectGrantState? = if (kindOf(cred.slot).token) ({ api.grants().getOrNull()?.firstOrNull { it.id == ref }?.progressState() }) else ({ model.groups.directory.metas[group]?.agents?.firstOrNull { it.keyId == ref }?.progressState() })
            { m -> ConnectLive(g, reload, target, joinedAt, now, m) { path -> onClose(); NavRouter.open(NavTarget.Plugin(CA_PLUGIN, path)) } }
        },
        onMake = { slot?.let { make(it) } },
        onCopied = { cred?.copied = true },
        onClose = close,
        write = { clipWrite(context, it, sensitive = true) },
        now = now,
        onPush = { push = it },
        pushKey = pk.first,
        origin = pk.second,
        onMakePush = pk.third,
        edit = targetEdit,
    )
    }
}

private class Ask(
    val name: String, val task: String, val values: Map<String, List<String>>, val workspace: Boolean = false, val target: CtxGrantTarget? = null,
    val place: AgentConnect.Place = AgentConnect.Place(),
)

private const val HTTP_CONFLICT = 409
private const val TICK_MS = 1000L

// 本地 Agent 与用户触发拿外接令牌, 定时巡群拿群密钥 (可读本群, 每轮任务是主人写的); 名称与高级设置随请求, 都带主人点的产品
private suspend fun issue(model: ChatModel, api: CtxApi, group: String, slot: String, ask: Ask): Result<Cred> {
    val kind = kindOf(slot)
    return if (kind.token) {
        val t = AgentConnect.tokenAsk(kind, ask.name, ask.values, productOf(slot), ask.workspace, ask.target)
        val mention = CtxMentionMode.entries.firstOrNull { it.wire == t.mention }?.let { CtxMention(it, null) }
        val (sk, sid) = AgentConnect.scopeOf(t.scope, group, ask.place)
        val scope = when (sk) { "domain" -> CtxScope.Domain(sid); "project" -> CtxScope.Project(sid); "workspace" -> CtxScope.Workspace(sid); "topic" -> CtxScope.Room(group, sid.toLong()); else -> CtxScope.Room(group) }
        api.issue(CtxGrantCreate(t.name, scope, t.perms.mapNotNull { CtxPerm.of(it) }, ttlDays = t.ttlDays, mention = mention, kind = kind, product = productOf(slot), workspace = t.workspace, target = t.target)).map { r ->
            CtxGrants.mine?.let { CtxGrants.set(it + r.grant) }
            // 服务端已经网关送到 (#645): 不给那一句话, 直接等接入
            Cred(slot, r.grant.id, if (r.delivered) "" else r.prompt, if (r.delivered) r.grant.target else null, if (r.delivered) r.grant.progressState() else null, ConnectWsReport.noticeOf(r.workspaceReport)).also { it.copied = r.delivered }
        }
    } else {
        val p = AgentConnect.pollAsk(ask.name, ask.task, ask.values, ask.target)
        model.groups.directory.addAgent(group, p.name, listOf(group), task = p.task, mode = p.mode, product = productOf(slot)?.wire, target = p.target).map { r ->
            OneTimePrompts.put(r)
            // 服务端已经网关直送整段接入语 (#693): 同用户触发, 不给那一句话, 直接看进度
            val live = r.agent.progressState().takeIf { r.delivered && it.target != null }
            Cred(slot, r.agent.keyId, if (live != null) "" else r.prompt, live?.target, live).also { it.copied = live != null }
        }
    }
}
