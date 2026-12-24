package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFace
import com.hengxin.aioa.ui.groupinfo.agentKitFace
import com.hengxin.aioa.ui.groupinfo.agentSeed
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 接入 Agent 头像统一 (#1213): 同一个 ctx: Agent 在消息, 正在输入, 点头像的资料卡三处; 改前 (输入气泡按人画, 资料卡是发送者登记表) 与改后 (三处同一个 AgentFace, 资料卡可改名换图); 412 dp 宽 2 倍, 亮暗各一张
private const val W = 412
private const val H = 1180
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/chat"
private const val SID = "ctx:ctx_d50dd82a3e4ec347"
private const val NAME = "NeKo-PM"
private val FACE = AgentFace(product = "hark", seed = "s-neko-pm-33")

class AgentFaceUnifyShotTest {
    private fun shot(name: String, dark: Boolean, page: @Composable () -> Unit) {
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true, LocalChatMotion provides ChatMotion.Off) {
                AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(OUT).mkdirs()
        File(OUT, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    /** App 的 ChatRoomHandler.avatar 对接入 Agent 的画法: 服务端 face 的种子与品牌。 */
    private val agentFace: @Composable (Dp) -> Unit = { s -> KitAvatar(agentSeed(FACE, SID), s, face = agentKitFace(FACE, null)) }

    @Composable
    private fun Label(text: String) = Text(text, Aioa.colors.textSecondary, 12)

    @Composable
    private fun Fact(k: String, v: String) = Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(k, Aioa.colors.textSecondary, 14); Spacer(Modifier.weight(1f)); Text(v, Aioa.colors.text, 14)
    }

    @Composable
    private fun Message() = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        agentFace(CHAT_AVATAR); Text("$NAME: 监听器这件落地了", Aioa.colors.text, 14)
    }

    @Composable
    private fun Side(title: String, before: Boolean) {
        val c = Aioa.colors
        val who = Who(SID, NAME, if (before) WhoKind.Person else WhoKind.Agent, Color(0xFFE0A040))
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, c.text, 16)
            Label("① 消息头像")
            Message()
            Label("② 正在输入")
            TypingBubble(who, true, if (before) null else agentFace)
            Label("③ 点头像的资料卡")
            Column(Modifier.fillMaxWidth().background(c.surface).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (before) {
                    KitEntityHead(NAME, sub = SID) { KitAvatar(SID, KitEntitySize.Card.face, Face.Person(null)) }
                    Text("这个发送者还没登记 (不是系统发送者或 Agent), 只能看。", c.textSecondary, 13)
                } else {
                    KitEntityHead(NAME, sub = "云 Agent · Heng_Xin 接入") {
                        KitAvatarEdit(agentKitFace(FACE, null), KitEntitySize.Card.face, "Agent 头像", seed = agentSeed(FACE, SID), onSave = {})
                    }
                    KitInlineEdit(NAME, { }, Modifier.fillMaxWidth(), label = "名称 (只在它读的群里判重名)")
                    Fact("种类", "云 Agent")
                    Fact("接入者", "Heng_Xin")
                }
            }
        }
    }

    @Test fun 接入Agent头像统一() = listOf(true, false).forEach { d ->
        shot("13-agent-face-unify", d) {
            Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                Side("改前", true)
                Side("改后", false)
            }
        }
    }
}
