package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 主机墙与主机详情的纯逻辑 (#167 探针样式 v3): 与 Web client/web/src/ui/resources/host-model.check.ts 同一组用例, 两端口径一致。 */
class HostWallTest {
    private val now = 1_796_731_200_000L // 2026-12-07 12:00 UTC

    private fun brief(subject: String, pv: Int? = null, reported: Boolean = true, hostname: String? = null, ip: String? = null, os: String? = null, arch: String? = null) =
        HostBrief(subject, hostname, ip, os, arch, pv, reported)

    private val cur = brief("a", PROBE_VERSION, os = "Ubuntu")
    private val stale = brief("b", PROBE_VERSION - 5, os = "Debian")
    private val legacy = brief("c", os = "CentOS")
    private val blank = brief("d", reported = false)

    @Test
    fun probeKinds() {
        assertEquals(HostFace(HostState.ONLINE, ProbeFace(ProbeKind.CURRENT, "v$PROBE_VERSION"), emptyList()), hostFace(cur, true, HostVals(cpu = 20.0, mem = 40.0, disk = 50.0)))
        assertEquals(ProbeFace(ProbeKind.STALE, "v${PROBE_VERSION - 5} 可更新"), hostFace(stale, true, HostVals(cpu = 1.0)).probe)
        assertEquals(ProbeFace(ProbeKind.LEGACY, "旧版探针"), hostFace(legacy, true, HostVals(cpu = 1.0)).probe)
        assertEquals(ProbeFace(ProbeKind.UNKNOWN, "-"), hostFace(blank, true, HostVals()).probe)
        assertEquals(HostState.EMPTY, hostFace(cur, true, HostVals()).state)
        // 报过主机信息就算 reported
        assertTrue(HostBrief("x", os = "Alpine").reported)
        assertEquals(false, HostBrief("x").reported)
    }

    @Test
    fun alertsOnlyFromLatestOnlineReadings() {
        val off = hostFace(stale, false, HostVals(disk = 92.4))
        assertEquals(HostState.OFFLINE, off.state)
        assertEquals(emptyList(), off.alerts)
        val hot = hostFace(cur, true, HostVals(cpu = 91.5, mem = 74.3, disk = 96.8))
        // 红的在前, 同档按读数从高到低
        assertEquals(listOf(HostAlert(AlertField.DISK, 96.8, true), HostAlert(AlertField.CPU, 91.5, true)), hot.alerts)
        assertEquals(listOf("磁盘 96.8%", "CPU 91.5%"), hot.alerts.map(::alertText))
        assertTrue(hot.hot)
        val warm = hostFace(cur, true, HostVals(cpu = 10.0, mem = 85.0, disk = 80.0))
        assertEquals(listOf(HostAlert(AlertField.MEM, 85.0, false), HostAlert(AlertField.DISK, 80.0, false)), warm.alerts)
        assertEquals(false, warm.hot)
        // 温度只有一档: 85°C 起红; 黄色告警排在红色之后
        assertEquals(listOf(HostAlert(AlertField.CPU, 82.0, false)), alertsOf(HostVals(cpu = 82.0, temp = 84.9)))
        assertEquals(listOf(HostAlert(AlertField.TEMP, 88.0, true), HostAlert(AlertField.CPU, 82.0, false)), alertsOf(HostVals(cpu = 82.0, temp = 88.0)))
        assertEquals("温度 88.0°C", alertText(HostAlert(AlertField.TEMP, 88.0, true)))
        assertEquals(emptyList(), alertsOf(HostVals(cpu = 79.9, disk = 0.0)))
        assertEquals(emptyList(), hostFace(cur, false, HostVals(disk = 99.0)).alerts)
    }

    @Test
    fun since() {
        assertEquals("刚刚", sinceOf(now - 20_000, now))
        assertEquals("12 分钟", sinceOf(now - 12 * 60_000, now))
        assertEquals("3 小时", sinceOf(now - 3 * 3_600_000 - 5 * 60_000, now))
        assertEquals("2 天", sinceOf(now - 50 * 3_600_000L, now))
    }

    private val vals = mapOf("a" to HostVals(cpu = 91.0, rx = 100.0, tx = 20.0), "b" to HostVals(cpu = 10.0, mem = 85.0, rx = 5.0, tx = 1.0), "c" to HostVals(disk = 99.0, rx = 1000.0, tx = 1000.0), "d" to HostVals())
    private val wall = listOf(cur, stale, legacy, blank).map { WallRow(it, it.subject != "c", vals.getValue(it.subject)) }

    @Test
    fun summary() {
        // 告警 = 有告警的在线主机 (黄也算), hot = 其中有红的; 旧版 = 可更新 + 早期探针; 网络只算在线
        assertEquals(HostSum(total = 4, online = 3, offline = 1, alerts = 2, hot = 1, old = 2, rx = 105.0, tx = 21.0), hostSummary(wall))
    }

    @Test
    fun filterSearchSort() {
        val fa = hostFace(cur, true, vals.getValue("a"))
        val fc = hostFace(legacy, false, vals.getValue("c"))
        assertEquals(listOf(true, false, false, true), listOf(HostFilter.ALERT, HostFilter.OFFLINE, HostFilter.OLD, null).map { matchFilter(fa, it) })
        assertEquals(listOf(false, true, true), listOf(HostFilter.ALERT, HostFilter.OFFLINE, HostFilter.OLD).map { matchFilter(fc, it) })
        val web = brief("web-01", hostname = "web", ip = "10.0.0.12", os = "Ubuntu 24.04", arch = "x64")
        assertEquals(listOf(true, true, true, true, false), listOf("", "WEB", "10.0.0", "ubuntu x64", "debian").map { matchQuery(web, it) })
        val rows = listOf(
            WallRow(brief("z"), true, HostVals(cpu = 10.0, mem = 50.0)),
            WallRow(brief("a"), false, HostVals(cpu = 99.0)),
            WallRow(brief("m"), true, HostVals(cpu = 80.0)),
            WallRow(brief("b"), true, HostVals()),
        )
        fun order(s: HostSort) = sortHosts(rows, s).map { it.brief.subject }
        assertEquals(listOf("z", "a", "m", "b"), order(HostSort.DEFAULT))
        assertEquals(listOf("m", "z", "b", "a"), order(HostSort.CPU))
        assertEquals(listOf("z", "m", "b", "a"), order(HostSort.MEM))
        assertEquals(listOf("a", "b", "m", "z"), order(HostSort.NAME))
        assertEquals(listOf("z", "m", "b", "a"), sortHosts(rows, HostSort.CPU, asc = true).map { it.brief.subject })
        assertEquals(listOf("IPv4", "IPv6", null), listOf(ipFamily("10.0.0.1"), ipFamily("2001:db8::1"), ipFamily(null)))
        assertEquals("10.49" to "Mbps", mbpsOf(1280.0))
        assertEquals(25.0, loadPct(2.0, 8))
        assertEquals(listOf("a", "b"), wallView(wall, WallQuery(HostFilter.ALERT, HostSort.CPU)).map { it.brief.subject })
        assertEquals(listOf("b"), wallView(wall, WallQuery(HostFilter.OLD, HostSort.DEFAULT, "debian")).map { it.brief.subject })
        assertEquals(4, wallView(wall, WallQuery(sort = HostSort.NAME)).size)
    }

    @Test
    fun trendSlices() {
        val m = 60_000L
        val t0 = 1_798_416_000_000L // 2026-12-28 UTC
        val ts = List(1440) { t0 + it * m }
        val cpu: List<Double?> = ts.indices.map { i -> if (i == 1430) 95.0 else if (i % 2 == 1) 20.0 else 30.0 }
        val h1 = sliceRange(ts, cpu, 60 * m)
        assertEquals(60, h1.size)
        assertEquals(ts.last(), h1.last().t)
        assertEquals(95.0, h1.maxOf { it.v ?: 0.0 })
        val d1 = sliceRange(ts, cpu, 1440 * m)
        assertEquals(240, d1.size)
        assertTrue(d1.all { it.v == 30.0 || it.v == 95.0 })
        // 中间断了 30 分钟 (探针掉线): 那几格是 null, 不补
        val gap = cpu.mapIndexed { i, v -> if (i in 1400 until 1430) null else v }
        assertEquals(30, sliceRange(ts, gap, 60 * m).count { it.v == null })
        // 只有 2 小时的数据时 24 小时只画这 2 小时
        assertEquals(20, sliceRange(ts.takeLast(120), cpu.takeLast(120), 1440 * m).size)
        assertEquals(emptyList(), sliceRange(emptyList(), emptyList(), 60 * m))
        assertEquals(119 * m, spanOf(ts.takeLast(120), cpu.takeLast(120)))
        assertEquals(0L, spanOf(listOf(1L, 2L), listOf(null, Double.NaN)))
        assertNull(trendOf(listOf(1.0, Double.NaN, 2.0)))
        assertEquals(TrendSum(20.0, 20.0, 30.0, 10.0), trendOf(listOf(10.0, 30.0, 20.0)))
    }

    @Test
    fun textsAndScales() {
        assertEquals(listOf("累计流量", "swap", "多磁盘", "load5 / load15"), unreportedOf(true))
        assertEquals("温度", unreportedOf(false).last())
        assertEquals("512 B", bytesOf(512.0))
        assertEquals("16.0 GB", bytesOf(16.0 * 1024 * 1024 * 1024))
        assertEquals("-", rateOf(null))
        assertEquals("2.0 MB/s", rateOf(2048.0))
        assertEquals("5.0M/s", rateShort(5120.0))
        assertEquals("380.0K/s", rateShort(380.0))
        assertEquals(listOf(8.0, 16.0, 1.0, 0.8, 120.0), listOf(5.4, 14.94, 0.0, 0.7, 120.0).map(::niceTop))
        assertEquals("8 分", uptimeOf(now - 8 * 60_000, now))
        assertEquals("5 小时 12 分", uptimeOf(now - (5 * 60 + 12) * 60_000L, now))
        assertEquals("3 天 4 小时", uptimeOf(now - (3 * 24 + 4) * 3_600_000L, now))
        assertEquals("2 小时", spanText(119 * 60_000L))
        assertEquals("35 分钟", spanText(35 * 60_000L))
        val b = BeatCount.of("ggyrn")
        assertEquals(BeatCount(2, 1, 1, 1), b)
        assertEquals(50.0, b.upPct(null))
        assertEquals(99.9, BeatCount.of("ggr").upPct(99.9))
        assertNull(BeatCount.of(null).upPct(null))
    }

    @Test
    fun hostLinks() {
        // 铃铛的主机离线 / 磁盘提醒链到 #/res/hosts/<探针名>[/disk]
        assertEquals(HostLink("nas-home", null), hostLinkOf(listOf("hosts", "nas-home")))
        assertEquals(HostLink("db-main", AlertField.DISK), hostLinkOf(listOf("hosts", "db-main", "disk")))
        assertEquals(HostLink("db-main", null), hostLinkOf(listOf("hosts", "db-main", "what")))
        assertNull(hostLinkOf(listOf("hosts")))
        assertNull(hostLinkOf(listOf("docker", "x")))
    }
}
