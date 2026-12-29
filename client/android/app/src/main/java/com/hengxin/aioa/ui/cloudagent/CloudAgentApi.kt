package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.proto.CaRawLogs
import android.content.Context
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.ConnectQuota
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// 云 Agent 网关 (插件 hengxin666.cloud-agent, #187, 对照 Web client/web/src/core/cloud-agent.ts) 的数据与接口。
// 按账号组织: 接口见 protocol/src/v1/plugin-cloud-agent-account.ts 与 docs/api/cloud-agent.md

internal const val CA_PATH = ApiPaths.PATH_CLOUD_AGENT
// 插件 id: 跳转目标 {"to":"plugin","plugin":..,"path":[接入, 账号, 会话]} 按它认
internal const val CA_PLUGIN = "hengxin666.cloud-agent"
// 本机偏好文件 (选中的接入, 后台提醒, 分组折叠)
internal const val CA_PREFS = "cloud-agent"
internal const val CA_GATEWAYS = "gateways"
// 直连不可用时轮询回复的间隔, 与协议 CLOUD_AGENT_POLL_MS 一致; 最长等多久与 CLOUD_AGENT_RUN_TIMEOUT_MS 一致
internal const val CA_POLL_MS = 3_000L
internal const val CA_WAIT_MAX_MS = 30 * 60_000L
internal const val CA_HISTORY = 50
// 往前翻一页的查询参数 (协议 QUERY_CLOUD_AGENT_BEFORE)
private const val Q_BEFORE = "before"
// 项目对话里 kind 为 main 的那条就是账号的聊天对话 (协议 CLOUD_AGENT_MAIN_KIND)
internal const val MAIN_KIND = "main"
// 回复轮询不按 Agent 走, 路径里要一个合法占位 (同 Web CA_NO_AGENT)
private const val NO_AGENT = "_"
internal const val UNGROUPED = "ungrouped"
internal const val RUN_RUNNING = "running"
internal const val PERCENT = 100.0
private const val HTTP_NOT_FOUND = 404
private const val GET = "GET"
private const val POST = "POST"
private const val PATCH = "PATCH"
private const val DELETE = "DELETE"
private const val K_NAME = "name"
private const val K_ID = "id"
private const val K_TEXT = "text"
private const val K_TITLE = "title"
private const val K_ACCOUNT = "accountId"
private const val K_PROJECT = "projectId"
private const val K_MESSAGE = "messageId"
private const val K_SESSION_TITLE = "sessionTitle"
private const val ACCOUNTS = "accounts"
private const val GROUPS = "groups"
private const val PROJECTS = "projects"
private const val MESSAGES = "messages"
private const val QUOTA = "quota"
private const val FACE = "face"
private const val PROXY = "proxy"
private const val WS_PATH = "/workspace"
private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")

