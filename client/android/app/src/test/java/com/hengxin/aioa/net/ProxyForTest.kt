package com.hengxin.aioa.net

import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.AppConfig
import java.net.InetSocketAddress
import java.net.Proxy
import kotlin.test.Test
import kotlin.test.assertEquals

// #2268: 走不走代理只看保存的配置与内核, 不看登录态; 掉登录后登录请求照样能走代理
class ProxyForTest {
    private val saved = AppConfig(server = "https://oa.example.com", subscription = "https://sub.example.com/x", proxyLink = true)
    private val socks = Proxy(Proxy.Type.SOCKS, InetSocketAddress(Constants.LOOPBACK, Constants.PROXY_PORT))

    @Test
    fun 有订阅且内核在听_走本机SOCKS() {
        assertEquals(socks, proxyFor(saved, forLink = false) { true })
        assertEquals(socks, proxyFor(saved, forLink = true) { true })
    }

    @Test
    fun 没保存配置或没订阅_直连() {
        assertEquals(Proxy.NO_PROXY, proxyFor(null, forLink = false) { true })
        assertEquals(Proxy.NO_PROXY, proxyFor(saved.copy(subscription = ""), forLink = false) { true })
    }

    @Test
    fun 长连接不走代理时只有长连接直连() {
        val noLink = saved.copy(proxyLink = false)
        assertEquals(Proxy.NO_PROXY, proxyFor(noLink, forLink = true) { true })
        assertEquals(socks, proxyFor(noLink, forLink = false) { true })
    }

    @Test
    fun 不用代理时不去探本机端口() {
        proxyFor(null, forLink = false) { error("不该探端口") }
        proxyFor(saved.copy(proxyLink = false), forLink = true) { error("不该探端口") }
    }

    @Test
    fun 内核没在听_直连() {
        assertEquals(Proxy.NO_PROXY, proxyFor(saved, forLink = false) { false })
    }
}
