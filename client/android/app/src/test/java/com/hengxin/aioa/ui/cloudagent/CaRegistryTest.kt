package com.hengxin.aioa.ui.cloudagent

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// #1737 P1: 同协议 caRegistryDecide / parseCaRegistry (server/test/cloud-agent-registry.test.ts 同样几条)
class CaRegistryTest {
    private val day = 86_400_000L
    private val now = 10 * day
    private fun cached(at: Long, ttl: Long = 86_400) = CaRegistry.Cached("r1", ttl, at, emptyList())

    @Test
    fun 没缓存取_24_小时内命中_过期验() {
        assertEquals(CaRegistry.Decision.FETCH, CaRegistry.decide("u1", null, now))
        assertEquals(CaRegistry.Decision.FETCH, CaRegistry.decide(null, cached(now), now))
        assertEquals(CaRegistry.Decision.HIT, CaRegistry.decide("u1", cached(now - day + 1), now))
        assertEquals(CaRegistry.Decision.REVALIDATE, CaRegistry.decide("u1", cached(now - day), now))
        assertEquals(CaRegistry.Decision.REVALIDATE, CaRegistry.decide("u1", cached(now + 60_000), now))
        assertEquals(CaRegistry.Decision.REVALIDATE, CaRegistry.decide("u1", cached(now - 120_000, ttl = 60), now))
    }

    @Test
    fun 解析只收自己的接入_没_rev_当没缓存() {
        assertNull(CaRegistry.parse(JSONObject("""{"gateways":[]}"""), now))
        val c = CaRegistry.parse(JSONObject("""{"rev":"r","gateways":[{"id":"g","base":"https://x","role":"owner","notify":true},{"id":"h","base":"https://x","role":"boss"}]}"""), now)!!
        assertEquals(listOf("g"), c.gateways.map { it.id })
        assertEquals("g", c.gateways[0].name)
        assertEquals(true, c.gateways[0].notify)
        assertEquals(86_400L, c.ttl)
    }
}
