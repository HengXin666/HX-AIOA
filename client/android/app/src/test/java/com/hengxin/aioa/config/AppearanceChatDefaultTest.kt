package com.hengxin.aioa.config

import com.hengxin.hxui.Appearance
import com.hengxin.hxui.ChatLook
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 安卓没选过聊天样式时默认静 (#2574); 选过 QQ / Multica 的照用, 也能存下。 */
class AppearanceChatDefaultTest {
    private fun picked(look: ChatLook) = AppearancePrefs().with(Appearance(dark = true, chat = look))

    @Test
    fun neverChosenIsStill() {
        assertEquals(ChatLook.Still, AppearancePrefs().chatLook())
    }

    @Test
    fun storedChoiceWins() {
        assertEquals(ChatLook.Qq, AppearancePrefs(chat = "qq").chatLook())
        assertEquals(ChatLook.Multica, AppearancePrefs(chat = "multica").chatLook())
        assertEquals(ChatLook.Still, AppearancePrefs(chat = "still").chatLook())
    }

    @Test
    fun pickingQqOrMulticaIsSavedAndReadBack() {
        assertEquals("qq", picked(ChatLook.Qq).chat)
        assertEquals(ChatLook.Qq, picked(ChatLook.Qq).chatLook())
        assertEquals("multica", picked(ChatLook.Multica).chat)
        assertEquals(ChatLook.Multica, picked(ChatLook.Multica).chatLook())
    }

    @Test
    fun pickingStillStaysDefault() {
        assertNull(picked(ChatLook.Still).chat)
        assertEquals(ChatLook.Still, picked(ChatLook.Still).chatLook())
    }

    @Test
    fun libraryDefaultUntouched() {
        assertEquals(ChatLook.Qq, ChatLook.DEFAULT, "库与 Web 的默认仍是 QQ (#803), 只有安卓 App 默认静")
    }
}
