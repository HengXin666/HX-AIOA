package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 铃铛数据道 (#431), 与 client/web/src/core/data-strip.check.ts 同输入同结果。 */
class DataStripTest {
    private val now = System.currentTimeMillis()
    private val quiet = stripRows(mockStripInput(true, now), now)
    private val loud = stripRows(mockStripInput(false, now), now)
    private fun List<StripRow>.row(id: String) = first { it.id == id }

    @Test
    fun quietListsEverySourceWithoutWarnings() {
        assertEquals(
            listOf("host:nas-01", "host:vps", "metric:router", "cf", "github", "space:servers", "page:hengxin666.mmb:board", "page:hengxin666.metro:metro", "space:widgets:hengxin666.cloud-agent", "page:hengxin666.hxoa:hxoa"),
            quiet.map { it.id }, "没有告警也每个来源一行, 未上报的排在后面",
        )
        assertTrue(quiet.all { it.level == StripLevel.Ok || it.level == StripLevel.Idle } && stripBadge(quiet) == 0, "没有告警时没有行是警告, 标签不出数")
        val ca = quiet.row("space:widgets:hengxin666.cloud-agent")
        assertTrue(!ca.reported && ca.figs.isEmpty() && ca.seen != null, "只有可视化没有数据的空间也有行, 未上报 + 最近一次看到")
        assertEquals(NOT_REPORTED, quiet.first { it.id.startsWith("page:hengxin666.hxoa") }.note, "界面里挑不出数字的页面写未上报")
        assertEquals(listOf("CPU", "磁盘"), quiet.row("space:servers").figs.map { it.label }, "空间声明了 kpi 就只取声明的组件, 按声明顺序")
        val gh = quiet.row("github")
        assertEquals(listOf("6", "3", "12 天"), gh.figs.map { it.value }, "GitHub: 今天提交, 开着的 PR, 连续天数")
        assertEquals(14, gh.spark?.size, "GitHub 两周走势")
        assertEquals(listOf("12%", "63%", "82%"), quiet.row("host:nas-01").figs.map { it.value }, "主机: CPU, 内存, 磁盘")
    }

    @Test
    fun loudPinsAlertsAndAttachesEvents() {
        assertTrue(loud.zipWithNext().all { (a, b) -> a.level.ordinal <= b.level.ordinal }, "有告警的行置顶, 严重在警告前")
        val nas = loud.row("host:nas-01")
        assertTrue(nas.level == StripLevel.Danger && nas.alerts.size == 1 && nas.alerts[0].group == "Uptime Kuma", "推送的 critical 按 subject 挂到主机行")
        val vps = loud.row("host:vps")
        assertTrue(vps.level == StripLevel.Danger && vps.warns.any { it.text == "离线" && !it.derived } && vps.alerts.size == 1, "离线主机是严重, Beszel 的磁盘告警挂在它下面")
        val cf = loud.row("cf")
        assertTrue(cf.level == StripLevel.Warning && cf.warns.first().derived && cf.figs.first().label == "DO 写入", "CF 额度用到八成推断为警告, 最紧的一项排第一")
        val gh = loud.row("github")
        assertTrue(gh.alerts.size == 1 && gh.events.size == 2, "GitHub 事件挂到 GitHub 行, 只有 warning 算告警")
        val sv = loud.row("space:servers")
        assertTrue(sv.warns.any { it.derived && "没更新" in it.text } && sv.warns.any { it.text.startsWith("磁盘 88") }, "空间: 过了组件的 warn 线, 超过刷新间隔两倍没新值, 都是推断")
        val price = loud.first { it.id.startsWith("page:hengxin666.mmb") }
        assertTrue(price.warns.any { !it.derived && "登录失效" in it.text } && price.figs.size == 3, "界面的警告提示条是来源自己说的告警, stats 给重点数字")
        assertTrue(loud.any { it.id == "source:daily" && it.kind == StripKind.Source }, "认不出归属的推送来源单独成行")
        val badge = stripBadge(loud)
        assertTrue(badge == loud.count { it.level == StripLevel.Danger || it.level == StripLevel.Warning } && badge >= 5, "标签数是有告警的来源行数")
    }

    @Test
    fun declaredKpiStaleAndHiddenSources() {
        val metro = viewFigs(METRO_VIEW)
        assertTrue(metro.declared && metro.figs.map { it.label } == listOf("下一班", "拥挤") && metro.figs[0].delta?.text == "准点", "界面写了 kpi 就用它, 不再从 stats 里挑")
        assertNull(staleWarn(now - 2 * 60_000, 60_000, now), "两倍以内不算没更新")
        assertEquals(true, staleWarn(now - 3 * 60_000, 60_000, now)?.derived, "超过间隔两倍才推断没更新")
        assertTrue(cfDraft(Fetched(status = 403)) == null && githubDraft(Fetched(status = 404)) == null && githubDraft(Fetched(status = 403)) == null, "看不到的接口 (不是主人, 没启用插件) 不出行")
        assertEquals(true, cfDraft(Fetched.busy())?.loading, "还在取时是加载中, 不算告警")
        assertEquals(StripLevel.Idle, assemble(listOfNotNull(cfDraft(Fetched.busy())), emptyList()).single().level, "加载中的行不算告警")
    }

    @Test
    fun numbersMatchWebFormatting() {
        assertEquals(listOf("12", "12.5", "100", "1235", "0.3"), listOf(12.0, 12.5, 99.96, 1234.6, 0.25).map(::fmtNum))
        assertEquals(listOf("1 分钟", "20 分钟", "3 小时", "3 天"), listOf(10_000L, 20 * 60_000L, 3 * 3_600_000L, 72 * 3_600_000L).map(::span))
    }
}
