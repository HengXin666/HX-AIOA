package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.proto.AgentAdapters
import java.util.Calendar
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// 按账号组织的纯逻辑 (#187), 与 Web ui/cloudagent 的 AccountList.tsx, Quota.tsx, Avatar.tsx, Conversation.tsx 同一套规则, 单测覆盖

// 账号头像张数: 组件库的吉祥物 (kit composeResources ca_avatar_01..12), 与 Web ui/kit/mascot 一一对应
internal val AVATAR_COUNT = com.hengxin.aioa.kit.MASCOT_COUNT

/** 账号默认头像序号: FNV-1a (按 UTF-16 码元) 取模, 与 Web hash(accountId) % 12 一致, 两端同一个账号同一张。 */
internal fun avatarIndex(accountId: String): Int = com.hengxin.aioa.kit.mascotIndex(accountId)

/** 置顶在前, 再按最近活动倒序。 */
internal val byPin: Comparator<CaAccount> = compareByDescending<CaAccount> { it.pinned }.thenByDescending { it.lastActivityAt }

internal fun rowsOf(list: CaAccountList, groupId: String) = list.accounts.filter { it.groupId == groupId }.sortedWith(byPin)

/** 列表从上到下的账号顺序 (额度按这个顺序逐个取): 树的先序, 子分组在前, 再直属账号, 与画出来的一致。 */
internal fun sidebarOrder(list: CaAccountList, pid: String? = null): List<String> =
    groupKids(list.groups, pid).flatMap { g -> sidebarOrder(list, g.id) + rowsOf(list, g.id).map { it.id } }

// 分组树 (#906), 与 Web core/cloud-agent.ts 和 CLI ctx agents 同口径: 一级是三类使用归属 (id 固定, 来源 protocol CLOUD_AGENT_ROOT_GROUPS), Agent 只挂叶子
internal val ROOT_GROUP_IDS = setOf("g_root_aioa", "g_root_local", "g_root_idle")
internal const val UNUSED_ROOT = "g_root_idle"
internal const val GROUP_DEPTH_MAX = 3

internal fun isTree(groups: List<CaGroup>) = groups.any { it.parentId != null }
internal fun isRoot(groups: List<CaGroup>, g: CaGroup) = isTree(groups) && g.id in ROOT_GROUP_IDS

/** 这个上级下面的分组 (pid 空是一级, 上级不存在的也当一级), 同级按 order 再按原顺序。 */
internal fun groupKids(groups: List<CaGroup>, pid: String?): List<CaGroup> {
    val ids = groups.map { it.id }.toSet()
    return groups.withIndex().filter { (_, g) -> g.parentId?.takeIf { it in ids } == pid }
        .sortedWith(compareBy({ it.value.order }, { it.index })).map { it.value }
}

/** 从一级到它的分组链 (断链或成环时停住)。 */
internal fun groupChain(groups: List<CaGroup>, id: String): List<CaGroup> {
    val by = groups.associateBy { it.id }
    val out = ArrayDeque<CaGroup>()
    var g = by[id]
    while (g != null && g !in out) {
        out.addFirst(g)
        g = g.parentId?.let { by[it] }
    }
    return out.toList()
}

internal fun groupPath(groups: List<CaGroup>, id: String) = groupChain(groups, id).joinToString("/") { it.name }

internal fun groupSubtree(groups: List<CaGroup>, id: String): Set<String> = setOf(id) + groupKids(groups, id).flatMap { groupSubtree(groups, it.id) }

/** 能直接放账号的分组: 不是一级根 (树形时), 也没有子分组。 */
internal fun leafGroups(groups: List<CaGroup>) = groups.filter { !isRoot(groups, it) && groups.none { c -> c.parentId == it.id } }

/** 分组 g 能移到哪些上级下: 不成环, 上级没有直属账号, 移过去不超过三级。 */
internal fun moveTargets(groups: List<CaGroup>, accounts: List<CaAccount>, g: CaGroup): List<CaGroup> {
    val own = groupSubtree(groups, g.id)
    fun height(id: String): Int = 1 + (groupKids(groups, id).maxOfOrNull { height(it.id) } ?: 0)
    val h = height(g.id)
    return groups.filter { t -> t.id !in own && t.id != UNGROUPED && accounts.none { it.groupId == t.id } && groupChain(groups, t.id).size + h <= GROUP_DEPTH_MAX }
}