// CaGateway 在 app/src/pages 的 CaGatewaysView.kt (#630)
// parentId 空是一级; order 同级排序 (#906 分组树)
data class CaGroup(val id: String, val name: String, val collapsed: Boolean, val parentId: String? = null, val order: Int = 0)
data class CaAccount(
    val id: String, val email: String, val name: String, val status: String, val groupId: String,
    val pinned: Boolean = false, val lastActivityAt: Long = 0, val botId: String? = null,
    val sessionId: String? = null, val sessionTitle: String? = null, val busy: Boolean = false, val activity: String? = null,
    val platform: String? = null,
    // 头像统一 (#2123): 服务端经 avatar.resolve 算好的那张 (网关账号列表项 face), 直连网关与老服务端没有为 null
    val face: com.hengxin.aioa.proto.AvatarShown? = null,
) {
    /** 列表与标题用的主名: 名字优先 (改名立刻看得到), 邮箱放副行。 */
    val label get() = name.ifEmpty { email.ifEmpty { id } }
}
data class CaAccountList(val groups: List<CaGroup>, val accounts: List<CaAccount>)
// 工作区里的一个云 Agent (#640): status 是云端实时状态 (working 工作中), 没有就是空闲
data class CaWorkspaceAgent(val id: String, val name: String, val accountId: String?, val status: String? = null, val accountName: String? = null, val accountEmail: String? = null, val face: com.hengxin.aioa.proto.AvatarShown? = null)
// status 是云端给的实时状态 (working 工作中 / unread 有未读), 没有就是空闲; activityAt 毫秒, 0 为不知道
data class CaProject(val id: String, val kind: String, val title: String, val activityAt: Long = 0, val status: String? = null)
data class CaRun(val messageId: String, val accountId: String?, val projectId: String?, val text: String, val at: Long, val status: String, val error: String?)
data class CaProxy(val mode: String, val host: String?, val port: Int?)
data class CaRotated(val proxy: CaProxy, val removed: Int)
data class CaLive(val busy: Boolean, val text: String?, val sessionTitle: String?, val sessionId: String?)
data class CaActivity(val agentId: String, val accountId: String?, val busy: Boolean, val text: String?, val sessionId: String?, val sessionTitle: String?)
sealed interface CaBlock {
    data class Md(val text: String) : CaBlock
    data class Tool(val name: String, val status: String, val summary: String?) : CaBlock
    data class Status(val state: String, val text: String?) : CaBlock
    data class Err(val text: String) : CaBlock
}
// 消息里的图片与文件 (Hark 产物); url 可能没有 (云端暂未提供下载)
data class CaMedia(val kind: String, val name: String?, val url: String?, val mime: String?, val size: Long?) {
    val image get() = kind == "image"
}
data class CaMessage(val id: String, val mine: Boolean, val text: String, val blocks: List<CaBlock>, val at: Long, val media: List<CaMedia> = emptyList())
// 停止: ok 为云端已停; unsupported 为云端还不支持 (只能停本地等待)
data class CaStop(val ok: Boolean, val unsupported: Boolean)
data class CaMeter(val id: String, val label: String, val used: Double, val limit: Double, val unit: String, val percent: Double, val resetAt: Long)
data class CaQuotaAccount(val id: String, val name: String, val meters: List<CaMeter>, val error: String?)

/** 账号额度徽标 (#653, 同 Web 协议 cloudQuotaChip, 与插件同一算法): null 是取不到。 */
internal fun CaQuotaAccount?.chip(): ConnectQuota = if (this == null) ConnectQuota.MISSING else ConnectQuota.of(error, meters.map(::usedOf))

/** 群资料候选的额度字 (#640): 同徽标的字, 取不到, 出错, 没给各写各的, 不编数字。 */
internal fun CaQuotaAccount?.quotaLabel(): String = chip().text

data class CaChat(val gateway: String, val accountId: String, val projectId: String)
data class CaSent(val messageId: String?)
data class CaReply(val pending: Boolean, val reply: CaMessage?)
data class CaDirect(val events: String, val token: String, val base: String? = null)

private fun JSONObject.s(k: String) = optString(k).ifEmpty { null }
private fun <T> JSONArray?.map(f: (JSONObject) -> T): List<T> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(f) }

internal fun parseWorkspaceAgents(b: JSONObject): List<CaWorkspaceAgent> {
    val accounts = b.optJSONArray(ACCOUNTS).map { it.optString(K_ID) to it }.toMap()
    return b.optJSONArray("agents").map {
        val account = accounts[it.s(K_ACCOUNT).orEmpty()]
        val accountName = account?.optString("name").orEmpty()
        val accountEmail = account?.optString("handle").orEmpty()
        val face = com.hengxin.aioa.proto.AvatarModel.shownIn(account, FACE) ?: com.hengxin.aioa.proto.AvatarModel.shownIn(it, FACE)
        CaWorkspaceAgent(it.optString(K_ID), it.optString(K_NAME), it.s(K_ACCOUNT), it.s("status"), accountName.ifEmpty { null }, accountEmail.ifEmpty { null }, face)
    }
}

internal fun parseAccounts(b: JSONObject): CaAccountList = CaAccountList(
    b.optJSONArray(GROUPS).map { CaGroup(it.optString(K_ID), it.optString(K_NAME), it.optBoolean("collapsed"), it.s("parentId"), it.optInt("order")) },
    b.optJSONArray(ACCOUNTS).map {
        CaAccount(
            it.optString(K_ID), it.optString("email"), it.optString(K_NAME), it.optString("status"), it.optString("groupId"),
            it.optBoolean("pinned"), it.optLong("lastActivityAt"), it.s("botId"), it.s("sessionId"), it.s(K_SESSION_TITLE),
            it.optBoolean("busy"), it.s("activity"), it.s("platform"), com.hengxin.aioa.proto.AvatarModel.shownIn(it, FACE),
        )
    },
)

