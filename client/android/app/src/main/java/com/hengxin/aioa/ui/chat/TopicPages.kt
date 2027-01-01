package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatRoom
import com.hengxin.aioa.kit.ChatRoomHandler
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import com.hengxin.aioa.proto.RailBot
import com.hengxin.aioa.proto.RailWorkers
import com.hengxin.aioa.proto.Reactions
import com.hengxin.aioa.proto.RevealLocal
import com.hengxin.aioa.proto.RevealPlace
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.ThreadFold
import com.hengxin.aioa.proto.ThreadFoldRow
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.aioa.ui.ForwardDialog
import com.hengxin.aioa.ui.agents.rememberNow
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitOverlay
import com.hengxin.hxui.KitOverlayKind
import com.hengxin.hxui.PageAction
import com.hengxin.hxui.PageFrame
import com.hengxin.hxui.TextDialog
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

// 议题列表页与议题内页 (#833): 取数在 TopicState, 画法在 pages 的 TopicViews / TopicRoomViews, 消息行复用群聊的 GroupRoom / GroupHandler / GroupBody

/**
 * 议题列表 (群顶栏 "议题 N" 与群信息 "议题" 行进来同一页): 右上 新议题; 点行进议题内页。
 * onBack 回来处; onOpened 在点开议题后调 (群信息里打开时先退出群信息)。
 */
