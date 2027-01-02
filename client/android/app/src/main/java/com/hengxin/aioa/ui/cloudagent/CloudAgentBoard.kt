package com.hengxin.aioa.ui.cloudagent

import com.hengxin.hxui.KitChips
import com.hengxin.hxui.CardState
import com.hengxin.hxui.StateBody
import com.hengxin.hxui.TopBarRound
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.flow.MutableSharedFlow
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.ui.HOST_CLOUD_AGENT_SPACE
import com.hengxin.aioa.ui.HOST_DISPATCH_STATS
import com.hengxin.aioa.ui.HOST_RECEIPT_STATS
import com.hengxin.aioa.ui.hostActionsOf
import com.hengxin.aioa.ui.hostPageOf
import com.hengxin.aioa.ui.widgetSpaceOf
import com.hengxin.aioa.ui.pview.PluginMounts
import com.hengxin.aioa.ui.pview.SlotMount
import com.hengxin.hxui.Text
import com.hengxin.hxui.pressable
import com.hengxin.aioa.link.registerNavHandler
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.DispatchStats
import com.hengxin.aioa.proto.LocalAgentRow
import com.hengxin.aioa.proto.LocalAgents
import com.hengxin.aioa.proto.ReceiptStats
import com.hengxin.aioa.ui.chat.ChatPresence
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 云 Agent 插件空间整页 (#187, 组件类型 cloud_agent, 对照 Web CloudAgentSpace.tsx), 按账号组织:
// 列表页是账号列表 (分组, 邮箱, 剩余额度, 进行中); 点账号用状态切到整页对话 (返回键退回列表), 账号信息是底部抽屉;
// 长按账号出菜单 (改名, 移分组, 置顶, 复制邮箱, 刷新额度, 换 IP)。名称与分组写回云端, 折叠本机也记一份。
// 跳转目标 {"to":"plugin","plugin":CA_PLUGIN,"path":[接入, 账号, 会话]} 经 registerNavHandler 打开对应对话
private const val EVENT_BUFFER = 64
// 上次选中的接入 (总线 "云 Agent" 行也按它取进行中)
internal const val KEY_GATEWAY = "gateway"
// 进行中另由事件流的落定与发送触发重取, 定时只是兜底; 每次都算一次 Worker 请求 + DO 请求
private const val RUNS_POLL_MS = 30_000L
private const val RUNS_GAP_MS = 3_000L
private val HIDDEN = setOf(403, 404)
// 分组折叠写回云端的防抖 (每次写回要取一次工作区再整份提交)
private const val COLLAPSE_DEBOUNCE_MS = 1_500L

// 同一账号多久最多请云端盯一次, 一次最多几个 (与 Web 一致)
private const val WATCH_EVERY_MS = 120_000L
private const val WATCH_BATCH = 6

/** 插件在 space.page 挂了云 Agent 原生整页 (#1359) 的空间才整页显示, 按挂载认, 不认插件 id。 */
fun isCloudAgentSpace(s: Space, mounts: List<SlotMount> = PluginMounts.cache.flow.value): Boolean = hostPageOf(s, mounts) == HOST_CLOUD_AGENT_SPACE

private fun prefs(context: Context) = context.getSharedPreferences(CA_PREFS, Context.MODE_PRIVATE)
// 人员池的本地 Agent (#2496, 同 Web useLocalAgents): 回到前台与点刷新各读一次, 取不到就不画, 不设定时器
private suspend fun loadLocals(context: Context): List<LocalAgentRow>? = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(LocalAgents.PATH)).body?.let(LocalAgents::parse) }