// 服务端已判过 kind; 这里再按类型与扩展名兜一次, 免得旧服务端把没类型的截图当文件
internal fun parseMedia(a: JSONArray?): List<CaMedia> = a.map {
    val url = it.s("url")
    val name = caMediaName(listOf(it.s(K_NAME)), listOfNotNull(url))
    val mime = it.s("mime")
    val image = caIsImage(it.optString("kind"), mime, listOfNotNull(name, url))
    CaMedia(if (image) "image" else "file", name, url, mime, if (it.has("size")) it.optLong("size") else null)
}

internal fun parseMessage(o: JSONObject): CaMessage {
    val blocks = o.optJSONArray("blocks").map { b ->
        when (b.optString("type")) {
            "tool" -> CaBlock.Tool(b.optString(K_NAME), b.optString("status"), b.s("summary"))
            "status" -> CaBlock.Status(b.optString("state"), b.s(K_TEXT))
            "error" -> CaBlock.Err(b.optString(K_TEXT))
            else -> CaBlock.Md(b.optString(K_TEXT))
        }
    }
    return CaMessage(o.optString(K_ID), o.optString("role") == "user", o.optString(K_TEXT), blocks, o.optLong("createdAt"), parseMedia(o.optJSONArray("media")))
}

private fun parseMeter(o: JSONObject): CaMeter {
    val used = o.optDouble("used", 0.0)
    val limit = o.optDouble("limit", 0.0)
    val pct = if (o.has("percent")) o.optDouble("percent", 0.0) else if (limit > 0) used / limit * PERCENT else 0.0
    return CaMeter(o.optString(K_ID), o.optString("label"), used, limit, o.optString("unit"), pct, o.optLong("resetAt"))
}

internal fun parseQuotaAccount(a: JSONObject) = CaQuotaAccount(a.optString(K_ACCOUNT), a.optString(K_NAME), a.optJSONArray("meters").map(::parseMeter), a.s("error"))

internal fun parseProjects(b: JSONObject): List<CaProject> = b.optJSONArray(PROJECTS).map(::parseProject)
private fun parseProject(o: JSONObject) = CaProject(o.optString(K_ID), o.optString("kind"), o.optString(K_TITLE), o.optLong("activityAt", 0L), o.s("status")?.lowercase())

internal fun parseRuns(b: JSONObject): List<CaRun> = b.optJSONArray("runs").map {
    CaRun(it.optString(K_MESSAGE), it.s(K_ACCOUNT), it.s(K_PROJECT), it.optString(K_TEXT), it.optLong("at"), it.optString("status"), it.s("error"))
}

internal fun parseProxy(o: JSONObject?): CaProxy = CaProxy(o?.optString("mode").orEmpty(), o?.s("host"), o?.optInt("port", 0)?.takeIf { it > 0 })

/** 服务端接口; 只能在协程里调, 自己切到 IO; 失败抛 [CaError], message 是给人看的原因, code 是 HTTP 状态, apiCode 是服务端回的错误码。 */
internal class CloudAgentApi(private val context: Context) {
    class CaError(message: String, val code: Int, val apiCode: String? = null) : IllegalStateException(message)

    private suspend fun call(method: String, segs: List<String>, body: JSONObject? = null, query: Map<String, String> = emptyMap()): JSONObject = withContext(Dispatchers.IO) {
        val r = Api.call(context, method, listOf(CA_PATH) + segs, body, query)
        r.body ?: throw CaError(r.error ?: "请求失败", r.code, r.apiCode)
    }
    private fun gw(id: String, vararg tail: String) = listOf(CA_GATEWAYS, id) + tail
    private val http = CaDirectHttp(context) { rawDirect(it) }

