package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.Constants
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.Pending
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatQuote
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.SendState
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

// 群聊 / 私聊接组件库整页聊天 ChatRoom (#230): 服务端消息 + 本地待发 -> ChatMsg, 界面动作在 GroupRoomPage.kt 交给 ChatGroups。
// 从输入栏发的: ChatRoom 先插本地气泡 (local-N), 发出后按 cid 认领; 回执到了沿用本地 id, 不重播入场也不闪
// ChatRoomState.outgoing 给本地气泡的 id 前缀
internal const val LOCAL_PREFIX = "local-"
private const val MSG_PREFIX = "m"
private const val CID_PREFIX = "c"
private const val BRIDGE_MODE = "bridge"
// 和组件库的自动分隔一样: 隔 5 分钟出一条时间
private const val GAP_MS = 5 * 60_000L
private const val PCT = 100
const val ROLE_MEMBER_LABEL = "成员"
// 系统提示行 (撤回) 的发言方: 不是我, 免得被当成我方最后一条挂 "已发送"
private val SYSTEM = Who("system", "", WhoKind.Person, Color.Transparent)

/** 服务端消息在 ChatRoom 里的 id: 自己发的按 cid (和发送中那条同一个), 认领过的用本地 id; 其余按 seq。 */
internal fun roomId(m: ServerFrame.Msg, alias: Map<String, String>): String =
    m.cid?.takeIf { m.mine }?.let { alias[it] ?: CID_PREFIX + it } ?: MSG_PREFIX + m.seq

internal fun pendingId(p: Pending, alias: Map<String, String>): String = alias[p.cid] ?: CID_PREFIX + p.cid

/** 引用 / 跳转用的 seq; 不是服务端消息的 id 给 null。 */
internal fun seqOf(id: String): Long? = id.takeIf { it.startsWith(MSG_PREFIX) }?.drop(MSG_PREFIX.length)?.toLongOrNull()

/**
 * 分隔行: 跨天写 "昨天 20:15" / "12月1日 20:15" (跨年带年份), 同一天隔 5 分钟写时间, 其余不画 ("")。
 * 组件库只认 "HH:mm", 群聊有多天历史, 所以由这里算好给 ChatMsg.divider。
 */
internal fun dividerOf(ts: Long, prev: Long?, now: Long, tz: TimeZone = TimeZone.getDefault()): String {
    val day = { t: Long -> (t + tz.getOffset(t)) / DAY_MS }
    val time = fmt("HH:mm", tz).format(Date(ts))
    if (prev != null && day(prev) == day(ts)) return if (ts - prev >= GAP_MS) time else ""
    val diff = day(now) - day(ts)
    val year = { t: Long -> Calendar.getInstance(tz).apply { timeInMillis = t }.get(Calendar.YEAR) }
    return when {
        diff == 0L -> time
        diff == 1L -> "昨天 $time"
        year(now) == year(ts) -> fmt("M月d日 HH:mm", tz).format(Date(ts))
        else -> fmt("yyyy年M月d日 HH:mm", tz).format(Date(ts))
    }
}

private const val DAY_MS = 86_400_000L
private fun fmt(p: String, tz: TimeZone) = SimpleDateFormat(p, Locale.CHINA).apply { timeZone = tz }

/**
 * 标题栏副标题: 单聊 "真人 · 在线" (peer 为对方在线说明, 来自 online 帧, #139); 多人群 "n 人 · m 个 Agent";
 * 自己的群写精选, 免打扰, Agent 数。有人输入 / 监听时由调用方顶替。agents 由调用方按 [roomAgentCount] 算。
 */
internal fun roomSub(meta: ChatMeta?, online: Boolean, peer: String? = null, agents: Int = meta?.agents?.size ?: 0): String {
    if (!online) return "未连接"
    return when {
        meta?.isDm == true -> listOfNotNull("真人", peer).joinToString(" · ")
        meta?.shared == true -> "${meta.members} 人 · $agents 个 Agent"
        else -> listOfNotNull(
            digestLabel(meta?.digest),
            if (meta?.notify == NotifyMode.MUTE) "免打扰" else null,
            agents.takeIf { it > 0 }?.let { "$it 个 Agent" },
        ).joinToString(" · ")
    }
}

