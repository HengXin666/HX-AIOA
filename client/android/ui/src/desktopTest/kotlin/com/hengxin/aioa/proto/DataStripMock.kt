package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.ItemType
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PvBadge
import com.hengxin.aioa.kit.PvCell
import com.hengxin.aioa.kit.PvKpi
import com.hengxin.aioa.kit.PvNode
import com.hengxin.aioa.kit.PvRow
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.kit.SpaceBind
import com.hengxin.aioa.kit.SpaceItem
import com.hengxin.aioa.kit.SpacePanel

// 铃铛数据道 (#431) 的假数据, 与 client/web/src/core/data-strip-mock.ts 同一份; quiet 是一条告警都没有的情形
private const val MIN = 60_000L
private const val PCT = "%"
private const val NAS = "nas-01"
private const val GH = "GitHub"

data class MockEvent(
    override val id: String,
    override val group: String,
    override val severity: String,
    override val ts: Long,
    override val title: String,
    override val src: String?,
    override val subject: String? = null,
) : StripEvent

private fun host(subject: String, online: Boolean, values: Map<String, Double>, now: Long): StripHost {
    val at = now - (if (online) 0.5 * MIN else 40.0 * MIN).toLong()
    return StripHost(subject, online, at, subject, at, values, 99.8)
}

private fun cf(doWrites: Double, now: Long) = StripCf(
    true, now - 6 * MIN,
    listOf(StripQuota("Workers 请求", 23_000.0, 100_000.0), StripQuota("DO 写入", doWrites, 100_000.0), StripQuota("KV 读", 12_000.0, 100_000.0)),
)

private fun github(now: Long) = StripGithub("HengXin666", listOf(3, 5, 0, 8, 12, 6, 4, 9, 14, 7, 11, 5, 13, 6), 3, 12, now - 4 * MIN)

private val SERVERS = Space(
    "servers", "服务器", icon = "server", origin = "beszel", kpi = listOf("nas-cpu", "nas-disk"),
    panels = listOf(
        SpacePanel(
            "nas", "NAS", everySec = 60,
            items = listOf(
                SpaceItem("nas-temp", ItemType.VALUE, "温度", binds = listOf(SpaceBind(NAS, "temp"))),
                SpaceItem("nas-cpu", ItemType.SPARKLINE, "CPU", question = "忙不忙", binds = listOf(SpaceBind(NAS, "cpu")), props = mapOf("warn" to 70, "crit" to 90)),
                SpaceItem("nas-disk", ItemType.RING, "磁盘", question = "满了没", binds = listOf(SpaceBind(NAS, "disk")), props = mapOf("warn" to 85)),
            ),
        ),
    ),
)

private fun serverData(stale: Boolean, disk: Double, now: Long): StripSpaceData {
    val ts = now - (if (stale) 20.0 * MIN else 0.5 * MIN).toLong()
    return StripSpaceData(listOf(StripValue(NAS, "temp", 48.0, ts, "°C"), StripValue(NAS, "cpu", 34.0, ts, PCT), StripValue(NAS, "disk", disk, ts, PCT)), emptyList())
}

private fun cloudAgent(now: Long) = Space(
    "widgets:hengxin666.cloud-agent", "云 Agent", updated = now - 180 * MIN,
    panels = listOf(SpacePanel("ca", "云 Agent", items = listOf(SpaceItem("ca", ItemType.CLOUD_AGENT)))),
)

private fun priceView(loginLost: Boolean) = PluginView(
    null,
    (if (loginLost) listOf(PvNode.Banner("登录失效, 重新扫码后恢复", "warning", "京东采集")) else emptyList()) + listOf(
        PvNode.Stats(listOf(PvCell("追踪", "18"), PvCell("今日降价", "3"), PvCell("到价", "1"))),
        PvNode.Rows(listOf(PvRow("a", "RTX 5070", value = "¥4299", delta = PvBadge("↓ ¥200", "success"), spark = listOf(4599f, 4499f, 4499f, 4399f, 4299f)))),
    ),
)

val METRO_VIEW = PluginView(
    null, listOf(PvNode.Stats(listOf(PvCell("别的", "x")))),
    kpi = listOf(PvKpi("下一班", "4 分钟", delta = PvBadge("准点", "success")), PvKpi("拥挤", "中")),
)
private val HXOA_VIEW = PluginView(null, listOf(PvNode.Text("工作区与令牌管理")))

private fun events(now: Long) = listOf(
    MockEvent("e1", "Uptime Kuma", SEVERITY_CRITICAL, now - 3 * MIN, "nas-01 的 SMB 掉线", "Uptime Kuma", NAS),
    MockEvent("e2", GH, SEVERITY_WARNING, now - 12 * MIN, "CI 失败: android.yml #812", GH),
    MockEvent("e3", GH, "normal", now - 40 * MIN, "PR #403 已合并", GH),
    MockEvent("e4", "Beszel", SEVERITY_WARNING, now - 25 * MIN, "vps 磁盘 86%", "Beszel", "vps"),
    MockEvent("r1", "日报", "info", now - 300 * MIN, "昨日 CF 用量报告", "daily"),
)

fun mockStripInput(quiet: Boolean, now: Long): StripInput = StripInput(
    hosts = listOf(host(NAS, true, mapOf("cpu" to 12.0, "mem" to 63.0, "disk" to 82.0), now), host("vps", quiet, mapOf("cpu" to 4.0, "mem" to 41.0, "disk" to 37.0), now)),
    metrics = mapOf(
        NAS to StripMetric(now - MIN, mapOf("cpu" to 12.0, "mem" to 63.0, "disk" to 82.0)),
        "vps" to StripMetric(now - 2 * MIN, mapOf("cpu" to 4.0, "mem" to 41.0)),
        "router" to StripMetric(now - 2 * MIN, mapOf("cpu" to 3.0, "temp" to 51.0)),
    ),
    cf = Fetched(cf(if (quiet) 41_000.0 else 86_000.0, now)),
    github = Fetched(github(now)),
    spaces = listOf(
        StripSpace(SERVERS, Fetched(serverData(!quiet, if (quiet) 62.0 else 88.0, now)), mapOf("$NAS|cpu" to listOf(20f, 28f, 25f, 31f, 34f))),
        StripSpace(cloudAgent(now), Fetched(StripSpaceData(emptyList(), emptyList()))),
    ),
    pages = listOf(
        StripPage(StripMount("board", "hengxin666.mmb", "hengxin666.mmb.board", "价格看板", "tag"), Fetched(priceView(!quiet))),
        StripPage(StripMount("metro", "hengxin666.metro", "hengxin666.metro.page", "地铁", "clock"), Fetched(METRO_VIEW)),
        StripPage(StripMount("hxoa", "hengxin666.hxoa", "hengxin666.hxoa.page", "HX-OA 管理", "layers"), Fetched(HXOA_VIEW)),
    ),
    events = if (quiet) emptyList() else events(now),
)
