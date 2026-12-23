package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.ui.chat.MsgCardView
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test

// 关掉 "回复按信息流展示" (#710) 后的新回复, 同 Web ?mock=agents&raw: 用户触发的恒心的 Hark 回合卡里留着代码块原文, 定时巡群 Codex 早报那条正文是推送的原文;
// 数据取 protocol/fixtures/feed/raw-off.json (两端同一份), 正文用截图里的 LiuliText (同 MsgCardShotTest); 412x915 dp 2 倍
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/feed"
private const val SETTLE_MS = 1600L
private const val TEXT_SP = 15
private const val CODE_SP = 13
private const val FENCE = "```"
private const val TINT_ALPHA = 0.1f
private const val WALL_DIM = 0.35f
private val RAW = JSONObject(File("../../../protocol/fixtures/feed/raw-off.json").readText())
private val ASK = RAW.getString("ask")
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val HARK = Who("hark", "恒心的 Hark", WhoKind.Agent, Color.Unspecified, role = "云 Agent · 用户触发")
private val CODEX = Who("codex", "Codex 早报", WhoKind.Agent, Color.Unspecified, role = "云 Agent · 定时巡群")
private val CARD = MsgCards.parse(
    JSONObject()
        .put("state", "done")
        .put("parts", JSONArray().put(JSONObject().put("type", "markdown").put("text", RAW.getString("reply"))))
        .put("face", JSONObject().put("title", ASK.removePrefix("@${HARK.name} ")).put("state", JSONObject().put("label", "已完成").put("tone", "success")).put("series", 1)),
)!!

// 正文按 App 的 MarkdownText (app chat/Markdown.kt, 不在 desktopTest 源集里) 画: ``` 代码块是等宽字的淡底块, 不折行, 横向可滚; 其余段落用 LiuliText (#727, 同 Web 代码块)
@Composable
private fun Md(text: String, fg: Color) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    text.split(FENCE).forEachIndexed { i, part ->
        val body = if (i % 2 == 1) part.substringAfter('\n').trimEnd('\n') else part.trim()
        if (body.isEmpty()) return@forEachIndexed
        if (i % 2 == 1) {
            Box(Modifier.background(fg.copy(alpha = TINT_ALPHA), RoundedCornerShape(AioaShape.tag)).horizontalScroll(rememberScrollState()).padding(8.dp)) {
                BasicText(body, style = TextStyle(color = fg, fontFamily = FontFamily.Monospace, fontSize = CODE_SP.sp), softWrap = false)
            }
        } else LiuliText(body, TextStyle(color = fg, fontSize = TEXT_SP.sp), fg, Aioa.colors.accent, fg.copy(alpha = TINT_ALPHA))
    }
}

@Composable
private fun RawRoom() {
    val room = remember {
        ChatRoomState(ME) { "09:20" }.apply {
            append(ChatMsg("r1", ME, ASK, "09:12", divider = "今天 09:12"), animate = false)
            append(ChatMsg("r2", HARK, "回合卡", "09:13", replyTo = "r1", card = true), animate = false)
            append(ChatMsg("r3", CODEX, RAW.getString("pollTitle"), "09:18"), animate = false)
            names = true; subtitle = "关掉 回复按信息流展示 之后"
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = when (msg.id) {
                "r2" -> { _: Color -> val fg = Aioa.colors.text; MsgCardView(CARD, fg, { Md(it, fg) }, {}) }
                "r3" -> { fg: Color -> Md(RAW.getString("poll"), fg) }
                else -> null
            }
        }
    }
    ChatRoom(room, handler, "价格盯梢", count = 3)
}

@OptIn(ExperimentalTestApi::class)
class FeedRawShotTest {
    private fun shot(name: String, dark: Boolean) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalDensity provides Density(SCALE)) {
                if (dark) {
                    AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                        WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { RawRoom() } }
                    }
                } else {
                    AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { RawRoom() } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 关掉后原文_暗色() = shot("feed-raw-off-dark", dark = true)

    @Test fun 关掉后原文_亮色() = shot("feed-raw-off-light", dark = false)
}