@Composable
fun TopicListPage(model: ChatModel, group: String, onBack: () -> Unit, onOpened: () -> Unit = { model.groups.page = ChatPage.CHAT }) {
    val g = model.groups
    val t = g.topics
    val scope = rememberCoroutineScope()
    var filter by rememberSaveable(group) { mutableStateOf(TopicFilter.Open) }
    var error by remember(group) { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var attaching by remember(group) { mutableStateOf<TopicUnsorted?>(null) }
    var attachNew by remember(group) { mutableStateOf<TopicUnsorted?>(null) }
    val load: () -> Unit = { error = null; scope.launch { t.load(group).onFailure { error = it.message } } }
    LaunchedEffect(group) { load() }
    val meta = g.directory.metas[group]
    val open: (Long) -> Unit = { id -> t.show(group, id); onOpened() }
    // 进行中议题下 "N 个在干活" (切点 ui.chat.topic.rail, 同 Web 右栏): 在读名单的进度, presence 的工作中与此刻动态, 群开着时已加载消息里的卡
    val context = LocalContext.current
    val ctxRoom by produceState<com.hengxin.aioa.proto.CtxRoomBots?>(null, group) { value = com.hengxin.aioa.ui.ctx.CtxApi(context).room(group).getOrNull() }
    val now = rememberNow()
    val bots = ctxRoom?.bots.orEmpty().map { RailBot(it.id, it.name, it.topic, it.card, it.progress) }
    val typing = if (model.online) g.presence.typingIn(group, now) else emptyList()
    val cards = if (g.open == group) com.hengxin.aioa.ui.ctx.threadCards(g.messages) else emptyList()
    val rail = TopicRail({ tp -> RailWorkers.of(tp.id, tp.people.map { it.id to it.name }, bots, typing, cards, now) }, { tp -> t.railOpen(group, tp.id) }, { tp -> t.toggleRail(group, tp.id) }, topicFace)
    PageFrame("议题", onBack, sub = meta?.title ?: group, action = PageAction("新议题", "plus") { creating = true }) {
        TopicListView(t.lists[group], error, filter, { filter = it }, now, { open(it.id) }, load, rail, t.unsorted[group].orEmpty(), { attaching = it }) { creating = true }
    }
    // 挂到议题 (#2594): 选进行中的议题, 或先开一个再挂; 挂上后就地从未归类去掉
    val attach: (TopicUnsorted, Topic) -> Unit = { u, tp ->
        scope.launch {
            com.hengxin.aioa.ui.ctx.CtxApi(context).attach(u.gid, tp.id).onSuccess {
                t.unsorted[group] = t.unsorted[group].orEmpty().filter { it.gid != u.gid }
                kitToast("${u.name} 已挂到 ${tp.title}")
            }.onFailure { kitToast("没挂上: ${it.message}", error = true) }
        }
    }
    attaching?.let { u ->
        KitOverlay({ attaching = null }, KitOverlayKind.Sheet) {
            UnsortedAttachBody(u, t.lists[group], now, { attaching = null; attachNew = u }) { tp -> attaching = null; attach(u, tp) }
        }
    }
    attachNew?.let { u ->
        TopicCreateSheet("新议题", "", meta?.effectiveRepo?.url, "开议题并挂上", { attachNew = null }) { title, links ->
            val created = t.create(group, Topics.createBody(title, links)).getOrThrow()
            attachNew = null
            attach(u, created)
        }
    }
    if (creating) TopicCreateSheet("新议题", "", meta?.effectiveRepo?.url, "开议题", { creating = false }) { title, links ->
        val created = t.create(group, Topics.createBody(title, links)).getOrThrow()
        creating = false
        open(created.id)
    }
}

/** 议题内页: 顶部议题卡 (可收起, 就地改, 改动记录与回退), 议题里的消息, 输入框发到议题; 右上 结议题。 */
@Composable
fun TopicRoomPage(model: ChatModel, group: String, id: Long) {
    val g = model.groups
    val tps = g.topics
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val meta = g.directory.metas[group]
    val me = Who("me", Me.label, WhoKind.Me, Aioa.colors.accent)
    val room = remember(id) { ChatRoomState(me) { hhmm(System.currentTimeMillis()) } }
    val gr = remember(room) { GroupRoom(room) }
    val composer = remember(id) { g.composerOf("$group#topic:$id") }
    var topic by remember(id) { mutableStateOf(tps.lists[group]?.firstOrNull { it.id == id }) }
    var loaded by remember(id) { mutableStateOf<List<ServerFrame.Msg>>(emptyList()) }
    var head by remember(id) { mutableStateOf(false) }
    var ready by remember(id) { mutableStateOf(false) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var edits by remember(id) { mutableStateOf<List<TopicEdit>?>(null) }
    var threads by remember(id) { mutableStateOf<TopicThreadList?>(null) }
    // 议题流里线程折叠行 (#2595) 点开的线程: 弹层时间线点开时读一次, 群里的回复从已有消息里挑
    var foldOpen by remember(id) { mutableStateOf<String?>(null) }
    var foldEntries by remember(id) { mutableStateOf<List<ThreadEntryRow>?>(null) }
    var foldFailed by remember(id) { mutableStateOf<String?>(null) }
    // 议题卡默认收成一行, 点了展开 (#30230, 同 Web TopicView 的 PinnedLine)
    var panelOpen by rememberSaveable(id) { mutableStateOf(false) }
    var closing by remember { mutableStateOf(false) }
    var reassigning by remember { mutableStateOf(false) }
    var forwarding by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    var removing by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    // 谁贴了 (#999): 消息序号与点开的那种表情
    var whoFor by remember { mutableStateOf<Pair<Long, String>?>(null) }
    val reload: suspend () -> Unit = {
        tps.page(group, id).onSuccess { (t, msgs) -> topic = t; loaded = msgs; head = msgs.isEmpty(); error = null; ready = true }.onFailure { error = it.message }
        tps.edits(group, id).onSuccess { edits = it }
        tps.threads(group, id).onSuccess { threads = it }
    }
    LaunchedEffect(id) { reload() }
    // 定位 (#2126, 切点 ui.chat.message.reveal, 同 Web): 打开议题时带的 seq 或议题里点的引用; 没加载就往前取, 在别处换过去, 取不到给原因
    LaunchedEffect(tps.focus, ready) {
        val seq = tps.focus?.takeIf { ready } ?: return@LaunchedEffect
        tps.focus = null
        val want = tps.focusId.also { tps.focusId = null }
        val local = { RevealLocal(loaded.any { it.seq == seq }, !head, loaded.firstOrNull()?.seq) }
        val end = runReveal(RevealPlace(group, id), seq, local, { withContext(Dispatchers.IO) { ChatHistory(context).probe(seq, want) } }) { limit ->
            tps.page(group, id, loaded.firstOrNull()?.seq, limit).onSuccess { (_, older) -> head = older.size < limit; loaded = (older + loaded).distinctBy { it.seq } }
        }
        when (end) {
            RevealEnd.Here -> repeat(FOCUS_TRIES) { gr.idOfSeq(seq)?.let { room.focus(it); return@LaunchedEffect }; delay(FOCUS_POLL_MS) }
            is RevealEnd.Elsewhere -> g.revealAt(end.to, seq)
            is RevealEnd.Miss -> revealMiss(end) { tps.focusId = want; tps.focus = seq }
            is RevealEnd.Moved -> tps.focus = end.seq
        }
    }
    // 进行中的回合卡在插件后端时不在消息里 (#22166): 打开议题时取一次这个群的, 之后跟长连接的临时帧
    LaunchedEffect(group, id) { g.live.load(group) }
    // reaction 帧 (#999): 群流那份由 GroupReactions 换, 议题自己拉的 loaded 在这里换
    LaunchedEffect(id) { GroupReactions.frames.collect { f -> loaded = GroupReactions.withReactions(loaded, f.seq, f.raw) } }
    val rxOf: (Long) -> String? = { seq -> (loaded + g.messages).firstOrNull { it.seq == seq }?.reactions }
    val react: (Long, String) -> Unit = { seq, e ->
        GroupReactions.toggle(scope, context, seq, e, rxOf(seq)) { r -> loaded = GroupReactions.withReactions(loaded, seq, r); GroupReactions.show(g, seq, r) }
    }
    // 回群流定位: 关掉议题 (也离开列表) 再翻到那条
    fun toGroup(seq: Long) { tps.close(); g.page = ChatPage.CHAT; g.jumpTo(seq) }
    // 群流里同 id 的议题卡换了新版 (别人或 Agent 改卡, 结议题): 换上并重读改动记录
    LaunchedEffect(id) {
        snapshotFlow { g.messages.lastOrNull { m -> m.topicCard != null && !m.topicEnd && topicOf(m)?.first?.id == id }?.topicCard }.collect { raw ->
            val t = raw?.let { Topics.parse(JSONObject(it)) } ?: return@collect
            if (t != topic) { topic = t; tps.edits(group, id).onSuccess { edits = it } }
        }
    }
    val ctxRoom by produceState<com.hengxin.aioa.proto.CtxRoomBots?>(null, group) { value = com.hengxin.aioa.ui.ctx.CtxApi(context).room(group).getOrNull() }
    val ctxBots = ctxRoom?.bots.orEmpty()
    // @ 候选同群聊: 群成员与在读的 Agent
    val members = rememberRoomMembers(group, meta)
    val candidates = remember(meta, members, ctxRoom) { MentionOps.candidates(meta, members, Me.uid, ctxRoom?.polls.orEmpty()) + com.hengxin.aioa.ui.ctx.botTargets(ctxBots, id) }
    val atNames = remember(candidates) { MentionOps.names(candidates) }
    val owners = remember(ctxBots) { ctxBots.associateBy { it.id } }
    val lead = topic?.track?.owner?.id
    val look = GroupLook(emptyMap(), meta?.agents?.mapNotNull { it.sourceId }?.toSet().orEmpty(), owners, lead) { colorOf(it) }
    // 静 (新稿 v5) 套同群聊的静排法与时间分隔
    val still = com.hengxin.hxui.LocalChatLook.current == com.hengxin.hxui.ChatLook.Still
    LaunchedEffect(gr, owners, still, lead) {
        // 这个议题里进行中的回合卡 (#22166): 按 ev.topic 筛, 对上 ev 行的原地画, 其余画在最后
        snapshotFlow { liveMerge((loaded + g.messages.filter { it.topic == id }).distinctBy { it.seq }.sortedBy { it.seq }, g.live.of(group), id) to g.pendingHere(id) }.collect { (merged, wait) ->
            gr.sync(foldThreads(merged.messages), wait, me, look, System.currentTimeMillis(), stream = false, tail = merged.tail, still = still)
        }
    }
    val base = GroupHandler(
        g, gr, composer, meta?.canManage == true, emptyList(),
        onForward = { forwarding = it }, onDigest = {}, onRemove = { removing = it }, onSaveDrive = null,
        onFace = {}, onFaceLong = {}, faces = emptyMap(),
        body = { m, fg -> GroupBody(model, group, m, fg, MentionOps.namesOf(m.mentions, candidates, atNames), onBundle = {}, parts = emptyList()) },
        // 接入 Agent (#844): + 里, 与群聊页同一处; 接入页预选本议题
        extras = if (meta?.isDm == true) emptyList() else listOf(
            ChatAction("agent", com.hengxin.aioa.Constants.CONNECT_AGENT) {
                g.connectTopic = com.hengxin.aioa.proto.AgentConnect.Topic(id, topic?.title.orEmpty())
                g.settingsConnect = true
                g.page = ChatPage.SETTINGS
            },
        ),
        onMoreMenu = { g.page = ChatPage.SETTINGS },
        // 表情反应同群聊 (#999, 切点 ui.chat.message.reactions / ui.chat.message.react.pick)
        below = { m ->
            val rx = if (m.deleted == null) Reactions.parse(m.reactions) else emptyList()
            if (rx.isEmpty()) null
            else ({
                androidx.compose.foundation.layout.Column(horizontalAlignment = if (m.mine) androidx.compose.ui.Alignment.End else androidx.compose.ui.Alignment.Start) {
                    ReactionRow(rx, Me.uid, { e -> react(m.seq, e) }, { e -> whoFor = m.seq to e })
                }
            })
        },
        reactTop = { m, close -> if (m.deleted != null || m.seq <= 0 || m.systemLine) null else ({ ReactPickRow(Reactions.parse(m.reactions), Me.uid) { e -> react(m.seq, e); close() } }) },
        mention = { if (!room.draft.endsWith("@")) room.draft = room.draft + (if (room.draft.isEmpty() || room.draft.endsWith(" ")) "@" else " @") },
    )
    val handler = object : ChatRoomHandler by base {
        override suspend fun send(msg: ChatMsg): Boolean {
            gr.cidOf(msg.id)?.let { cid -> g.pending.firstOrNull { it.cid == cid } }?.let { p -> g.retry(p); return g.pending.firstOrNull { it.cid == p.cid }?.failed != true }
            g.replyTo = msg.replyTo?.let { gr.source[it] }
            val tokens = MentionOps.tokens(msg.text, composer.picked)
            composer.picked.clear()
            val before = g.pending.size
            val ok = g.send(msg.text, tokens, id)
            if (g.pending.size > before) g.pending.lastOrNull()?.let { gr.claim(msg.id, it.cid) }
            return ok
        }
        override fun onBack() { if (room.picked != null) room.picked = null else tps.close() }
        override fun onTitle() { panelOpen = !panelOpen }
        override fun onReachTop() {
            val first = loaded.firstOrNull()?.seq ?: return
            if (head) return
            scope.launch { tps.page(group, id, first).onSuccess { (_, older) -> head = older.isEmpty(); loaded = (older + loaded).distinctBy { it.seq } } }
        }
        // 线程折叠行 (#2595, 切点 ui.topic.thread.fold): 点了开线程弹层
        override fun onNotice(msg: ChatMsg): (() -> Unit)? = gr.source[msg.id]?.takeIf { it.systemLine }?.thread?.let { tid ->
            {
                foldOpen = tid; foldEntries = null; foldFailed = null
                scope.launch { runCatching { tps.thread(group, tid).getOrThrow() }.onSuccess { foldEntries = it }.onFailure { foldFailed = it.message ?: TopicThreads.FAILED } }
                Unit
            }
        }
        override fun onQuote(quoted: String) { seqOf(quoted)?.let { s -> tps.focusId = loaded.firstNotNullOfOrNull { m -> m.reply?.takeIf { it.seq == s }?.id }; tps.focus = s } }
    }
    val t = topic
    val now = rememberNow()
    val atQuery = MentionOps.query(room.draft, candidates.map { it.label })
    androidx.compose.runtime.SideEffect {
        room.hint = if (still && t != null) Topics.sendHint(t) else Topics.ROOM_HINT
        // 静的页头居中且右边有 结议题, 副行只写群名 (议题状态在议题条上)
        room.subtitle = t?.takeUnless { still }?.let { Topics.roomSub(meta?.title ?: group, it) } ?: (meta?.title ?: group)
    }
    com.hengxin.aioa.kit.StillChat(room = true, on = still) { ChatRoom(
        room, handler, t?.title ?: "议题", modifier = Modifier.imePadding(),
        banner = {
            when {
                t != null -> TopicPanelView(
                    t, panelOpen, { panelOpen = !panelOpen }, true,
                    { f, v -> tps.patch(group, id, JSONObject().put(f.wire, v.ifBlank { JSONObject.NULL })).onSuccess { topic = it; tps.edits(group, id).onSuccess { e -> edits = e } }.getOrThrow() },
                    ::toGroup, { l -> runCatching { uri.openUri(l.url) } }, topicFace, edits, now,
                    { e -> tps.revert(group, id, e.id).onSuccess { topic = it; tps.edits(group, id).onSuccess { x -> edits = x } }.getOrThrow() },
                    people = loaded.map { Names.of(it) }.distinct().joinToString(", "),
                    threads = threads,
                    loadThread = { tid -> tps.thread(group, tid).getOrThrow() },
                    escalateThread = { tid -> tps.escalate(group, tid).getOrThrow() },
                    group = meta?.title ?: group,
                    atOf = { seq -> (loaded + g.messages).firstOrNull { it.seq == seq }?.ts },
                    onReassign = { reassigning = true }.takeIf { candidates.any { it.agent } },
                )
                error != null -> KitError(error.orEmpty(), Modifier.padding(horizontal = 16.dp), title = "议题没取到", onRetry = { scope.launch { reload() } })
                else -> KitLoading(Modifier.padding(horizontal = 16.dp), rows = 2)
            }
        },
        composerTop = {
            val q = atQuery
            if (q != null && candidates.isNotEmpty()) MentionList(MentionOps.filter(candidates, q)) { c ->
                room.draft = room.draft.dropLast(q.length + 1) + "@${c.label} "
                if (composer.picked.none { it.token == c.token }) composer.picked.add(c)
            }
            else if (t != null && !still) TopicSendLabel(t.title)
        },
        actions = {
            if (t?.open == true) HxButton("结议题", { closing = true }, Modifier.padding(end = 4.dp), variant = if (still) HxButtonVariant.Ghost else HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "topic-done".takeUnless { still })
        },
    ) }
    // 议题里我能处理的 Agent (#881): 结完逐个回到群里或一起删除
    val releasing = remember(ctxBots, id, meta?.role) { TopicRelease.releasable(ctxBots, id, meta?.role) }
    val picks = remember(id) { mutableStateMapOf<String, String>() }
    if (t != null) TextDialog(
        closing, Topics.closeTitle(t), "", { c ->
            tps.close(group, id, c).onSuccess { topic = it; tps.edits(group, id).onSuccess { e -> edits = e } }.getOrThrow()
            TopicRelease.releaseAll(com.hengxin.aioa.ui.ctx.CtxApi(context), releasing, picks)
            closing = false
        },
        { closing = false }, label = "结论", placeholder = "这件事最后怎么样了", confirmLabel = "结议题", description = "结论作为一条消息发回群流, 议题标为已结。",
        extra = { TopicReleaseRows(releasing, picks) },
    )
    // 线程折叠行点开的弹层 (#2595): 同议题卡 协作 分段点开的那个, 对话后面接 群里的回复 (接着线程回的回合卡)
    foldOpen?.let { tid ->
        val row = threads?.threads?.firstOrNull { it.id == tid }
        val replies = (loaded + g.messages).filter { it.topic == id && it.thread == tid && !it.systemLine && it.deleted == null && it.card != null }.distinctBy { it.seq }
        val more = replies.map { ThreadEntryRow(it.seq, ThreadFold.REPLY, Names.of(it), it.text, it.ts) }
        if (row != null) StillSheet(true, { foldOpen = null }) {
            TopicThreadSheet(row, id, foldEntries?.let { it + more }, foldFailed, now, accepts = TopicThreads.accepts(t?.track?.acceptance.orEmpty(), tid), onOpenTopic = { foldOpen = null }) {
                scope.launch { runCatching { tps.thread(group, tid).getOrThrow() }.onSuccess { foldEntries = it }.onFailure { foldFailed = it.message ?: TopicThreads.FAILED } }
            }
        }
    }
    // 换人 (新稿 v5 议题页负责人行): 从在读的 Agent 里挑一个当负责人, 租约交给它自己续
    if (reassigning) ActionSheet(
        "换负责人",
        candidates.filter { it.agent }.map { a ->
            SheetAction("user", a.label) {
                reassigning = false
                val owner = JSONObject().put("id", a.sid ?: a.token).put("name", a.label).put("lease", 0)
                scope.launch { tps.patch(group, id, JSONObject().put(TopicField.Owner.wire, owner)).onSuccess { topic = it; tps.edits(group, id).onSuccess { e -> edits = e } }.onFailure { com.hengxin.hxui.kitToast(it.message ?: "没换成") } }
            }
        },
        { reassigning = false },
    )
    whoFor?.let { (seq, e) -> ReactWhoSheet(Reactions.parse(rxOf(seq)), Me.uid, e) { whoFor = null } }
    forwarding?.let { m -> ForwardDialog(model, m) { forwarding = null } }
    removing?.let { m ->
        KitConfirm(true, "删除这条消息?", onConfirm = { g.remove(m, MessageDb.LOCAL_MODE); removing = null }, onDismiss = { removing = null }, description = "只从本机删除, 议题里其他人仍能看到。", action = "删除", danger = true)
    }
}

/** 议题流里的协作线程收成每线程一行 (#2595, 切点 ui.topic.thread.fold, 同 Web TopicView): 折叠行是该线程最新一条换成系统提示行, 点了开线程弹层。 */
internal fun foldThreads(list: List<ServerFrame.Msg>): List<ServerFrame.Msg> =
    ThreadFold.fold(list, { it.seq }) { m -> m.thread?.takeIf { !m.systemLine && m.deleted == null } }.map { r ->
        when (r) {
            is ThreadFoldRow.Msg -> r.msg
            is ThreadFoldRow.Fold -> list.first { it.seq == r.seq }.copy(text = r.text, systemLine = true, card = null, progress = null, reply = null, mentions = emptyList(), file = null, html = null, kb = null, reactions = null)
        }
    }

// 拉到原消息后等议题列表重排出那一行再滚过去
private const val FOCUS_TRIES = 20
private const val FOCUS_POLL_MS = 30L
