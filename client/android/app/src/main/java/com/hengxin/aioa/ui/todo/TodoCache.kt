package com.hengxin.aioa.ui.todo

import android.content.Context
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.config.JsonFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 待办的本机副本 (#1100): 上次拉到的 pdata 行原文 + rev 落盘, 打开先画它再 since=rev 增量补, 不再每次全量串行拉。
 * 文件里记着服务端与账号, 换了账号或服务端就当没有缓存。只在后台线程调用。
 */
internal object TodoCache {
    private const val FILE = "todos-cache.json"
    private const val K_OWNER = "owner"
    private const val K_REV = "rev"
    private const val K_ROWS = "rows"
    private const val K_ID = "id"

    private fun file(context: Context) = File(context.filesDir, FILE)

    private fun owner(context: Context): String? {
        val server = ConfigStore.load(context)?.server ?: return null
        val name = Auth.load(context)?.name ?: return null
        return "$server|$name"
    }

    fun load(context: Context): Pair<Long, Map<String, JSONObject>>? {
        val me = owner(context) ?: return null
        val o = JsonFile.read(file(context))?.takeIf { it.optString(K_OWNER) == me } ?: return null
        val a = o.optJSONArray(K_ROWS) ?: return null
        val rows = (0 until a.length()).mapNotNull { a.optJSONObject(it) }.associateBy { it.optString(K_ID) }
        return o.optLong(K_REV) to rows
    }

    fun save(context: Context, rev: Long, rows: Collection<JSONObject>) {
        val me = owner(context) ?: return
        runCatching { JsonFile.write(file(context), JSONObject().put(K_OWNER, me).put(K_REV, rev).put(K_ROWS, JSONArray(rows))) }
    }

    fun clear(context: Context) {
        file(context).delete()
    }
}
