package com.hengxin.aioa.ui.cloudagent

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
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

// 上游没给类型时按扩展名认图片; Hark 的 /api/files/<会话>/artifact?key=... 文件名藏在 key 里, 路径末段只是 "artifact" (同协议 cloudMediaIsImage)
private val IMAGE_EXT = Regex("\\.(png|jpe?g|gif|webp|avif|bmp|heic|heif)$", RegexOption.IGNORE_CASE)
private val PLACEHOLDER = Regex("^artifact$", RegexOption.IGNORE_CASE)
private const val REF_DEPTH = 2

private fun dec(s: String) = runCatching { URLDecoder.decode(s, "UTF-8") }.getOrDefault(s)

private fun lastSeg(s: String) = s.substringAfterLast('/').let { runCatching { URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.getOrDefault(it) }

private fun param(query: String, key: String): String? =
    query.split('&').firstNotNullOfOrNull { p -> p.split('=', limit = 2).takeIf { it.size == 2 && it[0] == key }?.let { dec(it[1]) } }

/** 引用里的文件名: Hub 代理地址先拆出 ref; 有 key 参数取它的末段, 否则取路径末段。 */
internal fun caRefName(ref: String?, depth: Int = 0): String {
    if (ref.isNullOrEmpty()) return ""
    val bare = ref.substringBefore('#')
    val query = bare.substringAfter('?', "")
    if (depth < REF_DEPTH) param(query, "ref")?.let { return caRefName(it, depth + 1) }
    val path = bare.substringBefore('?').let { if ("://" in it) it.substringAfter("://").substringAfter('/', "") else it }
    return param(query, "key")?.let(::lastSeg)?.ifEmpty { null } ?: lastSeg(path)
}

/** 显示名: 上游给的名字 (name / filename) 都是占位 ("artifact") 或没给时, 用引用里的文件名 (refs 按优先级排)。 */
internal fun caMediaName(names: List<String?>, refs: List<String>): String? {
    val real = { n: String? -> !n.isNullOrEmpty() && !PLACEHOLDER.matches(n) }
    return names.firstOrNull(real) ?: refs.map { caRefName(it) }.firstOrNull(real) ?: names.firstOrNull { !it.isNullOrEmpty() }
}

/** 是不是图片: kind 说是, 类型是 image 开头, 或名字 / 引用带图片扩展名, 任一成立就算。 */
internal fun caIsImage(kind: String?, mime: String?, names: List<String>): Boolean =
    kind == "image" || mime?.startsWith("image/", ignoreCase = true) == true ||
        names.any { IMAGE_EXT.containsMatchIn(it.substringBefore('?')) || IMAGE_EXT.containsMatchIn(caRefName(it)) }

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
        val refs = REF_KEYS.map { m.optString(it).trim() }.filter { it.isNotEmpty() }
        val links = refs.mapNotNull { link(it, at) }
        val proxy = links.firstNotNullOfOrNull { it.proxy }
        val acc = at?.accountId
        val url = links.firstNotNullOfOrNull { it.direct } ?: if (proxy != null && at != null && acc != null) caMediaProxyUrl(at.gateway, acc, proxy) else null
        val mime = m.str("mime") ?: m.str("mimeType")
        // 名字优先取 Hark 路径 (path) 里的, 签名 / 下载地址的末段常是 download 之类
        val name = caMediaName(listOf(m.str("name"), m.str("filename")), refs.sortedByDescending { it == m.optString("path").trim() })
        val size = (if (m.has("size")) m.optLong("size") else if (m.has("sizeBytes")) m.optLong("sizeBytes") else null)?.takeIf { it >= 0 }
        val image = caIsImage(m.optString("kind"), mime, listOfNotNull(name) + refs)
        if (url == null && name == null) null else CaMedia(if (image) "image" else "file", name, url, mime, size)
    }
}
