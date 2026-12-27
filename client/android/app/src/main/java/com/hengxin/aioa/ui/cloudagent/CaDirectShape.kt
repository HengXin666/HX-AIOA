package com.hengxin.aioa.ui.cloudagent

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

// 直连网关 (#1737 v2 P2) 时把 BotArk 原始回包归一成与 CF 代理同样的模型; 逐条对照协议 cloud-agent-shape.ts (工作区, 额度),
// cloud-agent-meta.ts normalizeAccounts, cloud-agent-direct.ts normalizeProjects, cloud-agent-msg.ts normalizeMessage / replyTurn

private const val K_ID = "id"
private const val K_NAME = "name"
private const val K_STATUS = "status"
private const val K_TEXT = "text"
private const val K_HANDLE = "handle"
private const val ROLE_USER = "user"
private const val PCT = 100

private fun JSONObject.t(k: String) = optString(k).trim()
private fun JSONObject.tn(k: String) = t(k).ifEmpty { null }
private fun JSONObject.numOrNull(k: String): Double? = (opt(k) as? Number)?.toDouble()?.takeIf { it.isFinite() }
private fun JSONArray?.objs(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

internal data class WsAccount(val id: String, val name: String, val handle: String, val status: String, val platform: String?)
internal data class WsAgent(
    val id: String, val name: String, val groupId: String, val accountId: String, val sessionId: String?, val sessionTitle: String?,
    val busy: Boolean, val activity: String?, val pinned: Boolean?, val lastActivityAt: Long?,
)
internal data class CaWs(val groups: List<CaGroup>, val agents: List<WsAgent>, val accounts: List<WsAccount>)

private val ROOTS = listOf("g_root_aioa" to "AIOA使用中", "g_root_local" to "本地使用中", UNUSED_ROOT to "未使用")
private val FLAT_MOVES = mapOf(
    "[工作区]" to (UNUSED_ROOT to "满额度"), "满额度" to (UNUSED_ROOT to "满额度"),
    "AIOA" to ("g_root_aioa" to "待命"), "待命" to ("g_root_aioa" to "待命"), "额度0" to (UNUSED_ROOT to "额度0"),
)

private fun platformOf(o: JSONObject) = (o.tn("platform") ?: o.t("platformId")).lowercase().ifEmpty { null }

/** 扁平分组迁成树 (协议 migrateGroups): 补三个一级根, 其余一级分组按名挂到根下。 */
private fun migrate(groups: List<CaGroup>): List<CaGroup> {
    val flat = groups.filter { it.parentId == null && it.id !in ROOT_GROUP_IDS }
    val roots = ROOTS.filter { (id, _) -> groups.none { it.id == id } }
    if (flat.isEmpty() && roots.isEmpty()) return groups
    val moved = groups.map { g ->
        if (g.parentId != null || g.id in ROOT_GROUP_IDS) g
        else (FLAT_MOVES[g.name] ?: (UNUSED_ROOT to g.name)).let { (pid, name) -> g.copy(parentId = pid, name = name) }
    }
    return roots.mapIndexed { i, (id, name) -> CaGroup(id, name, false, null, i) } + moved
}

/** 网关工作区 -> 分组, Agent, 账号 (协议 normalizeWorkspace)。 */
internal fun wsOf(raw: JSONObject): CaWs {
    val root = raw.optJSONObject("workspace") ?: raw
    val groups = root.optJSONArray("groups").objs().map { CaGroup(it.t(K_ID), it.t(K_NAME), it.optBoolean("collapsed"), it.tn("parentId"), it.numOrNull("order")?.toInt() ?: 0) }
        .filter { it.id.isNotEmpty() && it.name.isNotEmpty() }
    val agents = root.optJSONArray("bots").objs().map {
        WsAgent(
            it.t(K_ID), it.tn(K_NAME) ?: it.t(K_ID), it.t("groupId"), it.t("activeAccountId"), it.tn("activeSessionId"), it.tn("activeSessionTitle"),
            it.optBoolean("activityBusy"), it.tn("activityText"), (it.opt("pinned") as? Boolean), it.numOrNull("lastActivityAt")?.toLong(),
        )
    }.filter { it.id.isNotEmpty() }
    val accObj = root.optJSONObject("accounts") ?: JSONObject()
    val accounts = accObj.keys().asSequence().mapNotNull { k ->
        val o = accObj.optJSONObject(k) ?: return@mapNotNull null
        val id = o.tn(K_ID) ?: k
        WsAccount(id, o.tn("displayName") ?: o.tn(K_HANDLE) ?: id, o.t(K_HANDLE), o.tn(K_STATUS) ?: "offline", platformOf(o))
    }.toList()
    return CaWs(migrate(groups), agents, accounts)
}

/** 接入窗口的候选 (#640): 工作区里的 Agent 带账号名与邮箱。 */
internal fun wsAgents(ws: CaWs): List<CaWorkspaceAgent> {
    val acc = ws.accounts.associateBy { it.id }
    return ws.agents.map { a ->
        val k = acc[a.accountId]
        CaWorkspaceAgent(a.id, a.name, a.accountId.ifEmpty { null }, if (a.busy) "busy" else null, k?.name?.ifEmpty { null }, k?.handle?.ifEmpty { null })
    }
}

/** 云端账号列表 + 工作区 -> 按账号的列表 (协议 normalizeAccounts): 名称与分组取绑着这个账号的 Agent, 对不上的归 "未分组"。 */
internal fun accountsOf(raw: JSONObject, ws: CaWs): CaAccountList {
    val groupIds = ws.groups.map { it.id }.toSet()
    val byAccount = ws.agents.filter { it.accountId.isNotEmpty() }.associateBy { it.accountId }
    val known = ws.accounts.associateBy { it.id }
    val seen = HashSet<String>()
    val out = ArrayList<CaAccount>()
    fun push(id: String, email: String, display: String, status: String, botId: String?, platform: String?) {
        if (id.isEmpty() || !seen.add(id)) return
        val a = byAccount[id]
        val st = if (a?.busy == true) "busy" else status.ifEmpty { "offline" }
        out += CaAccount(
            id, email, a?.name?.ifEmpty { null } ?: display.ifEmpty { null } ?: email.ifEmpty { id }, st,
            if (a != null && a.groupId in groupIds) a.groupId else UNGROUPED, a?.pinned ?: false, a?.lastActivityAt ?: 0L,
            a?.id?.ifEmpty { null } ?: botId, a?.sessionId, a?.sessionTitle, a?.busy == true, a?.activity, platform,
        )
    }
    for (r in raw.optJSONArray("accounts").objs()) {
        val id = r.t(K_ID)
        val k = known[id]
        push(id, r.tn(K_HANDLE) ?: k?.handle.orEmpty(), r.tn("displayName") ?: k?.name.orEmpty(), r.t(K_STATUS), r.tn("botId"), platformOf(r) ?: k?.platform)
    }
    for (k in ws.accounts) push(k.id, k.handle, k.name, k.status, null, k.platform)
    val groups = if (ws.groups.any { it.id == UNGROUPED }) ws.groups else ws.groups + CaGroup(UNGROUPED, "未分组", false, UNUSED_ROOT)
    return CaAccountList(groups, out)
}

private class Pair4(val used: String, val limit: String, val id: String, val label: String, val unit: String)
private val PAIRS = listOf(
    Pair4("dailyUsed", "dailyLimit", "daily", "今日额度", "token"), Pair4("poolUsed", "poolLimit", "pool", "周期额度", "token"),
    Pair4("usedTokens", "limitTokens", "tokens", "Token 额度", "token"), Pair4("used", "limit", "used", "额度", "count"),
    Pair4("used", "total", "total", "总额度", "count"), Pair4("spent", "budget", "budget", "预算", "count"),
)
private val RESET_KEYS = listOf("resetAt", "periodEnd", "renewAt", "expiresAt")
private val PCT_KEY = Regex("(percent|ratio)$", RegexOption.IGNORE_CASE)
private val RATIO_KEY = Regex("ratio$", RegexOption.IGNORE_CASE)
private const val SECONDS_BELOW = 1e12
private const val DEPTH_MAX = 8

private fun resetOf(o: JSONObject, usedKey: String): Long {
    val prefix = usedKey.removeSuffix("Used")
    val own = if (prefix.isNotEmpty() && prefix != usedKey) listOf(prefix + "ResetsAt", prefix + "ResetAt") else emptyList()
    for (k in own + RESET_KEYS) {
        o.numOrNull(k)?.let { return (if (it < SECONDS_BELOW) it * 1000 else it).toLong() }
        o.tn(k)?.let { s -> runCatching { java.time.Instant.parse(s).toEpochMilli() }.getOrNull()?.let { return it } }
    }
    return 0
}

private fun collect(v: Any?, out: MutableList<CaMeter>, depth: Int = 0) {
    if (depth > DEPTH_MAX || v == null || v == JSONObject.NULL) return
    if (v is JSONArray) return (0 until v.length()).forEach { collect(v.opt(it), out, depth + 1) }
    if (v !is JSONObject) return
    for (p in PAIRS) {
        val used = v.numOrNull(p.used) ?: continue
        val limit = v.numOrNull(p.limit)?.takeIf { it > 0 } ?: continue
        if (out.any { it.id == p.id && it.used == used && it.limit == limit }) continue
        out += CaMeter(p.id, p.label, used, limit, p.unit, minOf(PCT.toDouble(), (used / limit * PCT).roundToInt().toDouble()), resetOf(v, p.used))
    }
    for (k in v.keys()) {
        val item = v.opt(k)
        if (item is JSONObject || item is JSONArray) collect(item, out, depth + 1)
        else if (item is Number && PCT_KEY.containsMatchIn(k) && item.toDouble() in 0.0..PCT.toDouble()) {
            val x = item.toDouble()
            val pct = (if (RATIO_KEY.containsMatchIn(k) && x <= 1) x * PCT else x).roundToInt().toDouble()
            val id = k.replace(PCT_KEY, "").lowercase().ifEmpty { "percent" }
            if (out.none { it.id == id && it.used == pct }) out += CaMeter(id, "使用率", pct, PCT.toDouble(), "percent", pct, 0)
        }
    }
}

/** 一个账号的额度 (协议 normalizeQuotaAccount): 递归认几组 used / limit 字段对与 percent / ratio。 */
internal fun quotaOf(raw: JSONObject, accountId: String): CaQuotaAccount {
    val id = raw.tn("accountId") ?: accountId
    val name = raw.tn(K_NAME) ?: raw.t("displayName")
    if (raw.has("error") && raw.opt("error") != JSONObject.NULL && raw.opt("error") != false) {
        val msg = raw.optJSONObject("error")?.tn("message") ?: raw.tn("error") ?: "额度查询失败"
        return CaQuotaAccount(id, name, emptyList(), msg)
    }
    val meters = ArrayList<CaMeter>()
    collect(raw.opt("quota") ?: raw, meters)
    return CaQuotaAccount(id, name, meters, null)
}

/** 会话列表 (协议 normalizeProjects): 新版给毫秒 activityMs, 旧版只有字符串 activityAt。 */
internal fun projectsOf(raw: JSONObject): List<CaProject> = raw.optJSONArray("projects").objs().map { p ->
    val ms = p.numOrNull("activityMs")?.toLong()?.takeIf { it > 0 } ?: p.tn("activityAt")?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() } ?: 0L
    CaProject(p.t(K_ID), p.tn("kind") ?: "project", p.t("title"), ms, p.tn(K_STATUS)?.lowercase())
}