/** 顶部 "新建分组" 建在哪: 树形时放 未使用 下 (一级只有三类), 扁平时照旧。 */
internal fun newGroupParent(groups: List<CaGroup>) = if (isTree(groups)) groups.firstOrNull { it.id == UNUSED_ROOT } else null

internal fun matches(a: CaAccount, q: String): Boolean {
    val k = q.trim().lowercase()
    return k.isEmpty() || listOfNotNull(a.email, a.name, a.id, a.sessionTitle).any { it.lowercase().contains(k) }
}

internal fun runningOf(runs: List<CaRun>, accountId: String) = runs.count { it.accountId == accountId && it.status == RUN_RUNNING }

internal fun isWorking(a: CaAccount, live: CaLive?, runs: List<CaRun>) = live?.busy == true || a.busy || runningOf(runs, a.id) > 0

/** 快照里的实时动态按账号归位: 有 accountId 用它, 否则按 botId 找回账号, 都找不到就用 agentId。 */
internal fun liveMap(items: List<CaActivity>, accounts: List<CaAccount>): Map<String, CaLive> {
    val byBot = accounts.filter { !it.botId.isNullOrEmpty() }.associate { it.botId!! to it.id }
    return items.associate { (it.accountId ?: byBot[it.agentId] ?: it.agentId) to CaLive(it.busy, it.text, it.sessionTitle, it.sessionId) }
}

enum class QuotaBand { Healthy, Watch, Low, Critical, Unavailable }
data class QuotaState(val remaining: Int, val used: Int, val band: QuotaBand, val hint: String)

// 与云端侧栏同一套分档: 剩余 80 / 60 / 20 / 5
private val BANDS = listOf(80 to QuotaBand.Healthy, 60 to QuotaBand.Watch, 20 to QuotaBand.Low, 5 to QuotaBand.Critical)
private const val HOUR_MS = 3_600_000.0
private const val LONG_PERIOD_H = 48
private const val MINUTES = 60
private const val TENTHS = 10.0

internal fun usedOf(m: CaMeter): Double = m.percent.coerceIn(0.0, PERCENT)

/** 一个账号最紧的那项还剩多少 (%); 没有额度数据时 null。 */
internal fun remainingOf(q: CaQuotaAccount?): Int? {
    if (q == null || q.error != null || q.meters.isEmpty()) return null
    return q.meters.minOf { PERCENT - usedOf(it) }.roundToInt()
}

/** 列表要的: 最紧那项的剩余与分档, 多久后刷新 (短写); 已过重置时间的当作满额。 */
internal fun quotaState(q: CaQuotaAccount?, now: Long = System.currentTimeMillis()): QuotaState? {
    if (q == null || q.error != null || q.meters.isEmpty()) return null
    fun left(m: CaMeter) = if (m.resetAt in 1..now) PERCENT else PERCENT - usedOf(m)
    val binding = q.meters.reduce { a, b -> if (left(b) < left(a)) b else a }
    val remaining = left(binding).roundToInt()
    val band = BANDS.firstOrNull { remaining >= it.first }?.second ?: QuotaBand.Unavailable
    var hint = ""
    if (binding.resetAt > 0) {
        val h = (binding.resetAt - now) / HOUR_MS
        hint = when {
            h <= 0 -> "即将刷新"
            h < 1 -> "${max(1, (h * MINUTES).roundToInt())}m"
            h < LONG_PERIOD_H -> "${fmtTenth((h * TENTHS).roundToInt() / TENTHS)}h"
            else -> Calendar.getInstance().apply { timeInMillis = binding.resetAt }.let { "${it.get(Calendar.MONTH) + 1}-${it.get(Calendar.DAY_OF_MONTH)}" }
        }
    }
    return QuotaState(remaining, PERCENT.toInt() - remaining, band, hint)
}

private fun fmtTenth(v: Double) = if (v == v.toLong().toDouble()) v.toLong().toString() else v.toString()

