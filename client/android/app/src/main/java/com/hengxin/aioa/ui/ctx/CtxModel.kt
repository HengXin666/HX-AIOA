package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxMention
import com.hengxin.aioa.proto.CtxMentionMode
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.proto.CtxScopeKind
import com.hengxin.aioa.ui.chat.MentionTarget
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.proto.ProgressCard
import com.hengxin.aioa.proto.ProgressCards
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.WorkRailItem
import com.hengxin.aioa.ui.chat.WorkPillRow
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

const val CTX_TITLE = "外接令牌"
const val CTX_ICON = "key-round"
const val CTX_TAG = com.hengxin.aioa.proto.AgentKinds.LOCAL
const val FILTER_ICON = "sliders-horizontal"
const val TEXT_ISSUE = "颁发"
const val TEXT_FILTER = "过滤器"
const val TEXT_TOKEN = "令牌"
const val TEXT_NO_FILTER = "不过滤"
private const val DAY_MS = 86_400_000L
private const val WORKING = "working"

/** 外接令牌页里的一层: 根是两个页签, 上面叠过滤器编辑; 颁发在会话输入卡 + 与群成员的 + (#534 #565)。 */
sealed interface CtxView {
    /** id 为空是新建。 */
    data class Filter(val id: String?) : CtxView
}

enum class CtxTab(val id: String, val title: String) { TOKENS("tokens", TEXT_TOKEN), FILTERS("filters", TEXT_FILTER) }

/** 页内导航: 状态切换整页, 返回只退一级。 */
data class CtxNav(val tab: CtxTab = CtxTab.TOKENS, val stack: List<CtxView> = emptyList()) {
    val top: CtxView? get() = stack.lastOrNull()
    val canBack: Boolean get() = stack.isNotEmpty()

    fun push(v: CtxView): CtxNav = if (top == v) this else copy(stack = stack + v)

    fun pop(): CtxNav = if (top == null) this else copy(stack = stack.dropLast(1))

    fun select(t: CtxTab): CtxNav = copy(tab = t, stack = emptyList())
}

fun scopeKindLabel(k: CtxScopeKind): String = when (k) {
    CtxScopeKind.WORKSPACE -> "工作区"
    CtxScopeKind.PROJECT -> "项目"
    CtxScopeKind.DOMAIN -> "域"
    CtxScopeKind.ROOM -> "单群"
}

// 切点 ui.ctx.grant.perms (同 Web, 协议 POINT_CTX_GRANT_PERMS): 令牌卡权限行与接入窗口权限勾选项的说法, register 用户语言 (#892 盲审)
const val POINT_CTX_GRANT_PERMS = "ui.ctx.grant.perms"
const val REGISTER_PERM_LABEL = "可自助接入群"

fun permLabel(p: CtxPerm): String = when (p) {
    CtxPerm.READ -> "读取"
    CtxPerm.LISTEN -> "监听 @"
    CtxPerm.SEND -> "回帖"
    CtxPerm.DISPATCH -> "调度网关 Agent"
    CtxPerm.REGISTER -> REGISTER_PERM_LABEL
    CtxPerm.PROVISION -> "开通工作区"
    CtxPerm.SKILLS -> "写共享 skill"
}

/** 范围的可选项: 工作区 / 项目 / 域来自项目视图, 单群来自会话列表。 */
data class CtxScopeOption(val scope: CtxScope, val title: String, val sub: String = "")

// 议题范围 (#844, 同 Web): "群 开发组 · 议题 #123", 令牌页拿不到议题标题
fun scopeLabel(s: CtxScope, options: List<CtxScopeOption>): String {
    val room = (s as? CtxScope.Room)?.copy(topic = null) ?: s
    val text = "${scopeKindLabel(s.kind)} ${options.firstOrNull { it.scope == room }?.title ?: s.target}"
    return (s as? CtxScope.Room)?.topic?.let { "$text · 议题 #$it" } ?: text
}

fun ctxDay(ms: Long) = SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(Date(ms))

fun ctxWhen(ms: Long?, now: Long): String = when {
    ms == null || ms <= 0 -> "没用过"
    now - ms < DAY_MS -> SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ms))
    else -> ctxDay(ms)
}

fun expiresLabel(g: CtxGrant, now: Long): String =
    if (g.expired(now)) "已过期 ${ctxDay(g.expires)}" else "${ctxDay(g.expires)} 到期"

fun mentionModeLabel(m: CtxMentionMode): String = when (m) {
    CtxMentionMode.SELF -> "仅自己"
    CtxMentionMode.ALL -> "所有人"
    CtxMentionMode.LIST -> "指定成员"
}

fun mentionLabel(m: CtxMention?): String {
    val v = m ?: CtxMention.DEFAULT
    return if (v.mode == CtxMentionMode.LIST) "${mentionModeLabel(v.mode)} ${v.users.orEmpty().size} 人" else mentionModeLabel(v.mode)
}

/**
 * @ 候选: 只取收 @ 的 (#661, AgentKinds.mentionable, 同 Web), 只读的在成员栏标只读, 不进候选; 记号就是 bot.id (ctx:<id>), 名字是服务端给的显示名;
 * 都在 Agent 一段, 备注写种类与谁接入。
 */
