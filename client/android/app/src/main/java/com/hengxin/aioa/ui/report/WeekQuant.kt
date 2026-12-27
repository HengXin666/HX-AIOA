package com.hengxin.aioa.ui.report

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

// 周报的可比口径 (#2041 收尾): 本周总对上周总随计入的天数变, 不算涨跌也不着色; 归一到每天, 分子 / 分母同屏, 两周计入的天数不同写不可比
internal class DayAvg(val total: Long, val days: Int)

private const val WEEK = 7

/** 这一段计入几天: 本周只算到今天 (含今天), 过去的周算满。 */
internal fun daysCounted(first: LocalDate, days: Int, today: LocalDate): Int =
    (ChronoUnit.DAYS.between(first, today) + 1).coerceIn(0, days.toLong()).toInt()

/** 上一周有前台记录的天数: 记录从 since 那天起才有, 之前的天不算 0 分钟, 而是不计入。 */
internal fun recordedDays(prevFirst: LocalDate, since: Long?, zone: ZoneId): Int {
    if (since == null) return 0
    val from = Instant.ofEpochMilli(since).atZone(zone).toLocalDate()
    return (WEEK - ChronoUnit.DAYS.between(prevFirst, from).coerceAtLeast(0)).coerceIn(0, WEEK.toLong()).toInt()
}

private fun avgText(name: String, unit: String, a: DayAvg): String = "$name 平均每天 ${a.total / a.days} $unit (${a.total} $unit / ${a.days} 天)"

/** 一句话: "前台时长 平均每天 42 分 (126 分 / 3 天), 上周 平均每天 50 分 (350 分 / 7 天), 计入天数不同 (3 对 7 天), 不可比"。 */
internal fun perDayText(name: String, unit: String, cur: DayAvg, prev: DayAvg?): String {
    if (cur.days <= 0) return "$name 这一周还没开始"
    val head = avgText(name, unit, cur)
    if (prev == null || prev.days <= 0) return "$head, 上周没有记录, 不比"
    val base = avgText("上周", unit, prev)
    return if (prev.days != cur.days) "$head, $base, 计入天数不同 (${cur.days} 对 ${prev.days} 天), 不可比"
    else "$head, $base, 同样 ${cur.days} 天, 只并列不分好坏"
}
