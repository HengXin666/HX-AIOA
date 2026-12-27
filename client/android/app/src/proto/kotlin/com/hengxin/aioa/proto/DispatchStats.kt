package com.hengxin.aioa.proto

import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone

// 按群调度统计 (#1159, 同协议 dispatch-stats.ts 与 Web DispatchStats.tsx): 解码与表格文字; 口径与能看哪些群都在服务端切点 dispatch.stats.read
data class DispatchStatsRoom(val room: String, val name: String, val sent: Int, val done: Int, val failed: Int, val timeout: Int, val running: Int, val queued: Int)
data class RoomDispatchStats(val since: Long, val now: Long, val windowMs: Long, val rooms: List<DispatchStatsRoom>, val quant: List<QuantLine> = emptyList())

object DispatchStats {
    // 同协议 PATH_DISPATCH_STATS (相对服务端根)
    const val PATH = ApiPaths.PATH_DISPATCH_STATS
    const val TITLE = "调度统计"
    const val EMPTY = "近 3 天群里没有 @ 网关 Agent 派的活。"
    const val ROOM = "群"
    // 同协议 DISPATCH_STATS_COLUMNS
    val COLUMNS = listOf("sent" to "派活", "done" to "完成", "failed" to "失败", "timeout" to "超时", "running" to "在跑")
    val HEADERS = listOf(ROOM) + COLUMNS.map { it.second }

    fun parse(o: JSONObject): RoomDispatchStats {
        val arr = o.optJSONArray("rooms")
        val rooms = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
            arr!!.optJSONObject(i)?.let { r ->
                val room = r.optString("room")
                DispatchStatsRoom(room, r.optString("name").ifEmpty { room }, r.optInt("sent"), r.optInt("done"), r.optInt("failed"), r.optInt("timeout"), r.optInt("running"), r.optInt("queued"))
            }
        }
        return RoomDispatchStats(o.optLong("since"), o.optLong("now"), o.optLong("windowMs"), rooms, Quant.parse(o.optJSONArray("quant")))
    }

    /** 同协议 dispatchStatsAsOf: "近 3 天 · 截至 HH:MM" (本机时区)。 */
    fun asOf(now: Long, zone: TimeZone = TimeZone.getDefault()): String {
        val c = Calendar.getInstance(zone).apply { timeInMillis = now }
        return "近 3 天 · 截至 %02d:%02d".format(c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE))
    }

    /** 副标题: "近 3 天 · 截至 HH:MM" 后接服务端给的可比结论 (#1736)。 */
    fun description(s: RoomDispatchStats, zone: TimeZone = TimeZone.getDefault()): String = Quant.description(asOf(s.now, zone), s.quant)

    /** 同协议 dispatchDoneText: 完成一格写 完成 / 派活 (率), 分子分母同屏 (#2041)。 */
    fun doneText(r: DispatchStatsRoom): String = if (r.sent > 0) "${String.format(java.util.Locale.ROOT, "%,d", r.done)} / ${String.format(java.util.Locale.ROOT, "%,d", r.sent)} (${String.format(java.util.Locale.ROOT, "%.1f", r.done * 100.0 / r.sent)}%)" else r.done.toString()

    /** 同协议 dispatchQueuedText。 */
    fun queuedText(n: Int): String = if (n > 0) "排队 $n" else ""

    /** 在跑: 打开后收到过推送的群用本地数 (busy), 其余用打开时的数; 有排队写 "N · 排队 M"。 */
    private fun cell(r: DispatchStatsRoom, key: String, busy: Map<String, Int>): String = when (key) {
        "sent" -> r.sent.toString()
        "done" -> doneText(r)
        "failed" -> r.failed.toString()
        "timeout" -> r.timeout.toString()
        else -> {
            val n = busy[r.room] ?: r.running
            val q = queuedText(r.queued)
            if (q.isEmpty()) n.toString() else "$n · $q"
        }
    }

    fun rows(s: RoomDispatchStats, busy: Map<String, Int> = emptyMap()): List<List<String>> =
        s.rooms.map { r -> listOf(r.name) + COLUMNS.map { cell(r, it.first, busy) } }

    /** 同协议 dispatchRunningOf: 推送里本群 typing 带 work 的桥接 Agent, 工作中的按 id 去重。 */
    fun runningOf(typing: List<PresenceEntry>, now: Long): Int =
        typing.filter { it.work != null && (it.until == 0L || it.until > now) && CtxWork.of(it.work, now).state == CtxWork.WORKING }.map { it.id }.toSet().size
}