/**
 * 群里的 Agent 数 (#2323, 同 Web 页头 HeaderPeople): 在读名单 (GET chats/{ch}/ctx) 里已接入的外接令牌 (云 Agent 用户触发, 本地 Agent) + 定时巡群 polls;
 * 名单没取到时才退回群资料的 meta.agents (群主私有的定时巡群列表, 子号拿到的群资料里没有, 也不含外接令牌)。
 */
internal fun roomAgentCount(room: com.hengxin.aioa.proto.CtxRoomBots?, meta: ChatMeta?): Int =
    room?.let { r -> r.bots.count { it.joined } + r.polls.size } ?: (meta?.agents?.size ?: 0)

/** 发送者的样子: 群里的身份 (群主 / 管理员, 成员不标), 是不是 Agent, 本地 Agent 的颁发人 (ctx:<id> -> 名字), 头像底色。 */
internal class GroupLook(val roles: Map<String, String>, val agents: Set<String>, val owners: Map<String, com.hengxin.aioa.proto.CtxChatBot>, val tint: (String) -> Color) {
    /** 来源是不是 Agent (消息与正在输入同一个判定, #1213): 外接令牌 ctx:<id>, 群里的 Agent, 登记过的 Agent。 */
    fun isAgent(sid: String?): Boolean = com.hengxin.aioa.proto.Ctx.isCtxSource(sid) || sid in agents || Names.isAgent(sid)
}

// toggle: 块头能点开合 (只 @ 了几个且各一条时块头只写 "N 个 Agent 回复", 不能点)
internal data class ThreadRowData(val key: String, val label: String, val open: Boolean, val toggle: Boolean = true)

// 回合卡时间线上插过的补充 (#805 note.ins): MsgConv.turnMoved 据此把补充只画在卡里 (#29821, 同 Web BridgeConv insOf)
private fun insOf(card: MsgCard?): List<Long> = if (card?.face == null) emptyList() else card.parts.mapNotNull { (it as? com.hengxin.aioa.proto.MsgCardPart.Note)?.ins }

private fun cardOf(m: ServerFrame.Msg): MsgCard? =
    if (m.deleted != null) null else m.card?.let { runCatching { MsgCards.parse(org.json.JSONObject(it)) }.getOrNull() }

/**
 * 一个群的 ChatRoomState 与 ChatGroups 的消息 / 待发对齐。
 * source: 显示 id -> 服务端消息 (菜单, 资料卡, 自定义正文都按它); pendingOf: 显示 id -> 待发 (上传进度, 失败原因)。
 */
