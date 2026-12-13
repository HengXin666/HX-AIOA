package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxMention
import com.hengxin.aioa.proto.CtxMentionMode
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.proto.CtxScopeKind
import com.hengxin.aioa.ui.chat.MentionTarget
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

fun permLabel(p: CtxPerm): String = when (p) {
    CtxPerm.READ -> "读取"
    CtxPerm.LISTEN -> "监听 @"
    CtxPerm.SEND -> "回帖"
}

/** 范围的可选项: 工作区 / 项目 / 域来自项目视图, 单群来自会话列表。 */
data class CtxScopeOption(val scope: CtxScope, val title: String, val sub: String = "")

fun scopeLabel(s: CtxScope, options: List<CtxScopeOption>): String =
    "${scopeKindLabel(s.kind)} ${options.firstOrNull { it.scope == s }?.title ?: s.target}"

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
 * @ 候选: 已接入的 (#661), 记号就是 bot.id (ctx:<id>), 名字是服务端给的显示名; 按种类分组 (#534), 认不出的进 Agent 组 (#586), 备注只写谁颁发;
 * 只读的云 Agent 也列 (备注 "只读"), @ 了会如实显示没送达; 本地 Agent 只列我能触发的。
 */
fun botTargets(bots: List<CtxChatBot>): List<MentionTarget> =
    bots.filter { it.joined && (it.canMention || it.kind == com.hengxin.aioa.proto.AgentKind.CLOUD_USER) }.map {
        val kind = com.hengxin.aioa.proto.AgentKinds.mentionKind(it.kind)
        val by = (if (kind == com.hengxin.aioa.proto.MentionKind.Local) "${com.hengxin.aioa.proto.AgentKinds.LOCAL} · " else "") + "${it.issuer.name} 接入"
        MentionTarget(it.id, it.name, if (it.canMention) by else "${com.hengxin.aioa.proto.AgentKinds.READ_ONLY} · $by", com.hengxin.aioa.proto.AgentKinds.mentionKind(it.kind), sid = it.id)
    }

/** 群顶的一行, 列全部, 不只我能 @ 的 (同 Web bot-presence.ts)。 */
fun readersLine(bots: List<CtxChatBot>): String? = com.hengxin.aioa.proto.AgentKinds.readersLine(bots.filter { it.joined }.map { Triple(it.name, it.kind, it.issuer.name) })

/** 成员栏里的 Agent (#661, 同 Web RailAgents): 服务端给的在读列表 (没接入的只给接入人), 状态按在听 / 处理中。 */
fun railAgents(room: com.hengxin.aioa.proto.CtxRoomBots, listening: Set<String>, busy: Set<String>): List<com.hengxin.aioa.ui.chat.RailAgent> = room.bots.map { b ->
    com.hengxin.aioa.ui.chat.RailAgent(
        b.id, b.name, com.hengxin.aioa.ui.chat.botSub(b), com.hengxin.aioa.proto.MentionDeliveries.rail(b.joined, b.id in busy, b.id in listening),
        com.hengxin.aioa.ui.groupinfo.botBrand(b.product, b.kind, room.featured, b.name, b.id),
    )
}
