package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals

/** 链接去向与裸链接识别 (#1211): 网页一律进内置浏览器, 中文紧跟时点得准。 */
class LinkRouteTest {
    @Test
    fun webLinksOpenInApp() {
        val cases = mapOf(
            "https://github.com/HengXin666/HX-AIOA/issues/1211" to LinkRoute.InApp("https://github.com/HengXin666/HX-AIOA/issues/1211"),
            "HTTP://example.com" to LinkRoute.InApp("HTTP://example.com"),
            " github.com/a/b " to LinkRoute.InApp("https://github.com/a/b"),
            "www.bilibili.com/video/x?p=2" to LinkRoute.InApp("https://www.bilibili.com/video/x?p=2"),
            "//cdn.example.com/x.png" to LinkRoute.InApp("https://cdn.example.com/x.png"),
            "localhost.dev:8080/x" to LinkRoute.InApp("https://localhost.dev:8080/x"),
        )
        cases.forEach { (raw, want) -> assertEquals(want, LinkRoute.of(raw), raw) }
    }

    @Test
    fun nonWebGoesToSystemOrNowhere() {
        assertEquals(LinkRoute.System("mailto:a@b.com"), LinkRoute.of("mailto:a@b.com"))
        assertEquals(LinkRoute.System("tel:10086"), LinkRoute.of("tel:10086"))
        assertEquals(LinkRoute.System("weixin://dl/chat"), LinkRoute.of("weixin://dl/chat"))
        assertEquals(LinkRoute.None, LinkRoute.of(""))
        assertEquals(LinkRoute.None, LinkRoute.of(null))
        assertEquals(LinkRoute.None, LinkRoute.of("/relative/path"))
        assertEquals(LinkRoute.None, LinkRoute.of("看一下"))
    }

    @Test
    fun bareLinkStopsAtChineseAndPunctuation() {
        fun bare(s: String) = s.indices.firstNotNullOfOrNull { LinkRoute.bareAt(s, it) }
        assertEquals("https://github.com/a/b", bare("https://github.com/a/b，看一下"))
        assertEquals("https://github.com/a/b", bare("看https://github.com/a/b看一下"))
        assertEquals("https://github.com/a/b", bare("见 https://github.com/a/b."))
        assertEquals("https://github.com/a/b", bare("(https://github.com/a/b)"))
        assertEquals("github.com/a/b", bare("仓库在 github.com/a/b 里"))
        assertEquals("www.example.com", bare("去 www.example.com!"))
        assertEquals("https://x.com/a?q=1#h", bare("https://x.com/a?q=1#h、下一句"))
        assertEquals(null, bare("me@github.com/x"))
        assertEquals(null, bare("api.github.com/x"))
        assertEquals(null, bare("https://"))
        assertEquals(null, bare("纯文字没有链接"))
    }
}