internal class GroupRoom(val room: ChatRoomState) {
    val source = mutableStateMapOf<String, ServerFrame.Msg>()
    val pendingOf = mutableStateMapOf<String, Pending>()
    // 群流的框 (#904, 切点 ui.chat.message.fold-into-card, core MsgConv.chatConvs): 桥接一回合的回复与非桥接原地连发收成框, 框在首条的位置; 块头画在框里第一条露出的消息上 (显示 id -> 行), 展开的框记键
    val threadRows = mutableStateMapOf<String, ThreadRowData>()
    val threadOpen = mutableStateMapOf<String, Boolean>()
    // 露出来的块里各条的显示 id: 缩进并画线程竖线 (ChatRoomHandler.inThread); 值为真是块内第二个回复人起的第一条, 上方留空不断线 (threadGap)
    val threadMsgs = mutableStateMapOf<String, Boolean>()
    private var threadOf: Map<Long, String> = emptyMap()
    // 我 @ 桥接 Agent 的那条 (显示 id) 下面的 "已回复 N 条" 与它的框锚 seq
    val rootRows = mutableStateMapOf<String, List<Pair<String, Long>>>()
    // 议题卡与展开在卡下的被收进消息 (#833): 显示 id -> 群流里那一格
    val topicSlots = mutableStateMapOf<String, TopicSlot<ServerFrame.Msg>>()
    // 进行中的回合卡 (#22166) 还没有 ev 行的那几张 (首段之前的开张卡): 显示 id -> 卡, 画在群流 (议题) 最后; 没有 seq, 不给消息操作
    val live = mutableStateMapOf<String, ServerFrame.Msg>()
    // cid -> 本地气泡 id, 与反查
    private val alias = mutableMapOf<String, String>()
    private val claimed = mutableMapOf<String, String>()
    // 云 Agent 群消息版式 (#1835, 切点 ui.chat.turn.layout, core kit turnLayout): A 原位的淡提示画在它后面那条上方 (显示 id -> 提示), B 带定位键的短回复 (显示 id -> 卡 seq), 每个发送者最近那张卡 (胶囊跳到它)
    val turnMoved = mutableStateMapOf<String, com.hengxin.aioa.kit.TurnSlot.Moved>()
    // A 版式离得近 (#29821): 原位与卡之间串虚线的那几条 (显示 id)
    val turnLink = mutableStateMapOf<String, Long>()
    val turnLocate = mutableStateMapOf<String, Long>()
    var turnLatest by mutableStateOf<Map<String, Long>>(emptyMap())
        private set
    // 群流 一件事一张卡 (#2340, 外观 → 群流 选 card 时, 同 Web onecard/Flow.tsx): 锚的 seq -> 卡 (画在锚下面, 取代投递状态行), 议题卡的 seq -> 变化一行 (顶替整张议题卡),
    // 每个 Agent 最新一张卡的锚 seq (只有它跟 presence 的此刻状态); 逐条时都空
    val oneCards = mutableStateMapOf<Long, OneCardGroup>()
    val oneTopics = mutableStateMapOf<Long, TopicDelta>()
    var oneLatest by mutableStateOf<Map<String, Long>>(emptyMap())
        private set
    // 这次打开已按哪个已读位置定位过 (UnreadLanding): 进议题再回来不再跳到未读线
    var landedAt: Pair<Long, Boolean>? = null
    fun toggleThread(key: String) { if (threadOpen.remove(key) == null) threadOpen[key] = true }

    /** 要跳到的那条收在框里没露出来时先展开那个框; 展开了返回 true (列表重排后再跳)。 */
    fun reveal(seq: Long): Boolean {
        threadOf[seq]?.takeIf { !threadOpen.containsKey(it) }?.let { threadOpen[it] = true; return true }
        return false
    }

    fun claim(localId: String, cid: String) { alias[cid] = localId; claimed[localId] = cid }

    /** 本地气泡认领过的待发 (重发用)。 */
    fun cidOf(id: String): String? = claimed[id] ?: id.takeIf { it.startsWith(CID_PREFIX) }?.drop(CID_PREFIX.length)

    // 收进回合卡卡顶的那条 (#28146): 那条 seq -> 卡 seq
    private var asks: Map<Long, Long> = emptyMap()

    /** seq 的显示 id; 收进回合卡卡顶的那条给卡的 (#28146)。 */
    fun idOfSeq(seq: Long): String? = source.entries.firstOrNull { it.value.seq == seq }?.key ?: asks[seq]?.let { c -> source.entries.firstOrNull { it.value.seq == c }?.key }

