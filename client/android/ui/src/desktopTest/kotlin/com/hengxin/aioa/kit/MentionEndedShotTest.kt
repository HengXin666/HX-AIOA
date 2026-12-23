package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.ui.chat.MentionDeliveryLine
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

// 令牌结束后的 @ 投递状态行 (#671, 同 Web chat/MentionDelivery.tsx 与协议 mentionName):
// 服务端从本群它留下的发言取回名字时照常显示; 取不到给空, 或老服务端给回令牌 id 时显示 "已结束的 Agent", 不出现 ctx_ 开头的 id
private const val W = 412
private const val H = 240
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val GONE = "它已结束或过期, 重新接入后再 @"
private const val TOKEN = "ctx_ended01"

private val ITEMS = listOf(
    MentionDelivery("ctx:$TOKEN", "Claude Code", MentionState.FAILED, GONE),
    MentionDelivery("ctx:ctx_a1", "", MentionState.FAILED, GONE),
    MentionDelivery("ctx:$TOKEN", TOKEN, MentionState.FAILED, GONE),
)

@OptIn(ExperimentalTestApi::class)
class MentionEndedShotTest {
    private fun shot(dark: Boolean, name: String) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark)) {
                    Box(Modifier.fillMaxSize().background(Aioa.colors.page).padding(16.dp)) { Column { MentionDeliveryLine(ITEMS, {}) } }
                }
            }
        }
        mainClock.advanceTimeBy(800)
        onAllNodesWithText("@Claude Code · ").assertCountEquals(1)
        onAllNodesWithText("@${MentionDelivery.ENDED_NAME} · ").assertCountEquals(2)
        onAllNodesWithText("ctx_", substring = true).assertCountEquals(0)
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 已结束亮色() = shot(false, "14-mention-ended-light")

    @Test fun 已结束暗色() = shot(true, "14-mention-ended-dark")

    @Test fun 名字规则() {
        assertEquals(listOf("Claude Code", MentionDelivery.ENDED_NAME, MentionDelivery.ENDED_NAME), ITEMS.map { it.shown })
    }
}
