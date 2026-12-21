package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.Constants
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.TurnFold
import com.hengxin.aioa.proto.TurnFoldBrief
import com.hengxin.aioa.proto.TurnFoldItem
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
 * 自己的群写精选, 免打扰, Agent 数。有人输入 / 监听时由调用方顶替。
 */
internal fun roomSub(meta: ChatMeta?, online: Boolean, peer: String? = null): String {
    if (!online) return "未连接"
    val agents = meta?.agents?.size ?: 0
    return when {
        meta?.isDm == true -> listOfNotNull("真人", peer).joinToString(" · ")
        meta?.shared == true -> "${meta.members} 人 · $agents 个${Constants.CLOUD_AGENT}"
        else -> listOfNotNull(
            digestLabel(meta?.digest),
            if (meta?.notify == NotifyMode.MUTE) "免打扰" else null,
            agents.takeIf { it > 0 }?.let { "$it 个${Constants.CLOUD_AGENT}" },
        ).joinToString(" · ")
    }
}

/** 发送者的样子: 群里的身份 (群主 / 管理员, 成员不标), 是不是 Agent, 本地 Agent 的颁发人 (ctx:<id> -> 名字), 头像底色。 */
internal class GroupLook(val roles: Map<String, String>, val agents: Set<String>, val owners: Map<String, com.hengxin.aioa.proto.CtxChatBot>, val tint: (String) -> Color)

/** 同一 Agent 更早的已结束回合收成的一行 (#827): 画在最新那张卡 (seq) 上方, briefs 旧到新。 */
internal data class TurnFoldRowData(val seq: Long, val briefs: List<TurnFoldBrief>, val who: String? = null)
// toggle: 块头能点开合 (只 @ 了几个且各一条时块头只写 "N 个 Agent 回复", 不能点)
internal data class ThreadRowData(val key: String, val label: String, val open: Boolean, val toggle: Boolean = true)

private fun cardOf(m: ServerFrame.Msg): MsgCard? =
    if (m.deleted != null) null else m.card?.let { runCatching { MsgCards.parse(org.json.JSONObject(it)) }.getOrNull() }

/**
 * 一个群的 ChatRoomState 与 ChatGroups 的消息 / 待发对齐。
 * source: 显示 id -> 服务端消息 (菜单, 资料卡, 自定义正文都按它); pendingOf: 显示 id -> 待发 (上传进度, 失败原因)。
 */
internal class GroupRoom(val room: ChatRoomState) {
    val source = mutableStateMapOf<String, ServerFrame.Msg>()
    val pendingOf = mutableStateMapOf<String, Pending>()
    // 桥接线程 (#861, 切点 ui.chat.message.fold-into-card): 根留原位, 补充与回复挂在根下; 串上方开合行画在它第一条露出的回复上 (显示 id -> 行), 展开的串记键
    val threadRows = mutableStateMapOf<String, ThreadRowData>()
    val threadOpen = mutableStateMapOf<String, Boolean>()
    // 露出来的块里各条的显示 id: 缩进并画线程竖线 (ChatRoomHandler.inThread); 值为真是块内第二个回复人起的第一条, 上方留空不断线 (threadGap)
    val threadMsgs = mutableStateMapOf<String, Boolean>()
    private var threadOf: Map<Long, String> = emptyMap()
    // 议题卡与展开在卡下的被收进消息 (#833): 显示 id -> 群流里那一格
    val topicSlots = mutableStateMapOf<String, TopicSlot<ServerFrame.Msg>>()
    // cid -> 本地气泡 id, 与反查
    private val alias = mutableMapOf<String, String>()
    private val claimed = mutableMapOf<String, String>()
    // 回合卡收起 (#827, 切点 ui.chat.turn.fold 的 core: 协议 turnFolds): 显示 id -> 上方那一行; 点开的那组记最新卡的 seq
    val folds = mutableStateMapOf<String, TurnFoldRowData>()
    val unfold = mutableStateMapOf<Long, Boolean>()
    private var foldOwner: Map<Long, Long> = emptyMap()