    // 先直连网关 (#1737), 连不上才走旧代理 (P7 删代理前); c 是带管理密钥调网关一次, d 是这条接入的地址与密钥
    private suspend fun <T> via(id: String, direct: suspend (c: suspend (String, String) -> JSONObject, d: CaDirect) -> T, proxy: suspend () -> T): T {
        val d = http.route(id) ?: return proxy()
        return try {
            direct({ m, path -> http.call(id, d, m, path) }, d)
        } catch (e: CaDirectHttp.Off) {
            proxy()
        }
    }
    // 写直连 (#1737 P3): w 是带管理密钥调网关一次 (可带请求体)
    private suspend fun <T> viaW(id: String, direct: suspend (w: suspend (String, String, JSONObject?) -> JSONObject) -> T, proxy: suspend () -> T): T {
        val d = http.route(id) ?: return proxy()
        return try {
            direct { m, path, b -> http.call(id, d, m, path, b) }
        } catch (e: CaDirectHttp.Off) {
            proxy()
        }
    }
    private fun accPath(accountId: String, vararg tail: String) = (listOf("", ACCOUNTS, accountId) + tail).joinToString("/") { enc(it) }
    private fun acc(id: String, accountId: String, vararg tail: String) = gw(id, ACCOUNTS, accountId) + tail

    /** 接入清单读本机缓存 (#1737 P1, [CaRegistry]): 24 小时内不发请求; force 是点了刷新。 */
    suspend fun gateways(force: Boolean = false) = CaRegistry.gateways(context, force)
    /** 网关工作区里的 Agent (#640): 接入窗口与群资料管理弹层的 "接哪个账号" 候选。 */
    suspend fun workspaceAgents(id: String): Result<List<CaWorkspaceAgent>> = runCatching { via(id, { c, _ -> wsAgents(wsOf(c(GET, WS_PATH))) }) { parseWorkspaceAgents(call(GET, gw(id, "workspace"))) } }
    suspend fun add(name: String, base: String, token: String) {
        try { call(POST, listOf(CA_GATEWAYS), JSONObject().put(K_NAME, name).put("base", base).put("token", token)) } finally { CaRegistry.drop(context) }
    }
    suspend fun rename(id: String, name: String) {
        try { call(PATCH, gw(id), JSONObject().put(K_NAME, name)) } finally { CaRegistry.drop(context) }
    }
    suspend fun remove(id: String) {
        try { call(DELETE, gw(id)) } finally { CaRegistry.drop(context); CaKeys.drop(context, id) }
    }
    /** 后台提醒开关: 打开或关闭这条接入的云端 webhook。 */
    suspend fun setNotify(id: String, enabled: Boolean) {
        try { call(POST, gw(id, "notify"), JSONObject().put("enabled", enabled)) } finally { CaRegistry.drop(context) }
    }
    suspend fun health(id: String): String? = via(id, { c, _ -> c(GET, "/health") }) { call(GET, gw(id, "health")) }.let { if (it.optBoolean("ok")) it.optString("version").ifEmpty { "在线" } else null }
    private suspend fun rawDirect(id: String): CaDirect = call(GET, gw(id, "direct")).let { CaDirect(it.optString("events"), it.optString("token"), it.optString("base").ifEmpty { null }) }
    /** 网关地址与管理密钥 (#187 #1737): 直连读写与事件流同一把, 加密缓存在本机 ([CaKeys]); force 是网关回了 401, 丢掉重取。 */
    suspend fun direct(id: String, force: Boolean = false): CaDirect {
        if (force) CaKeys.drop(context, id)
        return CaKeys.get(context, id) ?: rawDirect(id).also { CaKeys.put(context, id, it) }
    }

