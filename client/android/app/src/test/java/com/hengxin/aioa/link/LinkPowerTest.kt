package com.hengxin.aioa.link

import com.hengxin.aioa.Constants
import org.junit.Test
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LinkPowerTest {
    private val bools = listOf(false, true)

    // 每种模式 x 省电 x 充电 x 亮屏 x 深睡 x 兜底 x 界面绑定
    private val all: List<PowerState> = PowerMode.entries.flatMap { mode ->
        bools.flatMap { saver ->
            bools.flatMap { charging ->
                bools.flatMap { screen ->
                    bools.flatMap { doze ->
                        bools.flatMap { fb -> bools.map { ui -> PowerState(mode, saver, charging, screen, doze, fb, ui) } }
                    }
                }
            }
        }
    }

    private fun expected(s: PowerState): PowerTier = when {
        s.charging -> PowerTier.CHARGING
        s.mode == PowerMode.OFF -> PowerTier.NORMAL
        s.mode == PowerMode.ALWAYS || (s.saver && !s.screenOn) -> PowerTier.SAVER
        !s.screenOn && s.dozing -> PowerTier.IDLE
        else -> PowerTier.NORMAL
    }

    @Test fun everyCombinationLandsOnItsTier() {
        assertEquals(PowerMode.entries.size * 64, all.size)
        all.forEach { assertEquals(expected(it), LinkPower.tier(it), it.toString()) }
    }

    // 手机正常用着 (亮屏, 没开系统省电) 时自动档和今天完全一样, 推送不变慢
    @Test fun autoInNormalUseKeepsTodaysValues() {
        val p = LinkPower.policy(PowerState(PowerMode.AUTO, screenOn = true))
        assertEquals(PowerTier.NORMAL, p.tier)
        assertEquals(Constants.WATCHDOG_INTERVAL_MS, p.watchdogMs)
        assertTrue(p.awakePing)
        assertTrue(p.optimizeOnDrop)
        assertEquals(MaintainOn.ANY_WAKE, p.maintain)
        assertEquals(Constants.RECONNECT_BG_MAX_MS, p.bgBackoffCapMs)
        // 熄屏但还没进深睡也照常
        assertEquals(PowerTier.NORMAL, LinkPower.tier(PowerState(PowerMode.AUTO, screenOn = false, dozing = false)))
    }

    @Test fun offModeNeverSaves() {
        all.filter { it.mode == PowerMode.OFF }.forEach {
            val p = LinkPower.policy(it)
            assertEquals(if (it.charging) PowerTier.CHARGING else PowerTier.NORMAL, p.tier)
            assertEquals(Constants.WATCHDOG_INTERVAL_MS, p.watchdogMs)
            assertTrue(p.awakePing)
        }
    }

    @Test fun chargingWinsOverSaver() {
        assertEquals(PowerTier.CHARGING, LinkPower.tier(PowerState(PowerMode.ALWAYS, saver = true, charging = true, screenOn = false, dozing = true)))
    }

    @Test fun idleTier() {
        val s = PowerState(PowerMode.AUTO, screenOn = false, dozing = true)
        val p = LinkPower.policy(s)
        assertEquals(PowerTier.IDLE, p.tier)
        assertFalse(p.awakePing)
        assertTrue(p.optimizeOnDrop)
        assertEquals(MaintainOn.SCREEN_ON, p.maintain)
        assertEquals(Constants.RECONNECT_SAVE_MAX_MS, p.bgBackoffCapMs)
    }

    @Test fun saverTier() {
        listOf(PowerState(PowerMode.ALWAYS), PowerState(PowerMode.AUTO, saver = true, screenOn = false)).forEach {
            val p = LinkPower.policy(it)
            assertEquals(PowerTier.SAVER, p.tier)
            assertFalse(p.awakePing)
            assertFalse(p.optimizeOnDrop)
            assertEquals(MaintainOn.SCREEN_ON, p.maintain)
            assertEquals(Constants.RECONNECT_SAVE_MAX_MS, p.bgBackoffCapMs)
        }
    }

    // 自动模式下系统省电开着但人在用手机: 不降档, 推送不能因为省电晚到
    @Test fun autoSaverWithScreenOnStaysNormal() {
        assertEquals(PowerTier.NORMAL, LinkPower.tier(PowerState(PowerMode.AUTO, saver = true, screenOn = true)))
    }

    // 看门狗间隔就是断连时推送的最大延迟: 没有兜底通道时深睡不拉长, 省电档最多 10 分钟
    @Test fun watchdogStretchesOnlyWithFallback() {
        val idle = PowerState(PowerMode.AUTO, screenOn = false, dozing = true)
        assertEquals(Constants.WATCHDOG_INTERVAL_MS, LinkPower.policy(idle).watchdogMs)
        assertEquals(Constants.WATCHDOG_IDLE_FALLBACK_MS, LinkPower.policy(idle.copy(fallbackReady = true)).watchdogMs)
        val saver = PowerState(PowerMode.ALWAYS)
        assertEquals(Constants.WATCHDOG_SAVER_MS, LinkPower.policy(saver).watchdogMs)
        assertEquals(Constants.WATCHDOG_SAVER_FALLBACK_MS, LinkPower.policy(saver.copy(fallbackReady = true)).watchdogMs)
        all.filter { !it.fallbackReady }.forEach { assertTrue(LinkPower.policy(it).watchdogMs <= Constants.WATCHDOG_SAVER_MS, it.toString()) }
        all.filter { LinkPower.tier(it) in setOf(PowerTier.NORMAL, PowerTier.CHARGING) }
            .forEach { assertEquals(Constants.WATCHDOG_INTERVAL_MS, LinkPower.policy(it).watchdogMs, it.toString()) }
    }

    // 只有落到这台手机 AIOA 的通道算兜底: 微信与浏览器收到不等于这里收到, 看门狗不能因此拉长
    @Test fun onlyChannelsLandingHereCountAsFallback() {
        val subsets = FallbackChannel.entries.fold(listOf(emptySet<FallbackChannel>())) { acc, c -> acc + acc.map { it + c } }
        assertEquals(1 shl FallbackChannel.entries.size, subsets.size)
        subsets.forEach { assertEquals(FallbackChannel.MIPUSH in it, LinkPower.fallbackReady(it), it.toString()) }
    }

    @Test fun deepSleepStretchFollowsFallbackInput() {
        val idle = PowerState(PowerMode.AUTO, screenOn = false, dozing = true)
        val bound = setOf(FallbackChannel.WXPUSHER, FallbackChannel.WEBPUSH)
        assertEquals(Constants.WATCHDOG_INTERVAL_MS, LinkPower.policy(idle.copy(fallbackReady = LinkPower.fallbackReady(emptySet()))).watchdogMs)
        assertEquals(Constants.WATCHDOG_INTERVAL_MS, LinkPower.policy(idle.copy(fallbackReady = LinkPower.fallbackReady(bound))).watchdogMs)
        assertEquals(Constants.WATCHDOG_IDLE_FALLBACK_MS, LinkPower.policy(idle.copy(fallbackReady = LinkPower.fallbackReady(setOf(FallbackChannel.MIPUSH)))).watchdogMs)
    }

    // 表里是协议 DELIVERY_CHANNELS 去掉长连接 ws 与下次打开 next_open 后的全部通道, 以后服务端下发已就绪通道时按 key 对上
    @Test fun fallbackTableCoversProtocolChannels() {
        val line = File("../../../protocol/src/v1/constants.ts").readLines().first { it.contains("export const DELIVERY_CHANNELS") }
        val channels = Regex("\"([a-z_]+)\"").findAll(line).map { it.groupValues[1] }.toList()
        assertEquals(channels - setOf("ws", "next_open"), FallbackChannel.entries.map { it.key })
    }

    // 界面绑着时那条连接是界面在用的, 任何档位都要保活
    @Test fun boundUiKeepsAwakePing() {
        all.filter { it.uiBound }.forEach { assertTrue(LinkPower.policy(it).awakePing, it.toString()) }
    }

    @Test fun idleCloseNeverTriggersSpeedTest() {
        all.forEach { assertFalse(LinkPower.optimizeOnDrop(LinkPower.policy(it), reclaimed = true), it.toString()) }
        assertTrue(LinkPower.optimizeOnDrop(LinkPower.policy(PowerState()), reclaimed = false))
        assertFalse(LinkPower.optimizeOnDrop(LinkPower.policy(PowerState(PowerMode.ALWAYS)), reclaimed = false))
    }

    @Test fun maintenanceDefersToScreenOn() {
        val idle = LinkPower.policy(PowerState(PowerMode.AUTO, screenOn = false, dozing = true))
        assertFalse(LinkPower.maintainNow(idle, screenOn = false))
        assertTrue(LinkPower.maintainNow(idle, screenOn = true))
        assertTrue(LinkPower.maintainNow(LinkPower.policy(PowerState()), screenOn = false))
    }

    @Test fun modeKeysRoundTrip() {
        PowerMode.entries.forEach { assertEquals(it, PowerMode.of(it.key)) }
        assertEquals(PowerMode.AUTO, PowerMode.of(null))
        assertEquals(PowerMode.AUTO, PowerMode.of("bogus"))
    }

    @Test fun backoffUsesTierCap() {
        val b = LinkPolicy.Backoff { 0.0 }
        var last = 0L
        repeat(20) { last = b.next(background = true, bgCap = Constants.RECONNECT_SAVE_MAX_MS) }
        assertEquals(Constants.RECONNECT_SAVE_MAX_MS, last)
        repeat(3) { last = b.next(background = true) }
        assertEquals(Constants.RECONNECT_BG_MAX_MS, last)
    }
}