    /**
     * stream 为真是群流: 照切点 ui.chat.topic.stream 的 core 排 (发进议题的不出现, 议题卡放在根 seq, 收进的折在卡下);
     * 为假是议题内页, 消息已是这个议题的。anchor 是开成议题选择态的起点, 那条上方画 "从这里开始"。
     * tail 是还没有 ev 行的进行中回合卡 (#22166, liveMerge 算好), 排在消息之后, 待发之前 (同 Web Conversation)。
     */
    fun sync(messages: List<ServerFrame.Msg>, pending: List<Pending>, me: Who, look: GroupLook, now: Long, unfolded: Set<Long> = emptySet(), stream: Boolean = true, anchor: Long? = null, tail: List<ServerFrame.Msg> = emptyList(), layout: com.hengxin.aioa.kit.TurnLayout = com.hengxin.aioa.kit.TurnLayout.DEFAULT, flow: String = OneCards.FLOW_DEFAULT) {
        val uniq = messages.distinctBy { it.seq }
        // 一件事一张卡 (#2340): 分组只问 OneCards.rows, 不走下面的框, 回合挪位与议题卡下展开 (卡已经把一件事收在一处)
        if (stream && flow == OneCards.FLOW_CARD) return syncOne(uniq, pending, me, look, now, tail)
        if (oneCards.isNotEmpty()) oneCards.clear()
        if (oneTopics.isNotEmpty()) oneTopics.clear()
        val arranged = if (stream) Topics.arrange(uniq, { it.seq }, { it.topic != null }, ::topicOf, unfolded) else uniq.map { TopicSlot(it) }
        // 云 Agent 群消息版式 (#1835): 群流照 turnLayout 排, A 的淡提示记在它后面那条上 (排好后换成显示 id)
        val laid = if (stream) layTurns(arranged, layout) else null
        val slots = laid?.first ?: arranged
        val movedBefore = laid?.second.orEmpty()
        val list = slots.map { it.item }
        val out = ArrayList<ChatMsg>(list.size + pending.size)
        var prev: Long? = null
        val next = HashMap<String, ServerFrame.Msg>()
        // 桥接与否看服务端盖在消息来源上的 mode (#904), 旧消息再看在读名单的 mode; 都没有按非桥接
        val bridged = list.filter { it.agentMode == BRIDGE_MODE }.mapNotNullTo(HashSet()) { it.sid } + look.owners.filterValues { it.mode == BRIDGE_MODE }.keys
        val cards = list.associate { it.seq to cardOf(it) }
        val folded = com.hengxin.aioa.proto.MsgConv.chatConvs(list.map { com.hengxin.aioa.proto.ConvMsg(it.seq, it.ts, it.mine, it.sid ?: it.src, it.mentions, it.reply?.seq, it.deleted != null, cards[it.seq]?.face != null, insOf(cards[it.seq])) }) { it in bridged }
        val bySeq = list.associateBy { it.seq }
        // 只 @ 一个 Agent 的那条收进它的回合卡卡顶 (#28146, 同 Web MessageItem AskQuote): 群流不再单画, 卡的引用画整句; 跳到那条时落到卡上
        val askOf = folded.asks.mapNotNull { (card, a) -> bySeq[a]?.let { card to it } }.toMap()
        asks = folded.asks.entries.associate { (card, a) -> a to card }
        val threads = HashMap<String, ThreadRowData>()
        val hiddenIn = HashMap<Long, String>()
        val inThreads = HashMap<String, Boolean>()
        val roots = HashMap<String, List<Pair<String, Long>>>()
        val tops = HashMap<String, TopicSlot<ServerFrame.Msg>>()
        slots.forEach { s ->
            val m = s.item
            // 收进框里的只在框里画 (#904), 框在它首条的位置
            if (m.seq in folded.hidden) return@forEach
            val id = roomId(m, alias)
            next[id] = m
            if (s.topic != null || s.under != null) tops[id] = s
            val box = folded.threads[m.seq].orEmpty()
            folded.roots[m.seq]?.let { l -> roots[id] = l.map { r -> com.hengxin.aioa.proto.MsgConv.rootReplyLine(look.owners[r.agent]?.name ?: r.agent, r.n, l.size > 1) to r.anchor } }
            if (box.isEmpty()) out += toMsg(m, id, me, look, if (m.seq == anchor) Topics.ANCHOR_LINE else dividerOf(m.ts, prev, now), askOf[m.seq])
            else {
                // 框 (切点 ui.chat.thread.multi, core ThreadMulti.block, 同 Web BridgeReplies): 收起时只露最新一条, 块头画在框里第一条露出的消息上方; 每条照普通消息画
                val key = com.hengxin.aioa.proto.ThreadMulti.key(m.seq)
                val b = com.hengxin.aioa.proto.ThreadMulti.block(box, threadOpen.containsKey(key))
                val shown = b.segs.flatMap { it.seqs }.toSet()
                box.forEach { t -> t.replies.filter { it !in shown }.forEach { hiddenIn[it] = key } }
                var first = true
                b.segs.forEachIndexed { si, seg ->
                    seg.seqs.mapNotNull(bySeq::get).forEachIndexed { i, x ->
                        val xid = roomId(x, alias)
                        next[xid] = x
                        inThreads[xid] = si > 0 && i == 0
                        if (si == 0 && i == 0) b.line?.let { threads[xid] = ThreadRowData(key, it, threadOpen.containsKey(key), b.toggle) }
                        out += toMsg(x, xid, me, look, if (first) dividerOf(m.ts, prev, now) else "", askOf[x.seq])
                        first = false
                    }
                }
            }
            prev = m.ts
        }
        val seqId = next.entries.associate { (k, v) -> v.seq to k }
        val moved = movedBefore.entries.mapNotNull { (seq, h) -> seqId[seq]?.let { it to h } }.toMap()
        turnMoved.keys.filter { it !in moved }.forEach { turnMoved.remove(it) }
        moved.forEach { (k, v) -> if (turnMoved[k] != v) turnMoved[k] = v }
        val loc = laid?.third?.locate.orEmpty().entries.mapNotNull { (seq, card) -> seqId[seq]?.let { it to card } }.toMap().takeIf { layout == com.hengxin.aioa.kit.TurnLayout.Locate }.orEmpty()
        turnLocate.keys.filter { it !in loc }.forEach { turnLocate.remove(it) }
        loc.forEach { (k, v) -> if (turnLocate[k] != v) turnLocate[k] = v }
        val link = laid?.third?.link.orEmpty().entries.mapNotNull { (seq, card) -> seqId[seq]?.let { it to card } }.toMap().takeIf { layout == com.hengxin.aioa.kit.TurnLayout.Latest }.orEmpty()
        turnLink.keys.filter { it !in link }.forEach { turnLink.remove(it) }
        link.forEach { (k, v) -> if (turnLink[k] != v) turnLink[k] = v }
        laid?.third?.latest.orEmpty().let { if (it != turnLatest) turnLatest = it }
        val lives = HashMap<String, ServerFrame.Msg>()
        tail.forEach { t ->
            val id = liveId(t)
            if (id in lives) return@forEach
            lives[id] = t
            out += toMsg(t, id, me, look, dividerOf(t.ts, prev, now))
            prev = t.ts
        }
        live.keys.filter { it !in lives }.forEach { live.remove(it) }
        lives.forEach { (k, v) -> if (live[k] != v) live[k] = v }
        threadOf = hiddenIn
        threadMsgs.keys.filter { it !in inThreads }.forEach { threadMsgs.remove(it) }
        inThreads.forEach { (k, v) -> if (threadMsgs[k] != v) threadMsgs[k] = v }
        threadRows.keys.filter { it !in threads }.forEach { threadRows.remove(it) }
        threads.forEach { (k, v) -> if (threadRows[k] != v) threadRows[k] = v }
        rootRows.keys.filter { it !in roots }.forEach { rootRows.remove(it) }
        roots.forEach { (k, v) -> if (rootRows[k] != v) rootRows[k] = v }
        topicSlots.keys.filter { it !in tops }.forEach { topicSlots.remove(it) }
        tops.forEach { (k, v) -> if (topicSlots[k] != v) topicSlots[k] = v }
        // 回执和本地那行同时在的一瞬间只留回执
        val sent = list.mapNotNullTo(HashSet()) { it.cid }
        val waiting = HashMap<String, Pending>()
        pending.filter { it.cid !in sent }.forEach { p ->
            val id = pendingId(p, alias)
            waiting[id] = p
            out += ChatMsg(
                id, me, p.text, hhmm(p.ts),
                replyTo = p.reply?.let { MSG_PREFIX + it.seq }, quote = p.reply?.let { ChatQuote(it.src, plainPreview(it.text)) },
                state = if (p.failed) SendState.Failed else SendState.Sending, divider = dividerOf(p.ts, prev, now),
            )
            prev = p.ts
        }
        // 还没认领的本地气泡 (发送协程还没跑到) 留着, 排在最新
        val ids = out.mapTo(HashSet()) { it.id }
        room.messages.filter { it.id.startsWith(LOCAL_PREFIX) && it.id !in ids && it.id !in claimed }.forEach { out += it }
        source.keys.filter { it !in next }.forEach { source.remove(it) }
        next.forEach { (k, v) -> if (source[k] != v) source[k] = v }
        pendingOf.keys.filter { it !in waiting }.forEach { pendingOf.remove(it) }
        waiting.forEach { (k, v) -> if (pendingOf[k] != v) pendingOf[k] = v }
        apply(out)
    }

