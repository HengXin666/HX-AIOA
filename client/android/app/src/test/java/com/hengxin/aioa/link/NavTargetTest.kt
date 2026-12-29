package com.hengxin.aioa.link

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 跳转目标 (提醒直达): JSON 与 Web 地址两种写法, 与 Web router.parseLoc / 服务端 data.url 同一格式。 */
class NavTargetTest {
    @Test
    fun 解析四种JSON目标() {
        assertEquals(NavTarget.Chat("plugin-x", 12), NavCodec.parse("""{"to":"chat","channel":"plugin-x","seq":12}"""))
        assertEquals(NavTarget.Chat("g1"), NavCodec.parse("""{"to":"chat","channel":"g1"}"""))
        assertEquals(NavTarget.Plugin("hengxin666.cloud-agent", listOf("gw", "a 1", "p/2")), NavCodec.parse("""{"to":"plugin","plugin":"hengxin666.cloud-agent","path":["gw","a 1","p/2"]}"""))
        assertEquals(NavTarget.Plugin("p"), NavCodec.parse("""{"to":"plugin","plugin":"p"}"""))
        assertEquals(NavTarget.AgentGui("h1", "s1"), NavCodec.parse("""{"to":"agent-gui","host":"h1","session":"s1"}"""))
        assertEquals(NavTarget.Url("https://x.dev/a"), NavCodec.parse("""{"to":"url","url":"https://x.dev/a"}"""))
    }

    @Test
    fun 认不出或缺字段返回空() {
        assertNull(NavCodec.parse("""{"to":"chat"}"""))
        assertNull(NavCodec.parse("""{"to":"agent-gui","host":"h"}"""))
        assertNull(NavCodec.parse("""{"to":"url","url":"javascript:alert(1)"}"""))
        assertNull(NavCodec.parse("""{"to":"what"}"""))
        assertNull(NavCodec.parse("不是 JSON"))
        assertNull(NavCodec.parseHref("/#/overview"))
        assertNull(NavCodec.parseHref("/#/agent/gui/h"))
        assertNull(NavCodec.parseHref("ftp://x"))
    }

    @Test
    fun 反解Web地址() {
        assertEquals(NavTarget.Chat("self:u1:plugin-a"), NavCodec.parseHref("/#/c/self%3Au1%3Aplugin-a"))
        assertEquals(NavTarget.Chat("g", 7), NavCodec.parseHref("#/chat/g/7"))
        assertEquals(NavTarget.Plugin("hengxin666.cloud-agent", listOf("gw 1", "a+b", "p")), NavCodec.parseHref("/#/plugins/hengxin666.cloud-agent/gw%201/a%2Bb/p"))
        assertEquals(NavTarget.Plugin("todo"), NavCodec.parseHref("/#/plugins/todo"))
        assertEquals(NavTarget.AgentGui("host", "sid"), NavCodec.parseHref("/#/agent/gui/host/sid"))
        assertEquals(NavTarget.Url("https://a.b/c"), NavCodec.parseHref("https://a.b/c"))
    }

    @Test
    fun 资源页目标() {
        // 铃铛的主机离线 / 磁盘提醒 (协议 nav.ts 的 res): #/res/hosts/<探针名>[/disk]
        assertEquals(NavTarget.Res(listOf("hosts", "nas-home")), NavCodec.parseHref("/#/res/hosts/nas-home"))
        assertEquals(NavTarget.Res(listOf("hosts", "db main", "disk")), NavCodec.parseHref("#/res/hosts/db%20main/disk"))
        assertEquals(NavTarget.Res(listOf("hosts", "x")), NavCodec.parse("""{"to":"res","path":["hosts","x"]}"""))
        assertNull(NavCodec.parseHref("/#/res"))
        assertNull(NavCodec.parse("""{"to":"res","path":[]}"""))
        assertNull(NavCodec.parse("""{"to":"res","path":["a","b","c","d","e","f","g","h","i"]}"""))
        assertNull(NavCodec.parse("""{"to":"res"}"""))
        val t = NavTarget.Res(listOf("hosts", "a/b", "disk"))
        assertEquals(t, NavCodec.parse(NavCodec.toJson(t)))
        assertEquals(t, NavCodec.parseHref(NavCodec.toHref(t)))
        assertEquals("/#/res/hosts/a%2Fb/disk", NavCodec.toHref(t))
    }

    @Test
    fun 写出再读回一致() {
        val all = listOf(NavTarget.Chat("a:b", 3), NavTarget.Plugin("p.q", listOf("x y", "中文", "a/b")), NavTarget.AgentGui("h", "s 1"), NavTarget.Url("https://a.b/?q=1"))
        all.forEach { t ->
            assertEquals(t, NavCodec.parse(NavCodec.toJson(t)))
            assertEquals(t, NavCodec.parseHref(NavCodec.toHref(t)))
        }
        // 与 Web encodeURIComponent 一致: 空格是 %20, 斜杠编码
        assertEquals("/#/plugins/p/a%20b/c%2Fd", NavCodec.toHref(NavTarget.Plugin("p", listOf("a b", "c/d"))))
    }

    @Test
    fun open优先_没有再用站内url() {
        assertEquals(NavTarget.Chat("x"), NavCodec.of("""{"to":"chat","channel":"x"}""", "/#/c/y"))
        assertEquals(NavTarget.Chat("y"), NavCodec.of(null, "/#/c/y"))
        // 气泡 "打开" 不给普通网页链接
        assertNull(NavCodec.inApp(null, "https://a.b"))
        assertEquals(NavTarget.Url("https://a.b"), NavCodec.inApp("""{"to":"url","url":"https://a.b"}""", null))
    }

    @Test
    fun 插件path处理器没就绪先挂着() {
        val got = mutableListOf<List<String>>()
        NavRouter.deliver("t.plugin", listOf("a", "b"))
        val off = registerNavHandler("t.plugin") { got += it }
        assertEquals(listOf(listOf("a", "b")), got)
        NavRouter.deliver("t.plugin", listOf("c"))
        assertEquals(2, got.size)
        off()
        NavRouter.deliver("t.plugin", listOf("d"))
        assertEquals(2, got.size)
        NavRouter.drop("t.plugin")
    }
}