    suspend fun accounts(id: String): CaAccountList = via(id, { c, _ ->
        coroutineScope {
            val raw = async { c(GET, "/$ACCOUNTS") }
            val ws = async { wsOf(c(GET, WS_PATH)) }
            accountsOf(raw.await(), ws.await())
        }
    }) { parseAccounts(call(GET, gw(id, ACCOUNTS))) }
    /** 改名 / 移分组 / 置顶, 写回云端。 */
    suspend fun patchAccount(id: String, accountId: String, name: String? = null, groupId: String? = null, pinned: Boolean? = null) {
        val b = JSONObject()
        name?.let { b.put(K_NAME, it) }
        groupId?.let { b.put("groupId", it) }
        pinned?.let { b.put("pinned", it) }
        call(PATCH, acc(id, accountId), b)
    }
    /** 单个账号的额度; 不要在进页面时打汇总的 /quota。 */
    suspend fun quota(id: String, accountId: String): CaQuotaAccount = via(id, { c, _ -> quotaOf(c(GET, accPath(accountId, QUOTA)), accountId) }) { parseQuotaAccount(call(GET, acc(id, accountId, QUOTA))) }
    suspend fun proxy(id: String, accountId: String) = parseProxy(via(id, { c, _ -> c(GET, accPath(accountId, PROXY)) }) { call(GET, acc(id, accountId, PROXY)) }.optJSONObject(PROXY))
    suspend fun rotateProxy(id: String, accountId: String) =
        viaW(id, { w -> w(POST, accPath(accountId, PROXY, "rotate"), JSONObject()) }) { call(POST, acc(id, accountId, PROXY, "rotate")) }.let { CaRotated(parseProxy(it.optJSONObject(PROXY)), it.optInt("removed")) }
    suspend fun projects(id: String, accountId: String): List<CaProject> = via(id, { c, _ -> projectsOf(c(GET, accPath(accountId, PROJECTS))) }) { parseProjects(call(GET, acc(id, accountId, PROJECTS))) }
    suspend fun newProject(id: String, accountId: String, title: String): CaProject = viaW(id, { w ->
        val body = { JSONObject().apply { if (title.isNotEmpty()) put(K_TITLE, title) } }
        newProjectOf(withDirectRotate({ w(POST, accPath(accountId, PROJECTS), body()) }) { w(POST, accPath(accountId, PROXY, "rotate"), JSONObject()) }, title)
    }) { parseProject(call(POST, acc(id, accountId, PROJECTS), JSONObject().put(K_TITLE, title))) }
    /** 删除一个项目对话 (云端不可恢复)。 */
    suspend fun deleteProject(id: String, accountId: String, projectId: String) {
        viaW(id, { w -> w(DELETE, accPath(accountId, PROJECTS, projectId), null) }) { call(DELETE, acc(id, accountId, PROJECTS, projectId)) }
    }
    /** 请云端盯一个会话的实时动态 (思考 / 调用工具), 结果走事件流快照; 不给会话就盯正在工作的那个。 */
    suspend fun watch(id: String, accountId: String, projectId: String? = null) {
        val b = { JSONObject().apply { projectId?.let { put(K_PROJECT, it) } } }
        viaW(id, { w -> w(POST, accPath(accountId, "watch"), b()) }) { call(POST, acc(id, accountId, "watch"), b()) }
    }
    /** 服务端记的发送 (经代理的, 退后台交登记的, 桥接行); 只在打开, 手动刷新, 事件流断开时取, 与本机记的合并 (#1737 P3)。 */
    suspend fun serverRuns(id: String) = parseRuns(call(GET, gw(id, "runs")))
    suspend fun runs(id: String) = CaRuns.merge(CaRuns.list(context, id), runCatching { serverRuns(id) }.getOrDefault(emptyList()))
    /** 应用退后台: 还在跑的直连发送交服务端登记一次, 后台提醒照旧由网关回调发; 没在跑的不发请求。 */
    suspend fun handOffRuns(id: String) {
        val body = CaRuns.handOff(context, id) ?: return
        runCatching { call(POST, gw(id, "runs"), body) }.onFailure { CaRuns.handOffFailed(id, body) }
    }
    suspend fun addGroup(id: String, name: String, parentId: String? = null) {
        call(POST, gw(id, GROUPS), JSONObject().put(K_NAME, name).apply { parentId?.let { put("parentId", it) } })
    }
    /** 移动分组 (#906): parentId 为 null 移到一级; 防环与限三级由服务端判。 */
    suspend fun moveGroup(id: String, groupId: String, parentId: String?) {
        call(PATCH, gw(id, GROUPS, groupId), JSONObject().put("parentId", parentId ?: JSONObject.NULL))
    }
    suspend fun renameGroup(id: String, groupId: String, name: String) {
        call(PATCH, gw(id, GROUPS, groupId), JSONObject().put(K_NAME, name))
    }
    /** 分组折叠写回云端 (跨设备); 合成的 "未分组" 不要调。 */
    suspend fun collapseGroup(id: String, groupId: String, collapsed: Boolean) {
        call(PATCH, gw(id, GROUPS, groupId), JSONObject().put("collapsed", collapsed))
    }
    suspend fun dropGroup(id: String, groupId: String) {
        call(DELETE, gw(id, GROUPS, groupId))
    }

