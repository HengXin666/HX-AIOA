package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

// 额度预警与同组切换 (#894): 服务端发的系统提示行 (data.systemLine) 在群里同撤回那行, 居中小字, 不画头像与气泡 (App GroupRoom.toMsg 同, Web MessageItem 同)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L

private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val SYS = Who("system", "", WhoKind.Person, Color.Transparent)
private val A = Who("ctx:a", "写手甲", WhoKind.Agent, Color.Unspecified)
private val B = Who("ctx:b", "写手乙", WhoKind.Agent, Color.Unspecified)

private const val LOW = "写手甲 的今日额度已用 92%, 快用完了"
private const val SWITCH = "写手甲 额度用完, 已切给 写手乙, 交接包已带上"
private const val STUCK = "写手乙 额度用完, 同组没有备用, 卡在: @写手乙 跑一遍单测; 交接包已保存"

private val MSGS = listOf(
    ChatMsg("m1", ME, "@写手甲 把额度预警写完", "20:10"),
    ChatMsg("m2", A, "在写了, 先补协议。", "20:11", replyTo = "m1"),
    ChatMsg("m3", SYS, LOW, "20:12", notice = true),
    ChatMsg("m4", SYS, SWITCH, "20:20", notice = true),
    ChatMsg("m5", B, "接手了, 交接包读到了, 从第 3 步继续。", "20:21"),
    ChatMsg("m6", SYS, STUCK, "20:40", notice = true),
)

@Composable
private fun QuotaRoom() {
    val room = remember { ChatRoomState(ME) { "20:41" } }
    LaunchedEffect(Unit) { room.messages.clear(); room.messages.addAll(MSGS) }
    val h = object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) }
    }
    ChatRoom(room, h, "HX-AIOA 开发", count = 4)
}

@OptIn(ExperimentalTestApi::class)
class QuotaNoticeShotTest {
    private fun shot(dark: Boolean, name: String) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { QuotaRoom() } }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText(LOW).assertExists()
        onNodeWithText(SWITCH).assertExists()
        onNodeWithText(STUCK).assertExists()
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 三种提示亮色() = shot(false, "11-quota-notice-light")

    @Test fun 三种提示暗色() = shot(true, "11-quota-notice-dark")
}
