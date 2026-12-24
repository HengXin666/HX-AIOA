package com.hengxin.aioa.ui.settings

import android.content.Context
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** 外部接入密钥 (待办插件): key 只在新建时给一次。 */
data class ExtKey(val id: String, val name: String, val access: String, val created: Long, val expires: Long?, val used: Long?)
data class ExtCreated(val info: ExtKey, val key: String, val mcp: String, val md: String)

/** 待办插件的外部接入接口 (GitHub 授权界面已改由服务端 views 出, #1237)。 */
class TodoExtApi(private val context: Context) {
    suspend fun extKeys(channel: String): Result<List<ExtKey>> = io { objs(call(GET, listOf(CHATS, channel, EXT)).optJSONArray("keys")).map(::ext) }

    suspend fun createExt(channel: String, name: String, write: Boolean, hours: Int): Result<ExtCreated> = io {
        val b = call(POST, listOf(CHATS, channel, EXT), JSONObject().put("name", name).put("access", if (write) "write" else "read").put("hours", hours))
        ExtCreated(ext(b.getJSONObject("info")), b.optString("key"), b.optString("mcp"), b.optString("md"))
    }

    suspend fun removeExt(channel: String, id: String): Result<Unit> = io { call(DELETE, listOf(CHATS, channel, EXT, id)); Unit }

    private fun ext(o: JSONObject) = ExtKey(o.optString("id"), o.optString("name"), o.optString("access"), o.optLong("created"), o.optLong("expires").takeIf { it > 0 }, o.optLong("used").takeIf { it > 0 })

    private fun objs(a: JSONArray?) = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

    private fun call(method: String, path: List<String>, body: JSONObject? = null): JSONObject {
        val r = Api.call(context, method, path, body)
        return r.body ?: error(r.error ?: FAILED)
    }

    private suspend fun <T> io(block: () -> T): Result<T> = withContext(Dispatchers.IO) { runCatching { block() } }

    companion object {
        private const val CHATS = ApiPaths.PATH_CHATS
        private const val EXT = "todos-ext"
        private const val GET = "GET"
        private const val POST = "POST"
        private const val DELETE = "DELETE"
        private const val FAILED = "操作失败"
    }
}