// topic: 输入框所在的议题 (#844), 议题范围的 Agent 只进它那个议题的候选
fun botTargets(bots: List<CtxChatBot>, topic: Long? = null): List<MentionTarget> =
    bots.filter { com.hengxin.aioa.proto.AgentKinds.mentionable(it.joined, it.canMention, it.topic, topic) }.map {
        MentionTarget(it.id, it.name, "${com.hengxin.aioa.proto.AgentKinds.familyLabel(it.kind)} · ${com.hengxin.aioa.proto.AgentKinds.railTag(it.joined, it.canMention, it.mode)} · ${it.issuer.name} 接入", com.hengxin.aioa.proto.AgentKinds.mentionKind(it.kind), sid = it.id, face = it.face)
    }

/** 群顶的一行, 列全部, 不只我能 @ 的 (同 Web bot-presence.ts)。 */
fun readersLine(bots: List<CtxChatBot>): String? = bots.filter { it.joined }.let { on -> com.hengxin.aioa.proto.AgentKinds.readersLine(on.map { Triple(it.name, it.kind, it.issuer.name) }, on.map { it.topic }) }

/**
 * 成员栏里的 Agent (#661, 同 Web RailAgents): 群里全部, 与 @ 候选同一批: 定时巡群在前 (按名字认在听), 再是外接令牌 (没接入的只给接入人);
 * 状态按在听 / 处理中 / 网关连通 (#861, GatewayOnline), 只在行尾一个胶囊; 次行 "接入人 · 类型 · 触发方式" (切点 ui.chat.agents.line, #877 盲审, 同 Web AgentList), 带分组 (ui.chat.agents.group)。
 * listening 是在听的 id 与名字; cards 是已加载消息里的进度卡, 已接入的带它在做的活 (#789); me 是我的 uid (我接入的写 "我")。
 */
fun railAgents(room: com.hengxin.aioa.proto.CtxRoomBots, listening: Set<String>, busy: Set<String>, cards: List<Pair<String, ProgressCard>> = emptyList(), now: Long = System.currentTimeMillis(), me: String? = null): List<com.hengxin.aioa.ui.chat.RailAgent> {
    val k = com.hengxin.aioa.proto.AgentKinds
    val line = com.hengxin.aioa.proto.AgentLine
    val polls = room.polls.map { p ->
        com.hengxin.aioa.ui.chat.RailAgent(
            p.sourceId, p.name, line.of(line.OWNER, com.hengxin.aioa.proto.AgentKind.CLOUD_POLL, line.pollTrigger(p.taskTitle != null)), com.hengxin.aioa.proto.MentionDeliveries.rail(true, false, k.pollListening(p.name, listening)),
            p.face, poll = true,
        )
    }
    return polls + room.bots.map { b ->
        // 桥接 Agent 按网关连通判在线 · 待命, 不通的次行带原因 (#861); 工作区不通的也离线带原因 (#2024)
        val o = com.hengxin.aioa.proto.GatewayOnline.of(b.id in busy, b.id in listening, b.reach, now, b.ws, b.relink)
        val why = o.reason?.takeIf { b.joined && (o.state == com.hengxin.aioa.proto.GatewayOnline.OFFLINE || o.state == com.hengxin.aioa.proto.GatewayOnline.RELINK) }
        com.hengxin.aioa.ui.chat.RailAgent(
            b.id, b.name, line.of(if (me != null && b.issuer.id == me) line.ME else b.issuer.name, b.kind, if (b.joined) line.botTrigger(b.mode, b.canMention) else ""), com.hengxin.aioa.proto.MentionDeliveries.rail(b.joined, o),
            b.face, work = if (b.joined) AgentWorks.of(b.id, b.card, b.progress, cards) else null, group = b.group, why = why,
        )
    }
}

/** 已加载消息里的进度卡与发送者 (切点 ui.chat.agent.work 的入参之一, 同 Web useThreadCards); 卡换内容是同一条消息原地更新, 这里总是最新的。 */
fun threadCards(msgs: List<ServerFrame.Msg>): List<Pair<String, ProgressCard>> =
    msgs.mapNotNull { m -> m.sid?.takeIf { m.deleted == null && m.progress != null }?.let { sid -> runCatching { ProgressCards.parse(JSONObject(m.progress!!)) }.getOrNull()?.let { sid to it } } }

/**
 * 工作中胶囊的行 (#789, 同 Web Conversation agentRail): 在线状态里在干活的 Agent, 加上卡在做 / 需要你看的已接入 Agent (这会儿没在线动态也列);
 * 每行带它在本群做的活, live 动态去掉名字后交给 agentWorkOf。
 */
// faceOf: 不在在读名单的 (定时巡群) 头像另查, 与消息里同一份 (#1147)
fun workPill(working: List<WorkRailItem>, bots: List<CtxChatBot>, cards: List<Pair<String, ProgressCard>>, faceOf: (String) -> com.hengxin.aioa.proto.AgentFace? = { null }): List<WorkPillRow> {
    val idle = bots.filter { b -> b.joined && working.none { it.id == b.id } }.map { WorkRailItem(it.id, it.name, "", false) }
    return (working.map { it to true } + idle.map { it to false }).mapNotNull { (r, running) ->
        val bot = bots.firstOrNull { it.id == r.id }
        val live = if (r.live) r.text.removePrefix(r.name).trimStart(':', '：', ' ') else null
        val work = AgentWorks.of(r.id, bot?.card, bot?.progress, cards, live)
        if (!running && (work == null || !AgentWorks.busy(work))) null
        else WorkPillRow(r.id, r.name, r.text, work, running || work?.key == WORKING, bot?.face ?: faceOf(r.id) ?: com.hengxin.aioa.proto.AgentFace())
    }
}
