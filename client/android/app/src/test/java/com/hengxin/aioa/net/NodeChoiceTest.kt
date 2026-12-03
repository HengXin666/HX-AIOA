package com.hengxin.aioa.net

import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class NodeChoiceTest {
    private val nodes = listOf(
        NodeInfo("vless-a", "Vless", 120),
        NodeInfo("hy-slow", "Hysteria2", 300),
        NodeInfo("hy-fast", "Hysteria2", 90),
        NodeInfo("vless-b", "Vless", 0),
    )

    // 假上游: 记下碰过哪些节点, 以及同一时刻有几个测速会话
    private class Upstream(private val alive: Map<String, Int>, private val holdMs: Long = 0) : (String) -> Int? {
        val touched: MutableList<String> = Collections.synchronizedList(mutableListOf())
        private val open = AtomicInteger()
        val maxOpen = AtomicInteger()

        override fun invoke(name: String): Int? {
            maxOpen.accumulateAndGet(open.incrementAndGet(), ::maxOf)
            touched += name
            if (holdMs > 0) Thread.sleep(holdMs)
            open.decrementAndGet()
            return alive[name]
        }
    }

    @Test
    fun currentAliveTouchesOnlyCurrent() {
        val up = Upstream(nodes.associate { it.name to 50 })
        val pick = NodeChoice.pick("vless-a", nodes, up)
        assertEquals(NodePick("vless-a", 50, 1, switched = false), pick)
        assertEquals(listOf("vless-a"), up.touched)
    }

    @Test
    fun currentDeadTriesQuicFirstOneByOneAndStopsAtFirstAlive() {
        val up = Upstream(mapOf("hy-slow" to 300, "vless-a" to 100))
        val pick = NodeChoice.pick("vless-b", nodes, up)
        assertEquals(NodePick("hy-slow", 300, 3, switched = true), pick)
        assertEquals(listOf("vless-b", "hy-fast", "hy-slow"), up.touched)
    }

    @Test
    fun noneAliveTouchesEachNodeOnce() {
        val up = Upstream(emptyMap())
        assertNull(NodeChoice.pick("vless-a", nodes, up))
        assertEquals(nodes.size, up.touched.size)
        assertEquals(nodes.size, up.touched.toSet().size)
    }

    @Test
    fun concurrentCallersNeverOpenTwoProbesAtOnce() {
        val up = Upstream(mapOf("vless-b" to 80), holdMs = 2)
        val callers = 8
        val pool = Executors.newFixedThreadPool(callers)
        val go = CountDownLatch(1)
        val picks = Collections.synchronizedList(mutableListOf<NodePick?>())
        repeat(callers) { pool.execute { go.await(); picks += NodeChoice.pick("vless-a", nodes, up) } }
        go.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(30, TimeUnit.SECONDS))
        assertEquals(1, up.maxOpen.get())
        assertTrue(picks.all { it?.node == "vless-b" })
    }
}
