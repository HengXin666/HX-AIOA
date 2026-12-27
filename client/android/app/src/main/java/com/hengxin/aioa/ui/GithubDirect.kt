package com.hengxin.aioa.ui

import android.content.Context
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.routeOrder
import com.hengxin.aioa.net.ApiCache
import com.hengxin.aioa.net.Net
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.overview.overviewToken
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

// GitHub 直连 (#1354, 安卓走势 / 每日 #2074; 同 Web core/gh-direct.ts 口径): 只读的 GitHub 数据先试 hxoad 的 /v1/github/*
// (总览同一把只读令牌, 每台设备每天换一次), 回应与 Hub 同形; 所有主机都回 404 (还没这组接口) 6 小时内不再试,
// 其他失败或超时 (4 秒) 换下一台, 都不行读 Hub 的低频快照 (ApiCache, 带 ETag), 页面不会空。
private const val PREFS = "gh-direct"
private const val KEY_MISS = "miss"
private const val KEY_LAST = "last"
private const val HTTP_NOT_FOUND = 404
private const val HUB_PREFIX = ApiPaths.API_V1 + "/github"
private val DIRECT_READS = setOf("repos", "daily", "trend", "activity")
private const val REPO_DEPTH = 4

/** 协议 githubDirectPath: Hub 路径 (无前导 /) 换成 hxoad 路径; 不在直连范围的 (写操作, 额度, 历史, 分支) 返回 null。 */
fun githubDirectPath(hubPath: String): String? {
    if (!hubPath.startsWith("$HUB_PREFIX/")) return null
    val rest = hubPath.substring(HUB_PREFIX.length)
    val seg = rest.drop(1).split('/', '?').first()
    if (seg !in DIRECT_READS) return null
    // 仓库下的子资源 (如历史) 不直连, 只直连 repos 与 repos/{owner}/{name}
    if (seg == "repos" && rest.substringBefore('?').split('/').size > REPO_DEPTH) return null
    return Constants.GITHUB_DIRECT_PREFIX + rest
}

/** 直连一次 (后台线程调用): 拿到就返回回应, 没主机 / 都不行 / 近期 404 过返回 null, 由调用方读 Hub。 */
fun githubDirect(context: Context, hubPath: String, query: Map<String, String>): JSONObject? {
    val sub = githubDirectPath(hubPath) ?: return null
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val now = System.currentTimeMillis()
    if (prefs.getLong(KEY_MISS, 0L) > now) return null
    val tok = runCatching { overviewToken(context) }.getOrNull() ?: return null
    if (tok.hosts.isEmpty()) return null
    val client = Net.base.newBuilder().callTimeout(Constants.GITHUB_DIRECT_TIMEOUT_MS, TimeUnit.MILLISECONDS).build()
    var miss = 0
    for (h in routeOrder(tok.hosts, prefs.getString(KEY_LAST, null))) {
        val hit = runCatching {
            val url = (h.base + sub).toHttpUrl().newBuilder().apply { query.forEach { (k, v) -> addQueryParameter(k, v) } }.build()
            val req = Request.Builder().url(url).header("Authorization", "Bearer ${tok.token}").build()
            client.newCall(req).execute().use { res ->
                if (res.code == HTTP_NOT_FOUND) { miss += 1; null } else if (!res.isSuccessful) null else JSONObject(res.body?.string().orEmpty())
            }
        }.getOrNull() // 这台连不上或超时, 换下一台
        if (hit != null) {
            prefs.edit().putString(KEY_LAST, h.conn).apply()
            return hit
        }
    }
    if (miss == tok.hosts.size) prefs.edit().putLong(KEY_MISS, now + Constants.GITHUB_DIRECT_MISS_MS).apply()
    return null
}

/**
 * 换掉 ApiCache.get 用 (后台线程调用), 只读 GitHub 数据: 有缓存先回调一次 (fromCache = true), 再先直连后 Hub,
 * 内容变了才再回调; 返回错误信息, 成功为 null。直连拿到的同样写进这份磁盘缓存, 下次打开先画它。
 */
suspend fun ghGet(
    context: Context,
    name: String,
    segments: List<String>,
    query: Map<String, String> = emptyMap(),
    onBody: suspend (body: JSONObject, fromCache: Boolean) -> Unit,
): String? {
    val cached = ApiCache.read(context, name)
    cached?.let { onBody(it, true) }
    githubDirect(context, segments.joinToString("/"), query)?.let { body ->
        if (cached?.toString() != body.toString()) {
            ApiCache.write(context, name, body)
            onBody(body, false)
        }
        return null
    }
    val fresh = ApiCache.refresh(context, name, segments, query)
    if (fresh.changed && fresh.body != null) onBody(fresh.body, false)
    return fresh.error
}
