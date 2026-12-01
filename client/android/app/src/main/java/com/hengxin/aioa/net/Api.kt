package com.hengxin.aioa.net

import android.content.Context
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/** 一次 REST 调用的结果: 成功时 body 非空, 失败时 error 是给人看的原因。 */
class ApiReply(val body: JSONObject?, val error: String?, val code: Int = 0, val apiCode: String? = null, val etag: String? = null) {
    /** 带了 If-None-Match 且没变 (304): body 与 error 都是 null。 */
    val notModified: Boolean get() = code == HTTP_NOT_MODIFIED
    /** 失败的分类; 成功时为 null。 */
    val kind: ErrKind? get() = if (error == null) null else if (code > 0) ErrKind.of(code) else ErrKind.guess(error)
}

private const val HTTP_NOT_MODIFIED = 304

/** 带 token 调服务端 REST 接口, 失败时带回服务端的中文报错。只能在后台线程调用。 */
object Api {
    private const val JSON_TYPE = "application/json"
    private val BODY_METHODS = setOf("POST", "PUT", "PATCH")
    const val HEADER_IF_NONE_MATCH = "If-None-Match"
    private const val HEADER_ETAG = "ETag"

    fun call(
        context: Context,
        method: String,
        segments: List<String>,
        body: JSONObject? = null,
        query: Map<String, String> = emptyMap(),
        headers: Map<String, String> = emptyMap(),
    ): ApiReply {
        val config = ConfigStore.load(context) ?: return ApiReply(null, "还没有配置服务端")
        val b = runCatching { config.server.toHttpUrl().newBuilder() }.getOrNull() ?: return ApiReply(null, "服务端地址无效")
        segments.forEachIndexed { i, s -> if (i == 0) b.addPathSegments(s) else b.addPathSegment(s) }
        query.forEach { (k, v) -> b.addQueryParameter(k, v) }
        // POST / PUT / PATCH 必须带请求体, 没给就发 {}; 否则 OkHttp 直接抛异常 (重新接入曾因此闪退)
        val payload = body ?: if (method in BODY_METHODS) JSONObject() else null
        val req = runCatching {
            Request.Builder().url(b.build())
                .header("Authorization", "Bearer ${Auth.bearer(context, config)}")
                .apply { headers.forEach { (k, v) -> header(k, v) } }
                .method(method, payload?.toString()?.toRequestBody(JSON_TYPE.toMediaType()))
                .build()
        }.getOrElse { return ApiReply(null, "请求无效: ${it.message}") }
        return runCatching {
            Net.client(context).newCall(req).execute().use { res ->
                val json = runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrNull()
                if (res.code == HTTP_NOT_MODIFIED) ApiReply(null, null, res.code)
                else if (res.isSuccessful) ApiReply(json ?: JSONObject(), null, etag = res.header(HEADER_ETAG))
                else ApiReply(null, json?.optString("error")?.ifEmpty { null } ?: "请求失败 (HTTP ${res.code})", res.code, json?.optString("code")?.ifEmpty { null })
            }
        }.getOrElse { ApiReply(null, ErrKind.describe(it)) }
    }
}
