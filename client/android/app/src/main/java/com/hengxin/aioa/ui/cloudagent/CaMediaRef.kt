package com.hengxin.aioa.ui.cloudagent

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLEncoder

// 远端事件流里的附件 -> CaMedia (对照协议 plugin-cloud-agent-media.ts 的 cloudMediaLink 与 parseCloudMedia):
// 别处的 http(s) (含签名地址) 原样直链, Hark 内部引用 / 相对路径 / 同 base 的地址改写成 Hub 代理 (以 / 开头, 带 AIOA 凭据取)
data class CaMediaAt(val gateway: String, val base: String?, val accountId: String? = null)

private const val MAX_MEDIA = 20
private const val HTTPS_PORT = 443
private const val HTTP_PORT = 80
private val ABS = Regex("^https?://", RegexOption.IGNORE_CASE)
private val SCHEME = Regex("^[a-z][a-z0-9+.-]*:", RegexOption.IGNORE_CASE)
private val INTERNAL = Regex("^(harkatt|harkfile)://.", RegexOption.IGNORE_CASE)
private val REF_KEYS = listOf("signedUrl", "url", "downloadUrl", "download_url", "path")

private class Link(val direct: String?, val proxy: String?)

private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

/** Hub 代理地址: GET /api/v1/cloud-agent/gateways/{id}/media?accountId=..&ref=.. */
internal fun caMediaProxyUrl(gateway: String, accountId: String, ref: String) =
    "/$CA_PATH/$CA_GATEWAYS/${enc(gateway)}/media?accountId=${enc(accountId)}&ref=${enc(ref)}"

private fun portOf(u: URI) = if (u.port >= 0) u.port else if (u.scheme.equals("https", true)) HTTPS_PORT else HTTP_PORT

/** 同一台云端: 同 scheme / host / 端口, 路径在 base 的前缀下。 */
private fun sameBase(ref: String, base: String?): Boolean {
    if (base == null) return false
    val u = runCatching { URI(ref).normalize() }.getOrNull() ?: return false
    val b = runCatching { URI(base) }.getOrNull() ?: return false
    val prefix = b.path.orEmpty().trimEnd('/')
    val path = u.path.orEmpty()
    return u.scheme.equals(b.scheme, true) && u.host.equals(b.host, true) && portOf(u) == portOf(b) && u.userInfo == null &&
        (prefix.isEmpty() || path == prefix || path.startsWith("$prefix/"))
}

private fun link(ref: String, at: CaMediaAt?): Link? = when {
    ref.isEmpty() || ref.startsWith("//") -> null
    ABS.containsMatchIn(ref) -> if (sameBase(ref, at?.base)) Link(null, ref) else Link(ref, null)
    INTERNAL.containsMatchIn(ref) -> Link(null, ref)
    SCHEME.containsMatchIn(ref) -> null
    else -> Link(null, ref)
}

private fun JSONObject.str(k: String) = optString(k).trim().ifEmpty { null }

/** 上游 media / artifacts 数组 -> CaMedia; 不知道接入或账号时要代理的引用不给地址。 */
internal fun upstreamMedia(a: JSONArray?, at: CaMediaAt?): List<CaMedia> {
    if (a == null) return emptyList()
    return (0 until a.length()).mapNotNull { a.optJSONObject(it) }.take(MAX_MEDIA).mapNotNull { m ->
        val links = REF_KEYS.mapNotNull { link(m.optString(it).trim(), at) }
        val proxy = links.firstNotNullOfOrNull { it.proxy }
        val acc = at?.accountId
        val url = links.firstNotNullOfOrNull { it.direct } ?: if (proxy != null && at != null && acc != null) caMediaProxyUrl(at.gateway, acc, proxy) else null
        val mime = m.str("mime") ?: m.str("mimeType")
        val name = m.str("name") ?: m.str("filename")
        val size = (if (m.has("size")) m.optLong("size") else if (m.has("sizeBytes")) m.optLong("sizeBytes") else null)?.takeIf { it >= 0 }
        val kind = m.optString("kind")
        val image = kind == "image" || (kind != "file" && mime?.startsWith("image/") == true)
        if (url == null && name == null) null else CaMedia(if (image) "image" else "file", name, url, mime, size)
    }
}