/** 最近的重置时间, 0 为没有。 */
internal fun resetOf(q: CaQuotaAccount?): Long = q?.meters?.map { it.resetAt }?.filter { it > 0 }?.minOrNull() ?: 0

/** 过期 (或从没取过) 的账号, 保持列表顺序。 */
internal fun staleIds(order: List<String>, fetchedAt: Map<String, Long>, now: Long, ttl: Long): List<String> =
    order.filter { now - (fetchedAt[it] ?: 0L) > ttl }

internal fun CaProject.working() = status == "working"
internal fun CaProject.titleText() = title.ifEmpty { if (kind == MAIN_KIND) "聊天对话" else "未命名项目" }

/** 会话列表顺序: 聊天对话 (kind main) 在最上, 其余按最近更新倒序。 */
internal fun sortProjects(l: List<CaProject>): List<CaProject> =
    l.sortedWith(compareByDescending<CaProject> { it.kind == MAIN_KIND }.thenByDescending { it.activityAt })

/** 最近更新的那个; 一样新 (或都不知道时间) 时聊天对话优先, 再按原顺序。 */
private fun newest(l: List<CaProject>): CaProject? =
    l.withIndex().sortedWith(compareByDescending<IndexedValue<CaProject>> { it.value.activityAt }.thenByDescending { it.value.kind == MAIN_KIND }.thenBy { it.index }).firstOrNull()?.value

/**
 * 打开账号时进哪个会话 (与 Web pickDefault 同一规则): 正在工作且最新的, 其次当前 (上次看的) 仍有效的, 再次最近更新的。
 * 换账号时旧账号的项目列表可能晚到 (会拿 A 的会话 id 去取 B 的消息, 上游回 403): 列表不是当前账号的返回 null; 与当前相同也返回 null (不动)。
 */
internal fun sessionFor(loadedFor: String, currentKey: String, projects: List<CaProject>, current: String?): String? {
    if (loadedFor != currentKey) return null
    val pick = newest(projects.filter { it.working() })?.id ?: current?.takeIf { c -> projects.any { it.id == c } } ?: newest(projects)?.id
    return pick?.takeIf { it != current }
}

/** 会话筛选: 关键字匹配标题, onlyWorking 只要工作中的。 */
internal fun filterProjects(l: List<CaProject>, q: String, onlyWorking: Boolean): List<CaProject> {
    val k = q.trim().lowercase()
    return sortProjects(l).filter { (!onlyWorking || it.working()) && (k.isEmpty() || it.titleText().lowercase().contains(k)) }
}

// 出口 IP 被拦: 各产品的说法在适配器 ipRefused 里 (#1167), 加上本页自己的提示原话 (同 Web errors.tsx)
private val ROTATE_SAID = Regex("出口 IP 被拦")
internal const val FORBIDDEN_TEXT = "Hark 拒绝了请求 (403), 多半是这个账号的出口 IP 被拦了"

/** Hark 上游的 403: 绝大多数是出口 IP 被拦, 换一个可用 IP 通常就好。 */
internal fun isForbidden(msg: String?) = msg != null && (ROTATE_SAID.containsMatchIn(msg) || AgentAdapters.ipRefusedText(msg))

/** 云端错误换成看得懂的一句。 */
internal fun friendly(msg: String?): String = if (isForbidden(msg)) "$FORBIDDEN_TEXT, 换一个可用 IP 再试" else msg ?: "请求失败"

/** 服务端列表 + 还没被服务端确认的本地消息 (自己刚发的), 按时间排。 */
internal fun mergeLocal(server: List<CaMessage>, local: List<CaMessage>): List<CaMessage> {
    val texts = server.filter { it.mine }.map { it.text.trim() }.toSet()
    return (server + local.filter { it.text.trim() !in texts }).sortedBy { it.at }
}

private val RUNNING = Regex("^(running|pending|active|started|working|queued)$", RegexOption.IGNORE_CASE)

/** 发出的那条之后有没有已经落定的回复。 */
internal fun settled(list: List<CaMessage>, messageId: String): Boolean {
    val at = list.indexOfFirst { it.id == messageId }
    val next = if (at >= 0) list.getOrNull(at + 1) else null
    return next != null && !next.mine && next.blocks.none { (it is CaBlock.Tool && it.status == "running") || (it is CaBlock.Status && RUNNING.matches(it.state)) }
}

