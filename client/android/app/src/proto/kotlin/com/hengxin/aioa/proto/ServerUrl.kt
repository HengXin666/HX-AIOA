package com.hengxin.aioa.proto

import java.net.URI

/** 服务器地址整理: 没写协议补 https://, 去掉末尾斜杠; 不是 http(s) 地址给 null。 */
object ServerUrl {
    const val INVALID = "服务器地址不对, 例如 https://oa.example.com"
    private const val HTTPS = "https://"
    private val SCHEME = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://")
    private val ALLOWED = setOf("http", "https")

    fun normalize(raw: String): String? {
        val s = raw.trim()
        if (s.isEmpty()) return null
        val full = (if (SCHEME.containsMatchIn(s)) s else HTTPS + s).trimEnd('/')
        val uri = runCatching { URI(full) }.getOrNull() ?: return null
        if (uri.scheme?.lowercase() !in ALLOWED || uri.host.isNullOrEmpty()) return null
        return full
    }
}