    fun toggleFold(seq: Long) { if (unfold.remove(seq) == null) unfold[seq] = true }
    fun toggleThread(key: String) { if (threadOpen.remove(key) == null) threadOpen[key] = true }

    /** 要跳到的那条收在别的卡上面, 或收在桥接线程里没露出来时先展开那组; 展开了返回 true (列表重排后再跳)。 */
    fun reveal(seq: Long): Boolean {
        threadOf[seq]?.takeIf { !threadOpen.containsKey(it) }?.let { threadOpen[it] = true; return true }
        val last = foldOwner[seq] ?: return false
        if (unfold.containsKey(last)) return false
        unfold[last] = true
        return true
    }

    fun claim(localId: String, cid: String) { alias[cid] = localId; claimed[localId] = cid }

    /** 本地气泡认领过的待发 (重发用)。 */
    fun cidOf(id: String): String? = claimed[id] ?: id.takeIf { it.startsWith(CID_PREFIX) }?.drop(CID_PREFIX.length)

    fun idOfSeq(seq: Long): String? = source.entries.firstOrNull { it.value.seq == seq }?.key

    /**
     * stream 为真是群流: 照切点 ui.chat.topic.stream 的 core 排 (发进议题的不出现, 议题卡放在根 seq, 收进的折在卡下);
     * 为假是议题内页, 消息已是这个议题的。anchor 是开成议题选择态的起点, 那条上方画 "从这里开始"。
     */
    fun sync(messages: List<ServerFrame.Msg>, pending: List<Pending>, me: Who, look: GroupLook, now: Long, unfolded: Set<Long> = emptySet(), stream: Boolean = true, anchor: Long? = null) {
        val uniq = messages.distinctBy { it.seq }
        val slots = if (stream) Topics.arrange(uniq, { it.seq }, { it.topic != null }, ::topicOf, unfolded) else uniq.map { TopicSlot(it) }
        val list = slots.map { it.item }
        val out = ArrayList<ChatMsg>(list.size + pending.size)
        var prev: Long? = null
        val next = HashMap<String, ServerFrame.Msg>()
        val folded = com.hengxin.aioa.proto.MsgConv.bridgeConvs(list.map { com.hengxin.aioa.proto.ConvMsg(it.seq, it.ts, it.mine, it.sid ?: it.src, it.mentions, it.reply?.seq, it.deleted != null) })
        val bySeq = list.associateBy { it.seq }
        val threads = HashMap<String, ThreadRowData>()
        val hiddenIn = HashMap<Long, String>()
        val inThreads = HashMap<String, Boolean>()
        val cards = list.associate { it.seq to cardOf(it) }
        // 挂在桥接线程里的回合卡不参与旧回合折叠 (同 Web)
        val f = TurnFold.of(list.filter { it.seq !in folded.hidden }.map { TurnFoldItem(it.seq, it.sid ?: it.src, cards[it.seq]) })
        foldOwner = f.owner
        val rows = HashMap<String, TurnFoldRowData>()
        val tops = HashMap<String, TopicSlot<ServerFrame.Msg>>()
        slots.forEach { s ->
            val m = s.item
            // 收起的旧回合卡不进列表, 那组点开了才画
            foldOwner[m.seq]?.let { last -> if (!unfold.containsKey(last)) return@forEach }
            if (m.seq in folded.hidden) return@forEach
            val id = roomId(m, alias)
            next[id] = m
            if (s.topic != null || s.under != null) tops[id] = s
            val chat = toMsg(m, id, me, look, if (m.seq == anchor) Topics.ANCHOR_LINE else dividerOf(m.ts, prev, now), cards[m.seq]?.face != null)
            f.under[m.seq]?.let { olds -> rows[id] = TurnFoldRowData(m.seq, olds.mapNotNull { q -> cards[q]?.let { TurnFold.brief(it) } }, chat.who.name) }
            out += chat
            prev = m.ts
            // 桥接线程 (#861): 一个根下的回复画成一块 (切点 ui.chat.thread.multi, core ThreadMulti.block, #877 盲审, 同 Web BridgeReplies), 块内按回复人分小段;
            // 每条照普通消息画 (附件, 长按菜单, 引用跳转); 收起时每个 Agent 只露最新一条, 块头画在块里第一条露出的回复上方
            val under = folded.threads[m.seq].orEmpty()
            if (under.isNotEmpty()) {
                val key = com.hengxin.aioa.proto.ThreadMulti.key(m.seq)
                val b = com.hengxin.aioa.proto.ThreadMulti.block(under, threadOpen.containsKey(key))
                val shown = b.segs.flatMap { it.seqs }.toSet()
                under.forEach { t -> t.replies.filter { it !in shown }.forEach { hiddenIn[it] = key } }
                b.segs.forEachIndexed { si, seg ->
                    seg.seqs.mapNotNull(bySeq::get).forEachIndexed { i, x ->
                        val xid = roomId(x, alias)
                        next[xid] = x
                        // 引用根的那条不再画引用块: 根就在这块正上方 (同 Web), 同一个根下各段样子一致
                        val row = toMsg(x, xid, me, look, "", cards[x.seq]?.face != null).let { if (x.reply?.seq == m.seq) it.copy(replyTo = null, quote = null) else it }
                        inThreads[xid] = si > 0 && i == 0
                        if (si == 0 && i == 0) b.line?.let { threads[xid] = ThreadRowData(key, it, threadOpen.containsKey(key), b.toggle) }
                        out += row
                    }
                }
            }
        }
        threadOf = hiddenIn
        threadMsgs.keys.filter { it !in inThreads }.forEach { threadMsgs.remove(it) }
        inThreads.forEach { (k, v) -> if (threadMsgs[k] != v) threadMsgs[k] = v }
        threadRows.keys.filter { it !in threads }.forEach { threadRows.remove(it) }
        threads.forEach { (k, v) -> if (threadRows[k] != v) threadRows[k] = v }
        folds.keys.filter { it !in rows }.forEach { folds.remove(it) }
        rows.forEach { (k, v) -> if (folds[k] != v) folds[k] = v }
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

    private fun toMsg(m: ServerFrame.Msg, id: String, me: Who, look: GroupLook, divider: String, turn: Boolean): ChatMsg {
        // 外接令牌的 Agent 改名后旧消息也按在读名单的名字 (#757, 同 Web Conversation)
        val name = look.owners[m.sid]?.name?.takeIf { com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid) } ?: Names.of(m)
        if (m.deleted != null) return ChatMsg(id, SYSTEM, "${if (m.mine) "你" else name} 撤回了一条消息", hhmm(m.ts), divider = divider, notice = true)
        // 系统提示行 (#894 额度预警与同组切换): 同撤回那行
        if (m.systemLine) return ChatMsg(id, SYSTEM, m.text, hhmm(m.ts), divider = divider, notice = true)
        val sid = m.sid ?: m.src
        // 外接令牌的 Agent (#266 #399 #534): 来源 ctx:<id>, 名字用服务端给的 (带颁发者), 身份标按种类 "本地 Agent · 谁 接入" / "云 Agent · 谁 接入"; 种类先看消息上盖的 (#586), 再查在读列表, 认不出写 Agent
        val ext = com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid)
        val agent = ext || sid in look.agents || Names.isAgent(m.sid)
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
            replyTo = m.reply?.let { MSG_PREFIX + it.seq }, quote = m.reply?.let { ChatQuote(it.src, plainPreview(it.text)) }, divider = divider,
            // 派活进度卡自带外框, 不再套气泡 (#636); 回合卡同样不套气泡, 且自成一张 (头像名字, 引用进卡顶, #687)
            bare = m.progress != null || m.topicCard != null,
            card = turn,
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
