package com.hengxin.aioa.proto

import java.time.Instant
import java.time.ZoneId
import kotlin.math.roundToInt

/** 云端给的一项额度 (#688, 同协议 CloudQuotaMeter): percent 是已用百分比, 没给时按 used / limit 算; resetAt 毫秒, 0 是没给。 */
data class QuotaMeter(val id: String, val label: String, val used: Double, val limit: Double, val unit: String, val percent: Double? = null, val resetAt: Long = 0)

/** 一段额度 (同协议 CloudQuotaLine): tone 是 kit 语气的 key; reset 是 "00:00 刷新" 这类刷新时刻; title 是用量全文。 */
data class QuotaLine(val id: String, val label: String, val value: String, val tone: String, val reset: String? = null, val title: String? = null)

/**
 * 切点 ui.chat.rail.agent.quota 的 core (#688, 照协议 cloudQuotaLines 移植, 单测 QuotaLinesTest 用同一组样例):
 * 群成员页 Agent 行下面每项额度一段 "今日 剩 72%" + 刷新时刻; 还在读与取不到给空, 云端回错一段 "额度出错"。
 */
object QuotaLines {
    const val POINT = "ui.chat.rail.agent.quota"
    const val LOADING = "读额度"
    const val ERROR = "额度出错"
    private const val FULL = 100.0
    private const val DAY_MS = 86_400_000L

    /** 项名去掉 "额度" 尾巴 (今日额度 -> 今日), 剩不到两个字时留原样。 */
    fun short(label: String): String = label.replace(Regex("\\s*额度$"), "").trim().let { if (it.length >= 2) it else label }

    /** 重置时刻: 一天内写 时:分, 再远写 月-日 (本机时区)。 */
    fun reset(at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val d = Instant.ofEpochMilli(at).atZone(zone)
        return if (at - now < DAY_MS) "%02d:%02d".format(d.hour, d.minute) else "${d.monthValue}-${d.dayOfMonth}"
    }

    private fun used(m: QuotaMeter): Double = (m.percent ?: if (m.limit > 0) m.used / m.limit * FULL else 0.0).coerceIn(0.0, FULL)

    private fun num(v: Double): String = if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString() else v.toString()

    private fun tone(left: Int): String = when {
        left <= ConnectQuota.CRIT -> "danger"
        left <= ConnectQuota.WARN -> "warning"
        else -> "success"
    }

    /** error 非空是云端回错; meters 是各项。 */
    fun of(error: String?, meters: List<QuotaMeter>, now: Long, zone: ZoneId = ZoneId.systemDefault()): List<QuotaLine> {
        if (error != null) return listOf(QuotaLine("error", "", ERROR, "danger", title = error))
        return meters.map { m ->
            val u = used(m)
            val left = (FULL - u).roundToInt()
            val r = if (m.resetAt > now) "${reset(m.resetAt, now, zone)} 刷新" else null
            val usage = if (m.unit == "percent") "${m.label} 已用 ${u.roundToInt()}%" else "${m.label} ${num(m.used)} / ${num(m.limit)}"
            QuotaLine(m.id, short(m.label), "剩 $left%", tone(left), r, if (r != null) "$usage, $r" else usage)
        }
    }
}

/** 额度什么时候重取 (#861, #1495, 同协议 CLOUD_QUOTA_WATCH_MS / CLOUD_QUOTA_STALE_MS / CLOUD_QUOTA_SETTLE_MS / cloudQuotaDue / cloudQuotaSettleDelay / cloudQuotaStopped)。 */
object QuotaRefresh {
    // 有界面在看的账号 (选中的, 成员页我接入的) 每 20 分钟 (#23241), 其余 30 分钟; 回合落定后至少 3 秒, 且离上次读数满 20 分钟再取 (上游记账有延迟)
    const val WATCH_MS = 20 * 60_000L
    const val STALE_MS = 30 * 60_000L
    const val SETTLE_MS = 3_000L

    /** 落定后多久重取: 至少 SETTLE_MS, 且离上次读数满 WATCH_MS。 */
    fun settleDelay(at: Long?, now: Long): Long = maxOf(SETTLE_MS, (at ?: 0L) + WATCH_MS - now)

    /** 从没取过 (at 为 null 或失效记成 0), 或超过在看 / 不在看各自的间隔。 */
    fun due(at: Long?, now: Long, watched: Boolean): Boolean = now - (at ?: 0L) >= if (watched) WATCH_MS else STALE_MS

    /** 两次在线状态之间停止工作 (回合落定) 的 id: 它们的额度要失效重取; 回合开始还没花额度, 不算。 */
    fun stopped(before: Set<String>, after: Set<String>): Set<String> = before - after
}