/** 新建会话的回包 -> 会话。 */
internal fun newProjectOf(raw: JSONObject, title: String): CaProject {
    val p = raw.optJSONObject("project") ?: JSONObject()
    return CaProject(p.t(K_ID), p.tn("kind") ?: "project", p.tn("title") ?: title)
}

private val RUNNING = Regex("^(running|pending|active|started|working|queued|waiting_for_input|awaiting_input)$", RegexOption.IGNORE_CASE)
private val DONE_STATE = Regex("^(completed?|done|succeeded|success|finished|ok)$", RegexOption.IGNORE_CASE)
private val ERROR_STATE = Regex("^(failed|errored|error)$", RegexOption.IGNORE_CASE)
private val MD_IMAGE = Regex("!\\[([^\\]\\n]*)\\]\\(<?((?:https?://|[a-z][a-z0-9+.-]*://)[^\\s)>]+)>?(?:\\s+\"[^\"]*\")?\\)", RegexOption.IGNORE_CASE)
private val STATE_ZH = mapOf(
    "running" to "进行中", "pending" to "排队中", "queued" to "排队中", "active" to "进行中", "started" to "进行中", "working" to "进行中",
    "waiting_for_input" to "等待输入", "awaiting_input" to "等待输入", "failed" to "失败", "error" to "出错", "errored" to "出错",
    "cancelled" to "已取消", "canceled" to "已取消", "stopped" to "已停止", "interrupted" to "被中断", "timeout" to "超时", "timed_out" to "超时",
)
private const val SUMMARY_MAX = 200
private val ABS_URL = Regex("^https?://", RegexOption.IGNORE_CASE)
private val SIGNED = Regex("[?&](x-amz-signature|signature)=", RegexOption.IGNORE_CASE)
private val HAS_EXT = Regex("\\.[a-z0-9]{1,5}$", RegexOption.IGNORE_CASE)