    /** 一个会话的消息, 每次都读云端实时的。 */
    suspend fun messages(t: CaChat): List<CaMessage> = page(t).messages

    /** 一页会话消息; before 是上一页的 nextBefore (往前翻), 不给就是最新一页。 */
    suspend fun page(t: CaChat, before: String? = null): CaPage {
        val q = mapOf("limit" to CA_HISTORY.toString()) + (before?.let { mapOf(Q_BEFORE to it) } ?: emptyMap())
        return via(t.gateway, { c, d -> pageOfRaw(c(GET, accPath(t.accountId, PROJECTS, t.projectId, MESSAGES) + "?" + q.entries.joinToString("&") { "${it.key}=${enc(it.value)}" }), CaMediaAt(t.gateway, d.base, t.accountId)) }) {
            val o = call(GET, acc(t.gateway, t.accountId, PROJECTS, t.projectId, MESSAGES), query = q)
            pageOf(o, o.optJSONArray(MESSAGES).map(::parseMessage))
        }
    }

    /** 原始记录一页 (#2120 三, 同 Web caRawPage): 只走服务端 (Hub), 回包多 raw (上游原样同序, 去掉密钥类键), 不走直连。 */
    suspend fun rawPage(t: CaChat, before: String? = null): JSONObject = call(
        GET, acc(t.gateway, t.accountId, PROJECTS, t.projectId, MESSAGES),
        query = mapOf("limit" to CA_HISTORY.toString(), CaRawLogs.QUERY to "1") + (before?.let { mapOf(Q_BEFORE to it) } ?: emptyMap()),
    )

    /**
     * 发送 (含运行中插话): 直连网关, 上游 403 换 IP 重试最多 3 次; 直连发出的本机记进行中 ([CaRuns]), 不经 CF 登记;
     * 连不上才走旧代理 (服务端登记)。完成情况看事件流, 直连不可用时调用方拿 messageId 轮询 reply。
     */
    suspend fun send(t: CaChat, text: String): CaSent {
        var direct = false
        val id = viaW(t.gateway, { w ->
            withDirectRotate({ w(POST, accPath(t.accountId, PROJECTS, t.projectId, MESSAGES), JSONObject().put(K_TEXT, text)) }) { w(POST, accPath(t.accountId, PROXY, "rotate"), JSONObject()) }
                .s(K_MESSAGE).also { direct = true }
        }) { call(POST, acc(t.gateway, t.accountId, PROJECTS, t.projectId, MESSAGES), JSONObject().put(K_TEXT, text)).s(K_MESSAGE) }
        if (direct && id != null) CaRuns.sent(context, t.gateway, id, t.accountId, t.projectId, text)
        return CaSent(id)
    }

    /** 停止一个会话正在跑的回复; 云端还没有停止接口 (404) 时 unsupported, 只停本地等待; 停了本机记的进行中记成被中断。 */
    suspend fun stop(t: CaChat): CaStop {
        val r = viaW(t.gateway, { w ->
            try {
                w(POST, accPath(t.accountId, PROJECTS, t.projectId, "stop"), JSONObject())
                CaStop(ok = true, unsupported = false)
            } catch (e: CaError) {
                if (e.code == HTTP_NOT_FOUND) CaStop(ok = false, unsupported = true) else throw e
            }
        }) { call(POST, acc(t.gateway, t.accountId, PROJECTS, t.projectId, "stop")).let { CaStop(it.optBoolean("ok"), it.optBoolean("unsupported")) } }
        if (r.ok) CaRuns.stopped(context, t.gateway, t.accountId, t.projectId)
        return r
    }

    suspend fun reply(t: CaChat, messageId: String): CaReply {
        val q = mapOf(K_MESSAGE to messageId, K_ACCOUNT to t.accountId, K_PROJECT to t.projectId)
        // 直连时取最新一页在本机按协议 replyTurn 对 (page 自己连不上会回落代理)
        if (http.route(t.gateway) != null) return replyOf(page(t).messages, messageId)
        val b = call(GET, gw(t.gateway, "agents", NO_AGENT, "reply"), query = q)
        return CaReply(b.optBoolean("pending", true), b.optJSONObject("reply")?.let(::parseMessage))
    }
}