    /** 一件事一张卡的群流 (#2340): 锚 / 普通消息 / 议题变化一行 各占一格, 收进卡的不单画; 进行中的回合卡与待发同逐条。 */
    private fun syncOne(uniq: List<ServerFrame.Msg>, pending: List<Pending>, me: Who, look: GroupLook, now: Long, tail: List<ServerFrame.Msg>) {
        val all = uniq.map { oneOf(it, look) }
        val rows = OneCards.rows(OneCards.stream(all), all, names = { id -> look.owners[id]?.name })
        val bySeq = uniq.associateBy { it.seq }
        val out = ArrayList<ChatMsg>(rows.size + pending.size)
        val next = HashMap<String, ServerFrame.Msg>()
        val cards = HashMap<Long, OneCardGroup>()
        val tops = HashMap<Long, TopicDelta>()
        var prev: Long? = null
        rows.forEach { r ->
            val m = bySeq[r.seq] ?: return@forEach
            val id = roomId(m, alias)
            next[id] = m
            when (r) {
                is OneRow.Card -> cards[m.seq] = r.g
                is OneRow.TopicLine -> tops[m.seq] = r.d
                is OneRow.Plain -> Unit
            }
            out += toMsg(m, id, me, look, dividerOf(m.ts, prev, now))
            prev = m.ts
        }
        oneCards.keys.filter { it !in cards }.forEach { oneCards.remove(it) }
        cards.forEach { (k, v) -> if (oneCards[k] != v) oneCards[k] = v }
        oneTopics.keys.filter { it !in tops }.forEach { oneTopics.remove(it) }
        tops.forEach { (k, v) -> if (oneTopics[k] != v) oneTopics[k] = v }
        OneCards.latestCards(rows).let { if (it != oneLatest) oneLatest = it }
        // 逐条才有的: 框, 根下 "已回复 N 条", 议题卡下展开, 回合挪位提示, 收进卡顶的那条
        threadOf = emptyMap()
        asks = emptyMap()
        threadRows.clear(); threadMsgs.clear(); rootRows.clear(); topicSlots.clear()
        turnMoved.clear(); turnLocate.clear(); turnLink.clear()
        val lives = HashMap<String, ServerFrame.Msg>()
        tail.forEach { t ->
            val id = liveId(t)
            if (id in lives) return@forEach
            lives[id] = t
            out += toMsg(t, id, me, look, dividerOf(t.ts, prev, now))
            prev = t.ts
        }
        live.keys.filter { it !in lives }.forEach { live.remove(it) }
        lives.forEach { (k, v) -> if (live[k] != v) live[k] = v }
        val sent = uniq.mapNotNullTo(HashSet()) { it.cid }
        val waiting = HashMap<String, Pending>()
        pending.filter { it.cid !in sent }.forEach { p ->
            val id = pendingId(p, alias)
            waiting[id] = p
            out += ChatMsg(
                id, me, p.text, hhmm(p.ts),
                replyTo = p.reply?.let { MSG_PREFIX + it.seq }, quote = p.reply?.let { ChatQuote(it.src, plainPreview(it.text)) },
                state = if (p.failed) SendState.Failed else SendState.Sending, divider = dividerOf(p.ts, prev, now),
            )
            prev = p.ts
        }
        val ids = out.mapTo(HashSet()) { it.id }
        room.messages.filter { it.id.startsWith(LOCAL_PREFIX) && it.id !in ids && it.id !in claimed }.forEach { out += it }
        source.keys.filter { it !in next }.forEach { source.remove(it) }
        next.forEach { (k, v) -> if (source[k] != v) source[k] = v }
        pendingOf.keys.filter { it !in waiting }.forEach { pendingOf.remove(it) }
        waiting.forEach { (k, v) -> if (pendingOf[k] != v) pendingOf[k] = v }
        apply(out)
    }