private fun pageLink(m: CaMedia): Boolean {
    val url = m.url ?: return false
    if (m.kind != "file" || m.mime != null || !ABS_URL.containsMatchIn(url) || SIGNED.containsMatchIn(url)) return false
    return runCatching { !HAS_EXT.containsMatchIn(java.net.URI(url).path.orEmpty()) }.getOrDefault(false)
}

/** 一条网关消息 -> CaMessage (协议 normalizeMessage, 不要 html 卡片): 正文里的 Markdown 图片抽成附件, 工具 / 状态 / 错误各成一块。 */
internal fun messageOf(m: JSONObject, at: CaMediaAt): CaMessage {
    val pics = JSONArray()
    val text = (m.tn(K_TEXT) ?: m.t("content")).let { s ->
        val rest = MD_IMAGE.replace(s) { r -> pics.put(JSONObject().put("kind", "image").put("url", r.groupValues[2]).apply { r.groupValues[1].trim().ifEmpty { null }?.let { put(K_NAME, it) } }); "" }
        if (pics.length() > 0) rest.replace(Regex("\n{3,}"), "\n\n").trim() else s
    }
    val blocks = ArrayList<CaBlock>()
    if (text.isNotEmpty()) blocks += CaBlock.Md(text)
    m.optJSONArray("toolCalls").objs().forEach { t ->
        val st = t.t(K_STATUS).let { if (RUNNING.matches(it)) "running" else if (ERROR_STATE.matches(it)) "error" else "done" }
        val summary = (t.tn("summary") ?: t.tn("url") ?: t.tn("command") ?: t.t("result")).take(SUMMARY_MAX).ifEmpty { null }
        blocks += CaBlock.Tool(t.tn(K_NAME) ?: t.tn("title") ?: "tool", st, summary)
    }
    m.tn("jobStatus")?.takeIf { !DONE_STATE.matches(it) }?.let { blocks += CaBlock.Status(it, STATE_ZH[it.lowercase()]) }
    m.tn("error")?.let { blocks += CaBlock.Err(it) }
    val listed = m.optJSONArray("media") ?: m.optJSONArray("artifacts") ?: JSONArray()
    val all = JSONArray().apply { listed.objs().forEach { put(it) }; pics.objs().forEach { put(it) } }
    val where = if (at.accountId == null) m.tn("accountId")?.let { at.copy(accountId = it) } ?: at else at
    val parsed = upstreamMedia(all, where)
    val links = parsed.filter(::pageLink).joinToString("\n") { "[${it.name ?: it.url}](${it.url})" }
    if (links.isNotEmpty()) blocks.add(if (text.isNotEmpty()) 1 else 0, CaBlock.Md(links))
    val files = parsed.filterNot(::pageLink)
    val errText = blocks.filterIsInstance<CaBlock.Err>().joinToString("\n") { it.text }
    val shown = text.ifEmpty { links.ifEmpty { errText.ifEmpty { files.joinToString(" ") { "[${if (it.image) "图片" else "文件"}] ${it.name.orEmpty()}".trim() } } } }
    return CaMessage(m.t(K_ID), m.t("role").lowercase() == ROLE_USER, shown, blocks, m.numOrNull("createdAt")?.toLong() ?: 0L, files)
}