/** 逐字: 远端给的可能是全文也可能是增量。 */
internal fun appendDelta(prev: String, next: String) = if (next.startsWith(prev)) next else prev + next

/** 逐字收尾后重取的列表里有没有这条回复: 只看最后一条自己发的之后的回复, id 相同 (上游逐字 id 带 hark_ 前缀, 列表里可能不带) 或正文相同 (对照 Web convo.ts landed)。 */
internal fun landed(list: List<CaMessage>, messageId: String, text: String): Boolean {
    val bare = AgentAdapters.bareMessageId(messageId)
    val body = text.trim()
    return list.drop(list.indexOfLast { it.mine } + 1).any { !it.mine && (it.id == messageId || it.id == bare || (body.isNotEmpty() && it.text.trim() == body)) }
}

/** 最近的回复: 进行中的全列, 再补落定的到总共 [n] 条。 */
internal fun recentRuns(runs: List<CaRun>, n: Int): List<CaRun> {
    val live = runs.filter { it.status == RUN_RUNNING }
    return live + runs.filter { it.status != RUN_RUNNING }.take(max(0, n - live.size))
}

internal fun proxyText(p: CaProxy): String =
    if (p.mode == "direct") "直连 (没有绑定代理)" else "${p.mode} ${p.host.orEmpty()}${p.port?.let { ":$it" }.orEmpty()}".trim()

internal fun clampPct(v: Double) = min(PERCENT, max(0.0, v))

/** 有没有可画的东西: 正文, 附件, 或非空的块; 都没有就不画气泡 (只有空正文的回复)。 */
internal fun hasBody(m: CaMessage): Boolean =
    m.text.isNotBlank() || m.media.isNotEmpty() || m.blocks.any { it !is CaBlock.Md || it.text.isNotBlank() }

/** 分组折叠状态存本机 (SharedPreferences 里的一段 JSON, 键 ca.shut.<接入>)。 */
internal fun shutKey(gw: String) = "ca.shut.$gw"

internal fun shutToJson(m: Map<String, Boolean>): String = org.json.JSONObject(m).toString()

internal fun shutFromJson(s: String?): Map<String, Boolean> {
    val o = s?.let { runCatching { org.json.JSONObject(it) }.getOrNull() } ?: return emptyMap()
    return o.keys().asSequence().associateWith { o.optBoolean(it) }
}

/** 跳转目标里云 Agent 的 path: [接入, 账号?, 会话?] (段已解码)。 */
data class CaNav(val gateway: String, val accountId: String?, val projectId: String?)

internal fun caNavOf(path: List<String>): CaNav? =
    path.getOrNull(0)?.takeIf { it.isNotEmpty() }?.let { CaNav(it, path.getOrNull(1)?.ifEmpty { null }, path.getOrNull(2)?.ifEmpty { null }) }

/** 单条忙闲事件并进账号的实时动态: 空闲时清掉动态文字, 没给会话时沿用上一份的。 */
internal fun busyLive(prev: CaLive?, e: CaEvent.Busy): CaLive =
    CaLive(e.busy, e.text ?: if (e.busy) prev?.text else null, prev?.sessionTitle, e.projectId ?: prev?.sessionId)

/** 回复落定后的实时动态: 不忙, 去掉动态文字, 会话保留。 */
internal fun idleLive(prev: CaLive): CaLive = prev.copy(busy = false, text = null)

/** 这个事件是不是某账号一条回复落定 (Agent 的 message 事件, 或逐字的最后一帧); 是就给账号 id。用户自己那条落定不算。 */
internal fun settledAccount(e: CaEvent, accounts: List<CaAccount>): String? {
    val (accountId, agentId) = when (e) {
        is CaEvent.Done -> if (e.role == "user") return null else e.accountId to e.agentId
        is CaEvent.Delta -> if (!e.done) return null else e.accountId to e.agentId
        else -> return null
    }
    return accountId ?: accounts.firstOrNull { it.botId != null && it.botId == agentId }?.id
}

