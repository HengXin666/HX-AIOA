package com.hengxin.aioa.ui.share

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

const val SHARE_PENDING = "pending"
const val SHARE_READ = "read"
const val SHARE_WRITE = "write"
private const val GET = "GET"
private const val POST = "POST"
private const val PATCH = "PATCH"
private const val DELETE = "DELETE"
private const val ITEM = "item"
private const val KEY_ROLE = "role"

/** 一条共享 (与协议 ShareView 同名字段): 所有者 owner 把插件 plugin 的资源 rid 共享给 member。 */
data class ShareRow(
    val plugin: String,
    val type: String,
    val rid: String,
    val owner: String,
    val member: String,
    val role: String,
    val state: String,
    val title: String,
    val label: String,
    val pluginName: String,
    val ownerName: String,
    val memberName: String,
)

/** 请求打开内核共享面板: rid 为空时在面板里选资源。 */
data class ShareTarget(val plugin: String, val type: String, val rid: String? = null)
data class SharePerson(val id: String, val display: String)
data class ShareSheetData(val plugin: String, val type: String, val label: String, val roles: List<String>, val resources: List<Pair<String, String>>, val members: List<ShareRow>, val people: List<SharePerson>)

fun roleText(role: String) = if (role == SHARE_WRITE) "可编辑" else "只读"

private fun objects(a: JSONArray?) = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

internal fun parseShare(o: JSONObject) = ShareRow(
    o.optString("plugin"), o.optString("type"), o.optString("rid"), o.optString("owner"), o.optString("member"), o.optString(KEY_ROLE), o.optString("state"),
    o.optString("title"), o.optString("label"), o.optString("pluginName"), o.optString("ownerName"), o.optString("memberName"),
)

/**
 * 共享与邀请 (#204, 对照 Web core/shares.ts): 内核唯一的一套, 插件只能请求打开面板 (request)。
 * 列表在进 "共享" 页与收到 share_sync 时重拉; 网络调用都在 IO 线程, 状态在主线程改。
 */
object ShareState {
    var incoming by mutableStateOf<List<ShareRow>>(emptyList())
    var outgoing by mutableStateOf<List<ShareRow>>(emptyList())
    var request by mutableStateOf<ShareTarget?>(null)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    val inbox: Int get() = incoming.count { it.state == SHARE_PENDING }

    fun open(t: ShareTarget) {
        request = t
    }

    /** 共享给我且已接受的, 只看某插件的某类资源。 */
    fun withMe(plugin: String, type: String) = incoming.filter { it.state != SHARE_PENDING && it.plugin == plugin && it.type == type }

    fun mine(plugin: String, type: String) = outgoing.filter { it.plugin == plugin && it.type == type }

    fun refreshAsync(context: Context) {
        scope.launch { refresh(context) }
    }

    suspend fun refresh(context: Context) {
        val r = withContext(Dispatchers.IO) { Api.call(context, GET, listOf(Constants.SHARES_PATH)) }
        val body = r.body ?: return
        incoming = objects(body.optJSONArray("in")).map(::parseShare)
        outgoing = objects(body.optJSONArray("out")).map(::parseShare)
    }

    suspend fun sheet(context: Context, plugin: String, type: String): Pair<ShareSheetData?, String?> = withContext(Dispatchers.IO) {
        val r = Api.call(context, GET, listOf(Constants.SHARES_PATH, "sheet", plugin, type))
        val b = r.body ?: return@withContext null to r.error
        val roles = b.optJSONArray("roles")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
        val res = objects(b.optJSONArray("resources")).map { it.optString("rid") to it.optString("title") }
        val people = objects(b.optJSONArray("people")).map { SharePerson(it.optString("id"), it.optString("display").ifEmpty { it.optString("name") }) }
        ShareSheetData(plugin, type, b.optString("label"), roles, res, objects(b.optJSONArray("members")).map(::parseShare), people) to null
    }

    private fun item(s: ShareRow) = listOf(Constants.SHARES_PATH, ITEM, s.plugin, s.type, s.owner, s.rid, s.member)

    /** 发邀请, 返回错误 (成功为 null)。 */
    suspend fun invite(context: Context, plugin: String, type: String, rid: String, member: String, role: String): String? = act(context) {
        Api.call(context, POST, listOf(Constants.SHARES_PATH), JSONObject().put("plugin", plugin).put("type", type).put("rid", rid).put("member", member).put(KEY_ROLE, role)).error
    }

    /** 接受; 返回 (错误, 我有没有启用这个插件)。 */
    suspend fun accept(context: Context, s: ShareRow): Pair<String?, Boolean> {
        val r = withContext(Dispatchers.IO) { Api.call(context, POST, item(s) + "accept") }
        refresh(context)
        return r.error to (r.body?.optBoolean("enabled") ?: false)
    }

    suspend fun decline(context: Context, s: ShareRow): String? = act(context) { Api.call(context, POST, item(s) + "decline").error }

    suspend fun setRole(context: Context, s: ShareRow, role: String): String? = act(context) { Api.call(context, PATCH, item(s), JSONObject().put(KEY_ROLE, role)).error }

    /** 所有者是撤销, 成员是退出。 */
    suspend fun drop(context: Context, s: ShareRow): String? = act(context) { Api.call(context, DELETE, item(s)).error }

    private suspend fun act(context: Context, fn: () -> String?): String? {
        val err = withContext(Dispatchers.IO) { fn() }
        refresh(context)
        return err
    }
}