/** 页面在前台 (至少 STARTED) 才轮询, 退到后台就停, 不在后台耗电。 */
@Composable
private fun rememberVisible(): Boolean {
    val owner = LocalLifecycleOwner.current
    var on by remember { mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, _ -> on = owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    return on
}

/** onRoot: 是否停在账号列表根 (不在对话里), 外壳据此决定画不画自己的顶栏; 默认不关心。 */
@Composable
fun CloudAgentBoard(modifier: Modifier = Modifier, onRoot: (Boolean) -> Unit = {}, presence: ChatPresence? = null) {
    val context = LocalContext.current.applicationContext
    val api = remember { CloudAgentApi(context) }
    val scope = rememberCoroutineScope()
    val visible = rememberVisible()
    val all = com.hengxin.aioa.ui.rememberAllMounts()
    val actions = remember(all) { hostActionsOf(widgetSpaceOf(CA_PLUGIN), all) }
    var gws by remember { mutableStateOf<List<CaGateway>?>(null) }
    var off by remember { mutableStateOf(false) }
    var gw by rememberSaveable { mutableStateOf(prefs(context).getString(KEY_GATEWAY, null).orEmpty()) }
    var list by remember { mutableStateOf<CaAccountList?>(null) }
    var runs by remember { mutableStateOf<List<CaRun>>(emptyList()) }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    var session by rememberSaveable { mutableStateOf<String?>(null) }
    var keep by rememberSaveable { mutableStateOf(false) }
    // 跳转目标的 path, 等接入列表到了再消费
    var navPath by remember { mutableStateOf<List<String>?>(null) }
    // 事件逐条派发给对话页: 当状态值传时同一帧到的 "落定" 和随后的忙闲会互相覆盖, 重取就丢了
    val events = remember { MutableSharedFlow<CaEvent>(extraBufferCapacity = EVENT_BUFFER) }
    var live by remember { mutableStateOf<Map<String, CaLive>>(emptyMap()) }
    var manage by remember { mutableStateOf(false) }
    var info by remember { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var sheet by remember { mutableStateOf<BoardSheet?>(null) }
    var renaming by remember { mutableStateOf<String?>(null) }
    var stats by remember { mutableStateOf(false) }
    var receipts by remember { mutableStateOf(false) }
    var locals by remember { mutableStateOf<List<LocalAgentRow>>(emptyList()) }
    val queue = remember(gw) { CaQuotaQueue({ api.quota(gw, it) }, initial = CaQuotaQueue.restore(gw)) }
    DisposableEffect(queue) { onDispose { CaQuotaQueue.keep(gw, queue) } }

    fun pickGw(id: String) {
        gw = id
        prefs(context).edit().putString(KEY_GATEWAY, id).apply()
    }
    fun pick(id: String?, projectId: String? = null) {
        picked = id
        session = projectId
        keep = projectId != null
    }
    suspend fun loadGws(force: Boolean = false) {
        runCatching { api.gateways(force) }.onSuccess { l ->
            gws = l
            if (l.none { it.id == gw }) pickGw(l.firstOrNull()?.id.orEmpty())
        }.onFailure { e -> if ((e as? CloudAgentApi.CaError)?.code in HIDDEN) off = true else { gws = gws ?: emptyList(); toastOf(context, e.message) } }
    }
    suspend fun loadList() {
        if (gw.isEmpty()) return
        runCatching { api.accounts(gw) }.onSuccess { list = it }.onFailure { list = list ?: CaAccountList(emptyList(), emptyList()); toastOf(context, it.message) }
    }
    // 进行中 (#1737 P3): 直连发送本机记 ([CaRuns]), 事件流推导落定; 服务端的 (经代理的发送, 桥接行) 只在打开, 手动刷新, 事件流断开, 或落定的账号有服务端在跑的行时取
    var serverRuns by remember(gw) { mutableStateOf<List<CaRun>>(emptyList()) }
    fun showLocal() { if (gw.isNotEmpty()) runs = CaRuns.merge(CaRuns.list(context, gw), serverRuns) }
    suspend fun fetchRuns() {
        if (gw.isEmpty()) return
        val before = runs.associate { it.messageId to it.status }
        serverRuns = runCatching { api.serverRuns(gw) }.getOrNull() ?: return
        val next = CaRuns.merge(CaRuns.list(context, gw), serverRuns)
        runs = next
        // 某个账号的回复落定 (回调写回) 就刷新它的额度, 列表里的剩余跟着变
        next.filter { it.accountId != null && before[it.messageId] == RUN_RUNNING && it.status != RUN_RUNNING }.mapNotNull { it.accountId }.toSet()
            .forEach { id -> scope.launch { queue.fetchOne(id) } }
    }
    // 一阵落定事件只重取一两次进行中
    val runsGate = remember(gw) { CaLoadGate<Unit>(RUNS_GAP_MS) }
    suspend fun loadRuns() = runsGate.run { fetchRuns() }

    // 直连事件流: 快照里每个账号的 "正在工作中" 与当前会话实时更新列表; 一条消息落定就重取进行中
    val stream = rememberCloudStream(api, gw, visible) { e ->
        if (e is CaEvent.Activity) {
            val next = liveMap(e.items, list?.accounts.orEmpty())
            if (next != live) live = next
            return@rememberCloudStream
        }
        // 单个账号的忙闲 (activity / typing / status): 直接改列表与对话里的 "正在…", 不等快照与 20 秒的会话列表
        if (e is CaEvent.Busy) {
            val id = e.accountId ?: list?.accounts?.firstOrNull { it.botId != null && it.botId == e.agentId }?.id ?: return@rememberCloudStream
            live = live + (id to busyLive(live[id], e))
        }
        // 一条回复落定 (message 事件或逐字最后一帧): 上游常不再补一个 "空闲" 状态, 这里收起该账号的忙, 否则列表与对话一直显示工作中
        settledAccount(e, list?.accounts.orEmpty())?.let { id -> live[id]?.takeIf { it.busy }?.let { l -> live = live + (id to idleLive(l)) } }
        events.tryEmit(e)
        settledAccount(e, list?.accounts.orEmpty())?.let { owner ->
            CaRuns.onEvent(context, gw, e, list?.accounts.orEmpty())
            showLocal()
            if (serverRuns.any { it.status == RUN_RUNNING && it.accountId == owner }) scope.launch { loadRuns() }
        }
    }

    // 在忙但没有具体动态的账号: 请云端盯它正在工作的会话, 列表里就能显示 "思考 / 调用工具" 这类实时动态
    val watched = remember { mutableMapOf<String, Long>() }
    LaunchedEffect(live, gw, visible) {
        if (gw.isEmpty() || !visible) return@LaunchedEffect
        val now = System.currentTimeMillis()
        live.filter { (id, l) -> l.busy && l.text.isNullOrEmpty() && now - (watched[id] ?: 0L) > WATCH_EVERY_MS }.entries.take(WATCH_BATCH).forEach { (id, l) ->
            watched[id] = now
            scope.launch { runCatching { api.watch(gw, id, l.sessionId) } }
        }
    }

    LaunchedEffect(Unit) { loadGws() }
    LaunchedEffect(visible) { if (visible) loadLocals(context)?.let { locals = it } }
    // 提醒直达: 处理器在页面组合时注册, 离开时注销; 没就绪时 NavRouter 先挂着
    DisposableEffect(Unit) {
        val off = registerNavHandler(CA_PLUGIN) { p -> navPath = p }
        onDispose { off() }
    }
    LaunchedEffect(navPath, gws) {
        val p = navPath ?: return@LaunchedEffect
        val l = gws ?: return@LaunchedEffect
        navPath = null
        val target = caNavOf(p) ?: return@LaunchedEffect
        if (l.none { it.id == target.gateway }) return@LaunchedEffect toastOf(context, "找不到这条接入, 可能已经删了")
        if (target.gateway != gw) pickGw(target.gateway)
        info = false
        pick(target.accountId, target.projectId)
    }
    // 分组折叠写回云端: 每组防抖, 合成的 "未分组" 只存本机
    val collapsing = remember { mutableMapOf<String, Job>() }
    fun collapse(g: CaGroup, v: Boolean) {
        if (g.id == UNGROUPED || gw.isEmpty()) return
        val at = gw
        collapsing[g.id]?.cancel()
        collapsing[g.id] = scope.launch {
            delay(COLLAPSE_DEBOUNCE_MS)
            runCatching { api.collapseGroup(at, g.id, v) }
        }
    }
    LaunchedEffect(gw) {
        list = null
        runs = emptyList()
        live = emptyMap()
        loadList()
    }
    // 打开时取一次服务端的; 事件流连着时不轮询, 断开时按 30 秒轮询 (回调写回的落定)
    LaunchedEffect(gw, visible) { if (gw.isNotEmpty() && visible) loadRuns() }
    LaunchedEffect(gw, visible, stream) {
        if (gw.isEmpty() || !visible || stream == StreamState.Live) return@LaunchedEffect
        while (true) {
            if (stream == StreamState.Off) loadRuns()
            delay(RUNS_POLL_MS)
        }
    }
    // 退后台: 还在跑的直连发送交服务端登记一次, 后台提醒照旧由网关回调发
    LaunchedEffect(gw, visible) { if (gw.isNotEmpty() && !visible) withContext(NonCancellable) { api.handOffRuns(gw) } }
    // 账号列表先出; 额度按列表顺序逐个补, 20 分钟内不重取 (#861, #23241); 发出与落定的账号失效后 3 秒重取
    val order = list?.let(::sidebarOrder).orEmpty()
    LaunchedEffect(gw, order.isNotEmpty(), visible) {
        if (gw.isEmpty() || order.isEmpty() || !visible) return@LaunchedEffect
        while (true) {
            queue.sweep(list?.let(::sidebarOrder).orEmpty())
            delay(CA_QUOTA_TTL_MS)
        }
    }
    // 选中的账号: 马上取一次, 之后每 2 分钟
    LaunchedEffect(gw, visible) { if (visible) followQuotaStale { g, _ -> queue.takeIf { g == gw } } }
    LaunchedEffect(gw, picked, visible) {
        val id = picked ?: return@LaunchedEffect
        if (!visible) return@LaunchedEffect
        while (true) {
            queue.fetchOne(id)
            delay(CA_QUOTA_POLL_MS)
        }
    }

    val c = Aioa.colors
    val current = gws?.firstOrNull { it.id == gw }
    val account = list?.accounts?.firstOrNull { it.id == picked }
    val acts = BoardActions(api, gw, scope, context, queue, reload = { scope.launch { loadList() } }, open = { sheet = it }, editName = { renaming = it }) { id, f ->
        list = list?.let { l -> l.copy(accounts = l.accounts.map { if (it.id == id) f(it) else it }) }
    }
    val openRun = { r: CaRun -> r.accountId?.let { pick(it, r.projectId) }; info = false }

    BackHandler(enabled = account != null) { pick(null) }
    LaunchedEffect(account == null) { onRoot(account == null) }
    // 头像统一 (#2123): 账号头像按 acct:<网关>/<账号> 读下发的那张; 主人设备首次把本机留着的看板娘序号报上去, 成员直接删
    LaunchedEffect(gw, list != null) { list?.let { l -> CaLocalFaces.migrate(context, gw, l.accounts.map { it.id }) } }
    androidx.compose.runtime.CompositionLocalProvider(LocalCaGateway provides gw) {
    if (account != null) {
        key(gw, account.id) {
            val host = ChatHost(
                api, gw, queue.entries[account.id], runs, live[account.id], events, stream, current?.notify, keep, visible = visible,
                onNotify = { v -> gws = gws?.map { if (it.id == gw) it.copy(notify = v) else it } },
                onBack = { pick(null) }, onInfo = { info = true },
                onSent = { if (stream == StreamState.Live) showLocal() else scope.launch { loadRuns() } },
                onSettled = { if (stream == StreamState.Live) showLocal() else scope.launch { loadRuns() }; scope.launch { queue.fetchOne(account.id) } },
            )
            // 外观 → 聊天样式选 静 时云 Agent 对话同群聊套静皮与静排法 (新稿 v5)
            com.hengxin.aioa.kit.StillChat(room = true, on = com.hengxin.hxui.LocalChatLook.current == com.hengxin.hxui.ChatLook.Still) {
                CloudAgentChat(host, account, session, { session = it; keep = false }, modifier)
            }
        }
        if (info) AccountInfoSheet(api, gw, account, queue.entries[account.id], runs, { scope.launch { queue.fetchOne(account.id) } }, openRun) { info = false }
    } else {
        Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            when {
                off -> StateBody(CardState.Empty, "云 Agent 网关插件还没启用, 在 \"我的 · 插件\" 里启用后再来。", emptyIcon = "plug") {}
                gws == null -> StateBody(CardState.Loading) {}
                gws!!.isEmpty() -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    StateBody(CardState.Empty, "还没有接入, 填服务地址与访问令牌新增一条。", emptyIcon = "server") {}
                    HxButton("新增接入", { manage = true }, icon = "plus")
                }
                else -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (gws!!.size > 1) KitChips(gws!!, { it.id == gw }, { it.name }, { g -> pickGw(g.id); pick(null) }, Modifier.weight(1f))
                        else Text(current?.name.orEmpty(), c.textSecondary, 13, Modifier.weight(1f))
                        // 调度统计, 回执监听: 插件在 space.action 挂的页头动作 (#1359); 派活没接成安卓还没有
                        for (a in actions) when (a.host) {
                            HOST_DISPATCH_STATS -> TopBarRound(a.icon ?: "chart-column", false, a.title) { stats = true }
                            HOST_RECEIPT_STATS -> TopBarRound(a.icon ?: "bell-ring", false, a.title) { receipts = true }
                        }
                        TopBarRound("refresh-cw", false) { scope.launch { loadGws(force = true); loadList(); loadRuns(); loadLocals(context)?.let { locals = it } } }
                        HxButton("管理接入", { manage = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "settings")
                    }
                    val l = list
                    if (l == null) StateBody(CardState.Loading) {}
                    else {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            SearchBox(query, "搜索 ${l.accounts.size} 个账号", { query = it }, Modifier.weight(1f))
                            TopBarRound("folder", false, "新建分组") { sheet = BoardSheet.AddGroup(newGroupParent(l.groups)) }
                        }
                        if (query.isEmpty()) LocalAgentsSection(locals)
                        if (query.isEmpty()) RecentRuns(runs, l, openRun)
                        AccountGroups(
                            CaListState(l, queue.entries, runs, live), gw, query, onPick = { pick(it.id) }, onMenu = { sheet = BoardSheet.Account(it) },
                            onGroupMenu = { sheet = BoardSheet.Group(it) }, onCollapse = ::collapse,
                            rename = CaRename(renaming, { renaming = null },
                                { a, v -> acts.save { api.patchAccount(gw, a.id, name = v); acts.local(a.id) { it.copy(name = v) } } },
                                { g, v -> acts.save { api.renameGroup(gw, g.id, v) } }),
                        )
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
    }
    sheet?.let { s -> BoardSheets(s, list, acts) { sheet = null } }
    if (stats) DispatchStatsSheet(presence, visible) { stats = false }
    if (receipts) ReceiptStatsSheet(visible) { receipts = false }
    if (manage) GatewaysDialog(api, { manage = false }) { scope.launch { loadGws() } }
}