    /**
     * 群流按版式排 (#1835, 同 Web useTurnRows): 回合卡带 face 的按 (开始, 最近一次变, 起它的 @) 进 turnLayout; 收在议题卡下的 (under) 跟着它的议题卡不动。
     * 返回排好的格, A 版式淡提示 (它后面那条的 seq -> 提示; 后面没有消息时挂在卡上), 与 turnLayout 的结果。没有回合卡时原样。
     */
    private fun layTurns(slots: List<TopicSlot<ServerFrame.Msg>>, layout: com.hengxin.aioa.kit.TurnLayout): Triple<List<TopicSlot<ServerFrame.Msg>>, Map<Long, com.hengxin.aioa.kit.TurnSlot.Moved>, com.hengxin.aioa.kit.TurnLayoutOut>? {
        val faces = slots.associate { it.item.seq to (if (it.under == null) cardOf(it.item)?.face else null) }
        if (faces.values.none { it != null }) return null
        val rows = slots.filter { it.under == null }.map { s ->
            val m = s.item
            val f = faces[m.seq]
            com.hengxin.aioa.kit.TurnRowIn(m.seq, m.ts, m.sid ?: m.src, f?.let { com.hengxin.aioa.kit.TurnSpan(it.at, it.upd ?: m.ts, it.src) })
        }
        val out = com.hengxin.aioa.kit.turnLayout(rows, layout)
        // 收在议题卡下的那几格紧跟它的议题卡
        val under = slots.filter { it.under != null }.groupBy { it.under }
        val bySeq = slots.filter { it.under == null }.associateBy { it.item.seq }
        val ordered = ArrayList<TopicSlot<ServerFrame.Msg>>(slots.size)
        val moved = HashMap<Long, com.hengxin.aioa.kit.TurnSlot.Moved>()
        var hint: com.hengxin.aioa.kit.TurnSlot.Moved? = null
        for (x in out.slots) when (x) {
            is com.hengxin.aioa.kit.TurnSlot.Moved -> hint = x
            is com.hengxin.aioa.kit.TurnSlot.Msg -> bySeq[x.seq]?.let { s ->
                hint?.let { moved[s.item.seq] = it; hint = null }
                ordered += s
                s.topic?.takeIf { !s.end }?.let { t -> under[t.id]?.let { ordered.addAll(it) } }
            }
        }
        // 没排进去的 (认不出的) 照原样接在后面, 一条不丢
        val seen = ordered.mapTo(HashSet()) { it.item.seq }
        slots.filter { it.item.seq !in seen }.forEach { ordered += it }
        return Triple(ordered, moved, out)
    }

