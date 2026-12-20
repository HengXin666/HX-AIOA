package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.Constants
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

/**
 * 一个群的 ChatRoomState 与 ChatGroups 的消息 / 待发对齐。
 * source: 显示 id -> 服务端消息 (菜单, 资料卡, 自定义正文都按它); pendingOf: 显示 id -> 待发 (上传进度, 失败原因)。
 */
internal class GroupRoom(val room: ChatRoomState) {
    val source = mutableStateMapOf<String, ServerFrame.Msg>()
    val pendingOf = mutableStateMapOf<String, Pending>()
    // 桥接对话 (#861, 切点 ui.chat.message.fold-into-card): 锚点那条的显示 id -> 整段 (气泡与原消息), 其余几条不单独显示
    val convOf = mutableStateMapOf<String, List<Pair<ChatMsg, ServerFrame.Msg>>>()
    // cid -> 本地气泡 id, 与反查
    private val alias = mutableMapOf<String, String>()
    private val claimed = mutableMapOf<String, String>()

    fun claim(localId: String, cid: String) { alias[cid] = localId; claimed[localId] = cid }

    /** 本地气泡认领过的待发 (重发用)。 */
    fun cidOf(id: String): String? = claimed[id] ?: id.takeIf { it.startsWith(CID_PREFIX) }?.drop(CID_PREFIX.length)

    fun idOfSeq(seq: Long): String? = source.entries.firstOrNull { it.value.seq == seq }?.key

    fun sync(messages: List<ServerFrame.Msg>, pending: List<Pending>, me: Who, look: GroupLook, now: Long) {
        val list = messages.distinctBy { it.seq }
        val out = ArrayList<ChatMsg>(list.size + pending.size)
        var prev: Long? = null
        val next = HashMap<String, ServerFrame.Msg>()
        val folded = com.hengxin.aioa.proto.MsgConv.bridgeConvs(list.map { com.hengxin.aioa.proto.ConvMsg(it.seq, it.ts, it.mine, it.sid ?: it.src, it.mentions, it.reply?.seq, it.deleted != null) })
        val bySeq = list.associateBy { it.seq }
        val convs = HashMap<String, List<Pair<ChatMsg, ServerFrame.Msg>>>()
        list.forEach { m ->
            if (m.seq in folded.hidden) return@forEach
            val id = roomId(m, alias)
            next[id] = m
            val conv = folded.convs[m.seq]?.mapNotNull { s -> bySeq[s]?.let { x -> toMsg(x, roomId(x, alias), me, look, "") to x } }
            if (conv != null) convs[id] = conv
            // 锚点的气泡里画整段对话, 不再画引用
            out += toMsg(m, id, me, look, dividerOf(m.ts, prev, now)).let { if (conv != null) it.copy(replyTo = null, quote = null) else it }
            prev = m.ts
        }
        convOf.keys.filter { it !in convs }.forEach { convOf.remove(it) }
        convs.forEach { (k, v) -> if (convOf[k] != v) convOf[k] = v }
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

    private fun toMsg(m: ServerFrame.Msg, id: String, me: Who, look: GroupLook, divider: String): ChatMsg {
        val name = Names.of(m)
        if (m.deleted != null) return ChatMsg(id, SYSTEM, "${if (m.mine) "你" else name} 撤回了一条消息", hhmm(m.ts), divider = divider, notice = true)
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
            // 派活进度卡自带外框, 不再套气泡 (#636)
            bare = m.progress != null,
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

/** 待发那条的进度说明: 上传中 n% / 失败原因; 都没有给 null。 */
internal fun pendingNote(p: Pending): String? = when {
    p.progress != null -> "上传中 ${(p.progress * PCT).toInt()}%"
    p.failed -> (p.error?.let { "$it, " } ?: "发送失败, ") + "点 ! 重发"
    else -> null
}

internal fun hhmm(ts: Long): String = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(ts))
