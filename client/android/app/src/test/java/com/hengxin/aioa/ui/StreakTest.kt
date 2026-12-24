package com.hengxin.aioa.ui

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

class StreakTest {
    private val today = LocalDate.of(2026, 11, 28)

    @Test fun streakForMessagesUsesDayKeys() = assertEquals(2, streakOf(mapOf("2026-11-27" to 5, "2026-11-28" to 1, "2026-11-25" to 9), today))
}
