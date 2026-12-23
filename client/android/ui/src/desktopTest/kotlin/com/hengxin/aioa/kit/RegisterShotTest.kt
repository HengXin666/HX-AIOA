package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.CtxProduct
import com.hengxin.aioa.proto.protocolFeatured
import com.hengxin.aioa.ui.groupinfo.AgentConnectView
import com.hengxin.aioa.ui.groupinfo.ConnectView
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 云 Agent 自助接入 (#877, #892 盲审): 颁发时勾 "可自助接入群" (切点 ui.ctx.grant.perms), 令牌卡权限行列出它, 自助接入后群里那一句 (切点 agent.register.notice); 亮暗各一张
private const val W = 412
private const val H = 915
private const val TALL = 1500
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/register"
private const val WALL_DIM = 0.35f

// 本地 Codex 的高级设置展开, 权限里勾上 可自助接入群 (默认不勾)
private val GRANT = ConnectView(
    featured = protocolFeatured(), family = AgentFamily.LOCAL, product = CtxProduct.CODEX, name = "Codex", advanced = true,
    values = mapOf("perms" to listOf("read", "listen", "send", "register")),
)

private const val ROOM = "HX-AIOA 开发"
private val AGENT_TINT = Color(0xFFFF6A3D)
private val ME = Who("me", "恒心", WhoKind.Me, Color(0xFF9DB4FF))
private val CODEX = Who("ctx:codex", "Codex", WhoKind.Agent, AGENT_TINT, role = "Agent")
private val WRITER = Who("ctx:writer", "写手", WhoKind.Agent, AGENT_TINT, role = "Agent")
// 服务端 core 文案 (协议 registerNoticeText), 以子 Agent 身份说, 不响铃
private val MSGS = listOf(
    ChatMsg("r1", ME, "@Codex 文档那块交给一个新的云 Agent, 你帮它接进来", "21:40", divider = "今天 21:40"),
    ChatMsg("r2", CODEX, "好, 用 hxaioa ctx register 给它接进本群", "21:41"),
    ChatMsg("r3", WRITER, "写手 经 Codex 自助接入了本群, 归入 HX-AIOA · 写代码 · 主账号", "21:41"),
)

@Composable
private fun NoticeChat() {
    val room = remember { ChatRoomState(ME) { "21:42" }.apply { MSGS.forEach { append(it, animate = false) }; names = true; subtitle = "3 人在线" } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
        }
    }
    ChatRoom(room, handler, ROOM, count = 3)
}

class RegisterShotTest {
    private fun shot(name: String, dark: Boolean, h: Int = H, inPage: Boolean = true, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
        val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark, liuli = liuliPalette(liuliSource(wall)))) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { if (inPage) LiuliPage { page() } else page() } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 颁发时勾可自助接入群() = listOf(true, false).forEach { d -> shot("49-register-grant", d, TALL) { AgentConnectView(GRANT) } }

    @Test fun 令牌卡权限行() = listOf(true, false).forEach { d -> shot("49-register-tokens", d) { CtxTokensShot() } }

    @Test fun 群里自助接入那一句() = listOf(true, false).forEach { d -> shot("49-register-notice", d, inPage = false) { NoticeChat() } }
}
