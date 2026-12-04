package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.CtxPlace
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.proto.CtxScopeKind
import com.hengxin.aioa.proto.covers
import com.hengxin.aioa.ui.chat.MentionTarget
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

const val CTX_TITLE = "外接令牌"
const val CTX_ICON = "key-round"
const val CTX_TAG = "外接"
const val FILTER_ICON = "sliders-horizontal"
const val TEXT_ISSUE = "颁发"
const val TEXT_FILTER = "过滤器"
const val TEXT_TOKEN = "令牌"
const val TEXT_NO_FILTER = "不过滤"
const val CTX_SEND_NOTE = "发到公开项目的群会让你自动加入该项目。"
private const val DAY_MS = 86_400_000L

/** 外接令牌页里的一层: 根是两个页签, 颁发, 颁发结果 (明文只此一次), 过滤器编辑。 */
sealed interface CtxView {
    data object Issue : CtxView
    class Issued(val issued: com.hengxin.aioa.proto.CtxGrantIssued) : CtxView
    /** id 为空是新建。 */
    data class Filter(val id: String?) : CtxView
}

enum class CtxTab(val id: String, val title: String) { TOKENS("tokens", TEXT_TOKEN), FILTERS("filters", TEXT_FILTER) }

/** 页内导航: 状态切换整页, 返回只退一级; 颁发结果关掉后直接回列表, 不回到填好的表单。 */
data class CtxNav(val tab: CtxTab = CtxTab.TOKENS, val stack: List<CtxView> = emptyList()) {
    val top: CtxView? get() = stack.lastOrNull()
    val canBack: Boolean get() = stack.isNotEmpty()

    fun push(v: CtxView): CtxNav = if (top == v) this else copy(stack = stack + v)

    fun pop(): CtxNav = when (top) {
        is CtxView.Issued -> copy(stack = emptyList())
        null -> this
        else -> copy(stack = stack.dropLast(1))
    }

    /** 颁发成功: 表单换成结果页。 */
    fun issued(v: CtxView.Issued): CtxNav = copy(stack = stack.filter { it != CtxView.Issue } + v)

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

/** 群里: 我颁发的, 范围盖住本群且没过期的令牌。 */
fun grantsHere(grants: List<CtxGrant>, place: CtxPlace, now: Long): List<CtxGrant> =
    grants.filter { !it.expired(now) && it.scope.covers(place) }

/** @ 候选: 能监听的才有意义, 记号 ctx:<id>, 显示名是令牌名。 */
fun ctxTargets(grants: List<CtxGrant>): List<MentionTarget> =
    grants.filter { CtxPerm.LISTEN in it.perms }.map { MentionTarget(Ctx.mention(it.id), it.name, "$CTX_TAG · 我颁发", agent = true, sid = Ctx.sourceId(it.id)) }

/** 群顶的一行: "X (外接, 我颁发) 在读"。 */
fun readersLine(grants: List<CtxGrant>): String? =
    grants.takeIf { it.isNotEmpty() }?.joinToString("、") { it.name }?.let { "$it ($CTX_TAG, 我颁发) 在读" }

/** 群里外接机器人的显示名。 */
fun ctxSenderName(name: String): String = if (name.endsWith("($CTX_TAG)")) name else "$name ($CTX_TAG)"
