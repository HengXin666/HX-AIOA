package com.hengxin.aioa.ui.cloudagent

import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 额度队列失败不放大 (#1637, 对照 Web quota-miss.check.ts): 部署窗口里服务先回 503, 之后恢复。 */
class CaQuotaMissTest {
    private var clock = 1_800_000_000_000L
    private var down = false
    private var calls = 0
    private val ids = List(20) { "acc-$it" }
    private fun quota(id: String) = CaQuotaAccount(id, "", emptyList(), null)
    private fun queue(initial: Map<String, CaQuotaEntry> = emptyMap(), bad: (String) -> Exception? = { null }) =
        CaQuotaQueue({ id ->
            calls++
            if (down) throw CloudAgentApi.CaError("服务正在更新, 请稍后重试", 503)
            bad(id)?.let { throw it }
            quota(id)
        }, now = { clock }, initial = initial)

    @Test
    fun 部署窗口一次失败不扫完整批_也不按账号缓存() = runBlocking<Unit> {
        val gw = "gw-deploy"
        down = true
        val q = queue(CaQuotaQueue.restore(gw))
        q.sweep(ids)
        println("部署窗口一轮: 发出 $calls 个请求, 缓存进程内 ${q.entries.count { it.value.at > 0L }} 个失败")
        assertTrue(calls <= CA_QUOTA_CONCURRENCY, "整批失败后这一轮停下, 最多并发数个请求 (实际 $calls 个)")
        CaQuotaQueue.keep(gw, q)
        assertEquals(0, CaQuotaQueue.restore(gw).size, "失败不进共用缓存")
        assertTrue(ids.all { q.entries[it]?.q == null }, "没读到过的账号界面上是取不到")

        // 服务恢复, 原有定时下一次到点: 全部账号照常重取, 拿到读数, 不新增轮询
        down = false
        clock += CA_QUOTA_POLL_MS
        calls = 0
        q.sweep(ids)
        println("恢复后下一次到点: 发出 $calls 个请求, 拿到 ${ids.count { q.entries[it]?.q != null }} / ${ids.size}")
        assertTrue(ids.all { q.entries[it]?.q != null }, "恢复后下一次到点全部拿到读数")
        assertEquals(ids.size, calls, "恢复后请求数同正常")
        CaQuotaQueue.keep(gw, q)
        assertTrue(ids.all { CaQuotaQueue.restore(gw)[it]?.q != null }, "别的界面读共用缓存也是读数")
    }

    @Test
    fun 有上次读数时单个失败沿用读数_时刻不变() = runBlocking<Unit> {
        val before = CaQuotaEntry(clock, quota("a"))
        val q = queue(mapOf("a" to before))
        clock += 60_000
        down = true
        q.fetchOne("a")
        assertEquals(before, q.entries["a"], "单个失败沿用上次读数和时刻")
    }

    @Test
    fun 网关回账号自己的错照旧按账号缓存() = runBlocking<Unit> {
        val q = queue { id -> if (id == "x") CloudAgentApi.CaError("云端接口返回 403", 403) else null }
        q.sweep(listOf("x", "y"))
        assertNull(q.entries["x"]!!.q)
        assertEquals(clock, q.entries["x"]!!.at)
        assertNotNull(q.entries["y"]!!.q)
        // 网关回 5xx 且带 cloud_agent 码: 是这个账号的错, 照旧缓存
        val g = queue { CloudAgentApi.CaError("云端接口返回 403", 502, "cloud_agent") }
        g.fetchOne("z")
        assertNull(g.entries["z"]!!.q)
        assertEquals(clock, g.entries["z"]!!.at)
    }
}
