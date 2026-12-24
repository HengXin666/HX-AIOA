package com.hengxin.aioa.proto

/** 切点 ui.link.open (#1211): App 里点任何链接都先过这张判定; 默认 core: 实现是 [LinkRoute.of] 加内置浏览器。 */
const val POINT_LINK_OPEN = "ui.link.open"

/** 一个链接去哪: 网页进内置浏览器, mailto / tel 这类不是网页的交给系统, 认不出的不开。 */
sealed interface LinkRoute {
    data class InApp(val url: String) : LinkRoute
    data class System(val url: String) : LinkRoute
    data object None : LinkRoute

    companion object {
        private val WEB = setOf("http", "https")
        private val SCHEME = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*):")
        private val BARE_SCHEMES = setOf("mailto", "tel", "sms", "geo", "market", "intent")
        private val HOST = Regex("^[\\w-]+(\\.[\\w-]+)+(:\\d+)?([/?#].*)?$")

        // 不写协议也认成链接的开头 (群里最常见的是 github)
        private val BARE_STARTS = listOf("www.", "github.com/", "gist.github.com/")
        private const val TRAIL = ".,;:!?'\""

        /** [raw] 判成去向; 网页补全成 https://。 */
        fun of(raw: String?): LinkRoute {
            val s = raw?.trim().orEmpty()
            if (s.isEmpty()) return None
            if (s.startsWith("//")) return InApp("https:$s")
            val scheme = SCHEME.find(s)?.groupValues?.get(1)?.lowercase()
            if (scheme != null && (s.startsWith("$scheme://", ignoreCase = true) || scheme in BARE_SCHEMES)) {
                return if (scheme in WEB) InApp(s) else System(s)
            }
            return if (HOST.matches(s)) InApp("https://$s") else None
        }

        /**
         * 正文 [src] 第 [i] 个字符起是不是一个裸链接, 是就返回链接原文 (含 http(s):// / www. / github.com/ 开头)。
         * 前一个字符是字母数字或 . / @ 时不算 (邮箱, 路径中间); 到空白, 中文, 全角标点, 括号或尖括号为止, 末尾的英文标点不算。
         */
        fun bareAt(src: String, i: Int): String? {
            if (i > 0 && src[i - 1].let { it.isLetterOrDigit() && it.code < CJK_FROM || it == '.' || it == '/' || it == '@' }) return null
            val head = when {
                src.startsWith("https://", i, ignoreCase = true) -> "https://".length
                src.startsWith("http://", i, ignoreCase = true) -> "http://".length
                else -> BARE_STARTS.firstOrNull { src.startsWith(it, i, ignoreCase = true) }?.length ?: return null
            }
            var end = i + head
            while (end < src.length && !stops(src[end])) end++
            while (end > i + head && src[end - 1] in TRAIL) end--
            if (end == i + head) return null
            val text = src.substring(i, end)
            return text.takeIf { of(it) is InApp }
        }

        private const val CJK_FROM = 0x2E80

        private fun stops(c: Char): Boolean = c.isWhitespace() || c in "<>()[]{}\"`" || c.code >= CJK_FROM
    }
}