/** 一页消息 (分页字段同代理)。 */
internal fun pageOfRaw(raw: JSONObject, at: CaMediaAt): CaPage = pageOf(raw, raw.optJSONArray("messages").objs().map { messageOf(it, at) })

private fun running(m: CaMessage) = m.blocks.any { (it is CaBlock.Tool && it.status == "running") || (it is CaBlock.Status && RUNNING.matches(it.state)) }
private val ID_PREFIX = Regex("^[a-z][a-z0-9]*_", RegexOption.IGNORE_CASE)

/** 发出那条之后这一回合的回复 (协议 replyTurn): id 认来源前缀; 紧跟的同文用户消息跳过; 到下一条用户消息为止。 */
internal fun replyOf(list: List<CaMessage>, messageId: String): CaReply {
    val sorted = list.sortedBy { it.at }
    val bare = messageId.replace(ID_PREFIX, "")
    val id = if (sorted.any { it.id == messageId }) messageId else if (bare != messageId && sorted.any { it.id == bare }) bare else ""
    var at = if (id.isEmpty()) -1 else sorted.indexOfFirst { it.id == id }
    if (at < 0) return CaReply(true, null)
    val sent = sorted[at]
    if (sent.mine) while (sorted.getOrNull(at + 1)?.let { it.mine && it.text.trim() == sent.text.trim() } == true) at++ else at--
    val turn = sorted.drop(at + 1).takeWhile { !it.mine }
    return CaReply(turn.isEmpty() || running(turn.last()), turn.firstOrNull())
}
