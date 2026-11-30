package com.hengxin.aioa.ui.cloudagent

import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 云 Agent 按账号 (#187): 头像哈希与 Web 一致, 额度按列表顺序两个两个补, 换账号时丢掉旧账号晚到的会话列表。 */
class CloudAgentAccountTest {
    private fun acc(id: String, group: String = "g1", pinned: Boolean = false, at: Long = 0, email: String = "$id@x.com") =
        CaAccount(id, email, "名$id", "idle", group, pinned, at)
    private fun meter(pct: Double, reset: Long = 0) = CaMeter("m", "额度", 0.0, 0.0, "percent", pct, reset)

    @Test
    fun 头像序号与Web的FNV哈希一致() {
        // 期望值由 Web Avatar.tsx 的 hash(s) % 12 在 node 里算出
        assertEquals(1, avatarIndex(""))
        assertEquals(4, avatarIndex("a"))
        assertEquals(9, avatarIndex("acc_123"))
        assertEquals(7, avatarIndex("u-7f3a9c2e"))
        assertEquals(2, avatarIndex("账号一"))
        assertEquals(9, avatarIndex("abcdefghijklmnop"))
    }

    @Test
    fun 列表顺序按分组_置顶在前_再按最近活动() {
        val list = CaAccountList(
            listOf(CaGroup("g2", "B", false), CaGroup("g1", "A", false)),
            listOf(acc("a", "g1", at = 5), acc("b", "g1", pinned = true, at = 1), acc("c", "g2", at = 3), acc("d", "g1", at = 9)),
        )
        assertEquals(listOf("c", "b", "d", "a"), sidebarOrder(list))
    }

    @Test
    fun 搜索匹配邮箱名称id与会话() {
        val a = acc("x1").copy(sessionTitle = "修 Bug")
        assertTrue(matches(a, ""))
        assertTrue(matches(a, "X.COM"))
        assertTrue(matches(a, "bug"))
        assertTrue(!matches(a, "zzz"))
    }

    @Test
    fun 额度取最紧那项_分档与刷新提示() {
        val now = 1_000_000_000L
        val q = CaQuotaAccount("a", "", listOf(meter(30.0), meter(85.0, now + 90 * 60_000L)), null)
        val s = quotaState(q, now)!!
        assertEquals(15, s.remaining)
        assertEquals(QuotaBand.Critical, s.band)
        assertEquals("1.5h", s.hint)
        // 已过重置时间的当满额
        val reset = quotaState(CaQuotaAccount("a", "", listOf(meter(99.0, now - 1)), null), now)!!
        assertEquals(100, reset.remaining)
        assertEquals(QuotaBand.Healthy, reset.band)
        assertEquals(QuotaBand.Unavailable, quotaState(CaQuotaAccount("a", "", listOf(meter(98.0)), null), now)!!.band)
        assertNull(quotaState(CaQuotaAccount("a", "", emptyList(), "上游 403"), now))
    }

    @Test
    fun 额度队列按列表顺序取_同时最多两个_新鲜的跳过() = runBlocking {
        var clock = 10_000_000L
        val started = mutableListOf<String>()
        var running = 0
        var peak = 0
        val queue = CaQuotaQueue({ id ->
            started += id
            running++
            peak = maxOf(peak, running)
            delay(5)
            running--
            CaQuotaAccount(id, "", emptyList(), null)
        }, now = { clock }, initial = mapOf("b" to CaQuotaEntry(clock - 1_000, null)))
        queue.sweep(listOf("a", "b", "c", "d", "e"))
        assertEquals(listOf("a", "c", "d", "e"), started)
        assertTrue(peak <= CA_QUOTA_CONCURRENCY)
        assertEquals(5, queue.entries.size)
        // 过了 5 分钟全部过期, 再扫一遍按顺序重取
        started.clear()
        clock += CA_QUOTA_TTL_MS + 1
        queue.sweep(listOf("e", "a"))
        assertEquals(listOf("e", "a"), started)
    }

    @Test
    fun 取额度失败记为取不到() = runBlocking {
        val queue = CaQuotaQueue({ error("403") })
        queue.fetchOne("a")
        assertTrue(queue.entries.containsKey("a"))
        assertNull(queue.entries["a"]!!.q)
    }

    @Test
    fun 换账号后旧账号的会话列表晚到就丢掉() {
        val projects = listOf(CaProject("p1", "project", "项目"), CaProject("m1", MAIN_KIND, "聊天"))
        // 列表是 A 的, 页面已经换到 B: 不动
        assertNull(sessionFor("gw|A", "gw|B", projects, null))
        // 当前账号的: 没选会话就选聊天对话 (kind main)
        assertEquals("m1", sessionFor("gw|B", "gw|B", projects, null))
        // 当前会话仍有效就不动; 不在列表里 (别的账号的会话) 就换成聊天对话
        assertNull(sessionFor("gw|B", "gw|B", projects, "p1"))
        assertEquals("m1", sessionFor("gw|B", "gw|B", projects, "其他账号的会话"))
        // 没有 main 就取第一个
        assertEquals("p1", sessionFor("gw|B", "gw|B", projects.take(1), null))
    }

    @Test
    fun 默认会话_工作中且最新优先_其次上次看的_再次最近更新() {
        val l = listOf(
            CaProject("m1", MAIN_KIND, "", 100),
            CaProject("p1", "project", "旧活", 50, "working"),
            CaProject("p2", "project", "新活", 300, "working"),
            CaProject("p3", "project", "最近", 400),
        )
        assertEquals("p2", sessionFor("k", "k", l, "m1"))
        val idle = l.map { it.copy(status = null) }
        assertNull(sessionFor("k", "k", idle, "p1"))
        assertEquals("p3", sessionFor("k", "k", idle, null))
        assertEquals("p3", sessionFor("k", "k", idle, "已删掉的"))
    }

    @Test
    fun 会话排序筛选_聊天对话在上_403识别() {
        val l = listOf(CaProject("p1", "project", "Alpha", 10), CaProject("m1", MAIN_KIND, "", 1), CaProject("p2", "project", "beta", 20, "working"))
        assertEquals(listOf("m1", "p2", "p1"), sortProjects(l).map { it.id })
        assertEquals(listOf("p2"), filterProjects(l, "", true).map { it.id })
        assertEquals(listOf("p1"), filterProjects(l, "alp", false).map { it.id })
        assertTrue(isForbidden("Hark API error 403"))
        assertTrue(isForbidden("Hark 拒绝了请求 (403), 多半是这个账号的出口 IP 被拦了"))
        assertTrue(!isForbidden("云端接口返回 404"))
        assertTrue(friendly("Hark API error 403").contains("换一个可用 IP"))
    }

    @Test
    fun 本地消息被服务端确认后去重_回复落定判断() {
        val server = listOf(CaMessage("u1", true, "你好", emptyList(), 1), CaMessage("r1", false, "在", listOf(CaBlock.Md("在")), 2))
        val local = listOf(CaMessage("local-1", true, "你好 ", emptyList(), 3), CaMessage("local-2", true, "再问", emptyList(), 4))
        assertEquals(listOf("u1", "r1", "local-2"), mergeLocal(server, local).map { it.id })
        assertTrue(settled(server, "u1"))
        val busy = server.dropLast(1) + CaMessage("r1", false, "", listOf(CaBlock.Tool("bash", "running", null)), 2)
        assertTrue(!settled(busy, "u1"))
        assertEquals("abc", appendDelta("ab", "abc"))
        assertEquals("abc", appendDelta("ab", "c"))
    }

    @Test
    fun 快照动态按账号归位() {
        val accounts = listOf(acc("a1").copy(botId = "bot-1"))
        val m = liveMap(listOf(CaActivity("bot-1", null, true, "正在搜索", null, null), CaActivity("bot-2", "a2", false, null, "s", "标题")), accounts)
        assertEquals(true, m["a1"]?.busy)
        assertEquals("正在搜索", m["a1"]?.text)
        assertEquals("标题", m["a2"]?.sessionTitle)
    }

    @Test
    fun 逐字事件按账号认_没带账号按botId() {
        // org.json 在 JVM 单测里是桩, 解析本身靠真机验证; 这里只测归属
        val d = CaEvent.Delta("b1", "a1", "m1", "hi", null)
        assertTrue(d.isFor(acc("a1")))
        assertTrue(!d.isFor(acc("a2").copy(botId = "b1")))
        val noAcc = CaEvent.Done("b1", null, "m1")
        assertTrue(noAcc.isFor(acc("a3").copy(botId = "b1")))
        assertTrue(!noAcc.isFor(acc("a3")))
    }

    @Test
    fun 最近的回复先列进行中再补落定的() {
        fun run(id: String, st: String) = CaRun(id, "a", null, id, 0, st, null)
        val r = recentRuns(listOf(run("1", "done"), run("2", RUN_RUNNING), run("3", "error"), run("4", "done")), 3)
        assertEquals(listOf("2", "1", "3"), r.map { it.messageId })
        assertEquals("直连 (没有绑定代理)", proxyText(CaProxy("direct", null, null)))
        assertEquals("socks5 1.2.3.4:1080", proxyText(CaProxy("socks5", "1.2.3.4", 1080)))
    }
}
