package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * 主人写直连后的 "进行中" (#1737 v2 P3, 同 Web core/ca-runs.ts 与协议 cloud-agent-runs.ts): 直连发送不经 CF 登记, 本机按接入记一份 (偏好文件, 重开不丢);
 * 事件流里 Agent 的整条消息或逐字最后一帧落定那个账号 / 会话的发送, 停止记被中断, 30 分钟没落定记超时;
 * 应用退后台时把还在跑的交服务端登记一次 (POST .../runs), 后台提醒照旧由网关回调发。
 */
internal object CaRuns {
    private const val PREFS = "cloud-agent-runs"
    private const val TEXT_MAX = 80
    private const val LIMIT = 50 // 协议 CLOUD_AGENT_RUN_LIMIT
    const val REGISTER_MAX = 20 // 协议 CLOUD_AGENT_RUNS_REGISTER_MAX
    private const val K_MESSAGE = "messageId"
    private const val K_ACCOUNT = "accountId"
    private const val K_PROJECT = "projectId"
    private const val K_TEXT = "text"
    private const val K_AT = "at"
    private const val K_STATUS = "status"
    private const val K_ERROR = "error"
    private val handed = HashMap<String, MutableSet<String>>() // 本进程已交服务端登记过的 messageId

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun key(gateway: String) = "${com.hengxin.aioa.data.Me.uid.orEmpty()}.$gateway"

    @Synchronized
    fun list(context: Context, gateway: String, now: Long = System.currentTimeMillis()): List<CaRun> {
        val was = read(context, gateway)
        val next = expire(was, now)
        if (next != was) write(context, gateway, next)
        return next
    }

    @Synchronized
    private fun edit(context: Context, gateway: String, f: (List<CaRun>) -> List<CaRun>) {
        val was = read(context, gateway)
        val next = f(was)
        if (next != was) write(context, gateway, next)
    }

    /** 直连发送成功 (拿到 messageId) 时记一条进行中。 */
    fun sent(context: Context, gateway: String, messageId: String, accountId: String, projectId: String, text: String) = edit(context, gateway) { l ->
        (listOf(CaRun(messageId, accountId, projectId, text.take(TEXT_MAX), System.currentTimeMillis(), RUN_RUNNING, null)) + l.filter { it.messageId != messageId }).take(LIMIT)
    }

    /** 停止: 这个会话还在跑的记成被中断。 */
    fun stopped(context: Context, gateway: String, accountId: String, projectId: String) = edit(context, gateway) { settle(it, accountId, projectId, "interrupted") }

    /** 事件流的一帧: 落定那个账号 (会话) 的发送 (同协议 runsOnEvent)。 */
    fun onEvent(context: Context, gateway: String, e: CaEvent, accounts: List<CaAccount>) {
        val accountId = settledAccount(e, accounts) ?: return
        val projectId = (e as? CaEvent.Done)?.projectId ?: (e as? CaEvent.Delta)?.projectId
        edit(context, gateway) { settle(it, accountId, projectId, "done") }
    }

    /** 本机的与服务端的合并 (同协议 runsMerge): 同 messageId 落定的优先, 按发出时间新的在前。 */
    fun merge(local: List<CaRun>, server: List<CaRun>): List<CaRun> {
        val by = LinkedHashMap<String, CaRun>()
        local.forEach { by[it.messageId] = it }
        server.forEach { r -> val l = by[r.messageId]; by[r.messageId] = if (l != null && l.status != RUN_RUNNING && r.status == RUN_RUNNING) l else r }
        return by.values.sortedByDescending { it.at }.take(LIMIT)
    }

    /** 还在跑, 本进程还没交过的 (最多 REGISTER_MAX 条) -> POST .../runs 的入参; 没有时 null。 */
    @Synchronized
    fun handOff(context: Context, gateway: String): JSONObject? {
        val done = handed.getOrPut(gateway) { mutableSetOf() }
        val runs = list(context, gateway).filter { it.status == RUN_RUNNING && it.messageId !in done }.take(REGISTER_MAX)
        if (runs.isEmpty()) return null
        runs.forEach { done.add(it.messageId) }
        return JSONObject().put("runs", JSONArray(runs.map { r -> JSONObject().put(K_MESSAGE, r.messageId).put(K_TEXT, r.text).put(K_AT, r.at).apply { r.accountId?.let { put(K_ACCOUNT, it) }; r.projectId?.let { put(K_PROJECT, it) } } }))
    }

    /** 交登记失败: 下次再交。 */
    @Synchronized
    fun handOffFailed(gateway: String, body: JSONObject) {
        val a = body.optJSONArray("runs") ?: return
        for (i in 0 until a.length()) handed[gateway]?.remove(a.optJSONObject(i)?.optString(K_MESSAGE))
    }

    private fun settle(l: List<CaRun>, accountId: String, projectId: String?, status: String): List<CaRun> =
        if (l.none { hit(it, accountId, projectId) }) l else l.map { if (hit(it, accountId, projectId)) it.copy(status = status) else it }

    private fun hit(r: CaRun, accountId: String, projectId: String?) =
        r.status == RUN_RUNNING && r.accountId == accountId && (projectId == null || r.projectId == null || r.projectId == projectId)

    private fun expire(l: List<CaRun>, now: Long): List<CaRun> =
        if (l.none { it.status == RUN_RUNNING && now - it.at >= CA_WAIT_MAX_MS }) l else l.map { if (it.status == RUN_RUNNING && now - it.at >= CA_WAIT_MAX_MS) it.copy(status = "timeout") else it }

    private fun read(context: Context, gateway: String): List<CaRun> = runCatching {
        val a = JSONArray(prefs(context).getString(key(gateway), "[]"))
        (0 until a.length()).mapNotNull { i ->
            a.optJSONObject(i)?.let { o ->
                CaRun(o.optString(K_MESSAGE), o.optString(K_ACCOUNT).ifEmpty { null }, o.optString(K_PROJECT).ifEmpty { null }, o.optString(K_TEXT), o.optLong(K_AT), o.optString(K_STATUS), o.optString(K_ERROR).ifEmpty { null })
            }
        }.filter { it.messageId.isNotEmpty() }
    }.getOrDefault(emptyList())

    private fun write(context: Context, gateway: String, l: List<CaRun>) {
        val a = JSONArray(l.map { r ->
            JSONObject().put(K_MESSAGE, r.messageId).put(K_TEXT, r.text).put(K_AT, r.at).put(K_STATUS, r.status)
                .apply { r.accountId?.let { put(K_ACCOUNT, it) }; r.projectId?.let { put(K_PROJECT, it) }; r.error?.let { put(K_ERROR, it) } }
        })
        prefs(context).edit().putString(key(gateway), a.toString()).apply()
    }
}