    private fun toMsg(m: ServerFrame.Msg, id: String, me: Who, look: GroupLook, divider: String, ask: ServerFrame.Msg? = null): ChatMsg {
        // 外接令牌的 Agent 改名后旧消息也按在读名单的名字 (#757, 同 Web Conversation)
        val name = look.owners[m.sid]?.name?.takeIf { com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid) } ?: Names.of(m)
        if (m.deleted != null) return ChatMsg(id, SYSTEM, "${if (m.mine) "你" else name} 撤回了一条消息", hhmm(m.ts), divider = divider, notice = true)
        // 系统提示行 (#894 额度预警与同组切换): 同撤回那行
        if (m.systemLine) return ChatMsg(id, SYSTEM, m.text, hhmm(m.ts), divider = divider, notice = true)
        val sid = m.sid ?: m.src
        // 外接令牌的 Agent (#266 #399 #534): 来源 ctx:<id>, 名字用服务端给的 (带颁发者), 身份标按种类 "本地 Agent · 谁 接入" / "云 Agent · 谁 接入"; 种类先看消息上盖的 (#586), 再查在读列表, 认不出写 Agent
        val ext = com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid)
        val agent = look.isAgent(sid)
        val who = if (m.mine) me else Who(
            sid, name, if (agent) WhoKind.Agent else WhoKind.Person, look.tint(sid),
            role = when {
                ext -> look.owners[m.sid].let { com.hengxin.aioa.proto.AgentKinds.botTag(com.hengxin.aioa.proto.AgentKinds.sourceKind(com.hengxin.aioa.proto.AgentKinds.SOURCE_CTX, m.agentKind) ?: it?.kind, it?.issuer?.name) }
                agent -> Constants.CLOUD_AGENT
                else -> look.roles[m.sid]?.takeIf { it != ROLE_MEMBER_LABEL }
            },
        )
        return ChatMsg(
            id, who, copyText(m), hhmm(m.ts),
            replyTo = m.reply?.let { MSG_PREFIX + it.seq }, quote = ask?.let { askQuote(it) } ?: m.reply?.let { ChatQuote(it.src, plainPreview(it.text)) }, divider = divider,
            // 派活进度卡自带外框, 不再套气泡 (#636); 桥接回合 (#687) 自 #15364 起照普通发言套气泡, 引用照普通回复画在气泡里
            bare = m.progress != null || m.topicCard != null,
        )
    }

    // 只改有变化的: 前后一致原地更新; 前面多了一截 (翻到的历史) 不播入场; 后面多出来的 (新消息) 播入场; 对不上才整表换
    private fun apply(next: List<ChatMsg>) {
        val list = room.messages
        if (list.isEmpty()) { list.addAll(next); return }
        val keep = next.mapTo(HashSet()) { it.id }
        list.filter { it.id !in keep }.forEach { room.remove(it.id) }
        val ids = list.map { it.id }
        val nids = next.map { it.id }
        val at = if (ids.isEmpty()) -1 else nids.indexOf(ids.first())
        if (at < 0 || nids.size < at + ids.size || nids.subList(at, at + ids.size) != ids) {
            list.clear(); list.addAll(next); return
        }
        for (i in ids.indices) if (list[i] != next[at + i]) list[i] = next[at + i]
        if (at > 0) room.prepend(next.take(at))
        next.drop(at + ids.size).forEach { room.append(it) }
    }
}

