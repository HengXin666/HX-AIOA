package com.hengxin.aioa.config

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 明暗: 没选过跟随系统, 选了浅色或深色就不看系统。 */
class AppearanceModeTest {
    @Test
    fun neverChosenFollowsSystem() {
        assertTrue(AppearancePrefs().resolve(systemDark = true).dark)
        assertFalse(AppearancePrefs().resolve(systemDark = false).dark)
    }

    @Test
    fun chosenModeIgnoresSystem() {
        assertFalse(AppearancePrefs(mode = "light").resolve(systemDark = true).dark)
        assertTrue(AppearancePrefs(mode = "dark").resolve(systemDark = false).dark)
    }

    @Test
    fun unknownModeFollowsSystem() {
        assertEquals(AppearancePrefs().resolve(systemDark = false).dark, AppearancePrefs(mode = "sepia").resolve(systemDark = false).dark)
    }
}
