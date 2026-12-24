package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.chat.Avatars
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * 云 Agent 账号的自选头像 (#747, 切点 ui.agent.face 的 core:, 同 Web cloudagent/Avatar.tsx): 账号设置 caFaces = { 账号 id: 头像 id },
 * 服务端原样保存, settings 帧同步各端; 没设回到看板娘。
 */
object CaFaces {
    const val SETTING = "caFaces"
    private const val PATH = ApiPaths.PATH_SETTINGS
    val map = mutableStateMapOf<String, String>()
    private var loaded = false

    /** 设置全文或 settings 帧: 有这个键才换 (帧里没有它是别的设置改了)。 */
    fun apply(settings: JSONObject) {
        if (!settings.has(SETTING)) return
        val o = settings.optJSONObject(SETTING)
        val next = o?.keys()?.asSequence()?.mapNotNull { k -> o.optString(k).takeIf { it.isNotEmpty() }?.let { k to it } }?.toMap().orEmpty()
        map.keys.filter { it !in next }.forEach { map.remove(it) }
        next.forEach { (k, v) -> if (map[k] != v) map[k] = v }
    }

    suspend fun ensure(context: Context) {
        if (loaded) return
        loaded = true
        withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(PATH)) }.body?.optJSONObject("settings")?.let(::apply)
    }

    /** 换或清掉 (photo 为 null 回到看板娘), 写回账号设置; 失败返回原因。 */
    suspend fun set(context: Context, accountId: String, photo: String?): String? {
        val next = map.toMap() - accountId + (photo?.let { mapOf(accountId to it) } ?: emptyMap())
        val body = JSONObject().put(SETTING, JSONObject(next))
        val r = withContext(Dispatchers.IO) { Api.call(context, "PATCH", listOf(PATH), body) }
        if (r.body == null) return r.error ?: "保存失败"
        apply(body)
        return null
    }
}

/** 这个账号的自选头像图; 没设或还没下好是 null。 */
@Composable
fun caPhoto(accountId: String): ImageBitmap? {
    val context = LocalContext.current
    LaunchedEffect(Unit) { CaFaces.ensure(context.applicationContext) }
    val id = CaFaces.map[accountId]
    val img by produceState(id?.let { Avatars.cached(it) }, id) { value = id?.let { Avatars.load(context.applicationContext, it) } }
    return img
}