internal const val ASK_FOLDED = "收进回合卡"

/** 卡顶的那句 (#28146): 发言人 时间 · 收进回合卡, 下面是整句不省略 (引用兜底按它画, 那条不在列表里)。 */
internal fun askQuote(m: ServerFrame.Msg): ChatQuote = ChatQuote("${Names.of(m)} ${hhmm(m.ts)} · $ASK_FOLDED", m.text, whole = true)

/** 一件事一张卡要的那几项 (#2340): 来源类型照服务端 (人那条 srcType 不存, 按 user: 前缀认), 回合卡的状态, 来源与插过的补充。 */
internal fun oneOf(m: ServerFrame.Msg, look: GroupLook): OneMsg {
    val sid = m.sid ?: m.src
    val card = cardOf(m)
    return OneMsg(
        seq = m.seq, ts = m.ts, srcId = sid,
        srcName = look.owners[m.sid]?.name?.takeIf { com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid) } ?: Names.of(m),
        srcType = when {
            com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid) -> "ctx"
            sid.startsWith(MentionOps.USER_PREFIX) -> "user"
            else -> m.srcType
        },
        text = m.text.trim(), mentions = m.mentions, replySeq = m.reply?.seq,
        cardState = card?.state?.ifEmpty { null }, cardSrc = card?.face?.src, cardIns = insOf(card),
        topic = topicOf(m)?.first, topicEnd = m.topicEnd, inTopic = m.topic, deleted = m.deleted != null,
        // 卡里对话气泡的整段正文 (#2340 二版, 同 OneCards.parse): 回合卡按 markdown 段, 否则正文去掉尾巴上的回执段
        body = OneCards.bodyOf(card?.parts?.filterIsInstance<com.hengxin.aioa.proto.MsgCardPart.Md>()?.joinToString("\n\n") { it.text.trim() }?.ifEmpty { null } ?: m.text),
    )
}

/** 群流里一条消息是不是议题卡 / 结论卡: (议题, 是不是结论卡)。 */
internal fun topicOf(m: ServerFrame.Msg): Pair<Topic, Boolean>? =
    m.topicCard?.let { runCatching { Topics.parse(org.json.JSONObject(it)) }.getOrNull() }?.let { it to m.topicEnd }

/** 待发那条的进度说明: 上传中 n% / 失败原因; 都没有给 null。 */
internal fun pendingNote(p: Pending): String? = when {
    p.progress != null -> "上传中 ${(p.progress * PCT).toInt()}%"
    p.failed -> (p.error?.let { "$it, " } ?: "发送失败, ") + "点 ! 重发"
    else -> null
}

internal fun hhmm(ts: Long): String = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(ts))
