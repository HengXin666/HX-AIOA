package com.hengxin.aioa.ui.report

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class WeekQuantTest {
    private val mon = LocalDate.of(2026, 12, 21)
    private val zone = ZoneId.of("Asia/Shanghai")

    @Test fun 本周只算到今天() {
        assertEquals(3, daysCounted(mon, 7, mon.plusDays(2)))
        assertEquals(7, daysCounted(mon, 7, mon.plusDays(30)))
    }

    @Test fun 上周记录起点之前不计入() {
        val since = mon.plusDays(4).atStartOfDay(zone).toInstant().toEpochMilli()
        assertEquals(3, recordedDays(mon, since, zone))
        assertEquals(7, recordedDays(mon, mon.minusDays(9).atStartOfDay(zone).toInstant().toEpochMilli(), zone))
        assertEquals(0, recordedDays(mon, null, zone))
    }

    @Test fun 天数不同写不可比() {
        assertEquals(
            "前台时长 平均每天 42 分 (126 分 / 3 天), 上周 平均每天 50 分 (350 分 / 7 天), 计入天数不同 (3 对 7 天), 不可比",
            perDayText("前台时长", "分", DayAvg(126, 3), DayAvg(350, 7)),
        )
        assertEquals("消息 平均每天 10 条 (70 条 / 7 天), 上周 平均每天 12 条 (84 条 / 7 天), 同样 7 天, 只并列不分好坏", perDayText("消息", "条", DayAvg(70, 7), DayAvg(84, 7)))
        assertEquals("消息 平均每天 10 条 (70 条 / 7 天), 上周没有记录, 不比", perDayText("消息", "条", DayAvg(70, 7), null))
    }
}
