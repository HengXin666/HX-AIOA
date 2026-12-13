package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.MentionDeliveries
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionGroups
import com.hengxin.aioa.proto.MentionKind
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.proto.RailState
import com.hengxin.aioa.ui.chat.AgentChatView
import com.hengxin.aioa.ui.chat.MentionDeliveryLine
import com.hengxin.aioa.ui.chat.RailAgent
import com.hengxin.aioa.ui.chat.RailAgentsView
import com.hengxin.aioa.ui.groupinfo.botBrand
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

// 云 Agent 名称与 @ (#661): 412x915 dp 2 倍, 暗色铺内置壁纸, 亮色对照; 出到 roborazzi/chat/09-mention-*
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private val SHEET_H = 560.dp
private const val VEIL = 0.32f

private val FEATURED = AgentFeatured(listOf("claude", "codex"), listOf("hark", "grok"))
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified, role = "群主")
// 显示名就是主人起的名称, 不带 "恒心的" 前缀; 同名的第二个接入加序号
private val HARK2 = Who("ctx:h2", "Hark 2", WhoKind.Agent, Color.Unspecified, role = AgentKinds.botTag(AgentKind.CLOUD_USER, "恒心"))
private val CLAUDE = Who("ctx:c1", "Claude Code", WhoKind.Agent, Color.Unspecified, role = AgentKinds.botTag(AgentKind.LOCAL, "小明"))
private val BRAND = mapOf(HARK2.id to ("hark" to AgentKind.CLOUD_USER), CLAUDE.id to ("claude" to AgentKind.LOCAL), "ctx:h1" to ("hark" to AgentKind.CLOUD_USER), "ctx:g1" to ("gemini" to AgentKind.LOCAL), "ctx:x1" to ("codex" to AgentKind.LOCAL))
private fun brand(id: String, name: String) = BRAND[id]?.let { (p, k) -> botBrand(p, k, FEATURED, name, id) }

private val DELIVERED = MentionDelivery("ctx:h2", "Hark 2", MentionState.DELIVERED)
private val WAITING = MentionDelivery("ctx:c1", "Claude Code", MentionState.WAITING, "它现在没在听, 上线后会收到")
private val FAILED = MentionDelivery("ctx:h1", "Hark", MentionState.FAILED, "这条没触发它 (看不到这个群或被过滤)")
private val DELIVERY = mapOf("m2" to listOf(DELIVERED), "m4" to listOf(WAITING), "m5" to listOf(FAILED))

// 本群的 Agent (同 Web &mention 假数据): 定时巡群 1 个, 外接令牌 5 个 (Codex 只读, Gemini 我接入但没接入成功); 候选与成员栏都由 AgentKinds 的规则算
private const val POLL = "构建机器人"
private data class SBot(val id: String, val name: String, val kind: AgentKind, val issuer: String, val joined: Boolean, val canMention: Boolean, val state: RailState)
private val BOTS = listOf(
    SBot("ctx:h2", "Hark 2", AgentKind.CLOUD_USER, "恒心", true, true, RailState.BUSY),
    SBot("ctx:h1", "Hark", AgentKind.CLOUD_USER, "恒心", true, true, RailState.OFFLINE),
    SBot("ctx:c1", "Claude Code", AgentKind.LOCAL, "小明", true, true, RailState.ONLINE),
    SBot("ctx:x1", "Codex", AgentKind.LOCAL, "小红", true, false, RailState.OFFLINE),
    SBot("ctx:g1", "Gemini", AgentKind.LOCAL, "我", false, false, RailState.NOT_JOINED),
)

private data class MPick(val id: String, val name: String, val sub: String, val kind: MentionKind)
// 候选: 只列收 @ 的 (AgentKinds.mentionable), 只读的 Codex 与没接入的 Gemini 不在; 备注写种类与谁接入
private val PICKS = listOf(MPick("all", "全体成员", "5 人", MentionKind.All), MPick("agent:k1", POLL, "${AgentKinds.CLOUD} · ${AgentKinds.CLOUD_NOTE}", MentionKind.Cloud)) +
    BOTS.filter { AgentKinds.mentionable(it.joined, it.canMention) }.map { MPick(it.id, it.name, "${AgentKinds.familyLabel(it.kind)} · ${it.issuer} 接入", AgentKinds.mentionKind(it.kind)) } +
    listOf(MPick("u_lin", "林", "群主", MentionKind.Member), MPick("u_xm", "小明", "成员", MentionKind.Member))

private fun handler(after: (ChatMsg) -> (@Composable () -> Unit)? = { null }) = object : ChatRoomHandler {
    override suspend fun send(msg: ChatMsg) = true
    override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, brand(who.id, who.name)?.let { Face.Agent(it) } ?: fallbackFace(who)) }
    override fun after(msg: ChatMsg) = after(msg)
}

private fun baseMsgs() = listOf(
    ChatMsg("m1", LIN, "登录页改版的截图我放群文件了", "20:02", divider = "今天 20:02"),
    ChatMsg("a1", CLAUDE, "我把 #658 的改动过了一遍, 用词与 Web 一致。", "20:05"),
)

@Composable
private fun PickerRoom(draft: String, marks: List<String>, picker: Boolean) {
    val room = remember { ChatRoomState(ME) { "20:16" }.apply { baseMsgs().forEach { append(it, animate = false) }; this.draft = draft; this.marks = marks; subtitle = "5 人在线" } }
    val h = remember { handler() }
    ChatRoom(room, h, "HX-AIOA 反馈", count = 5, composerTop = { if (picker) Picks() })
}

@Composable
private fun Picks() {
    val c = Aioa.colors
    val shape = RoundedCornerShape(Liuli.radius)
    Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp).fillMaxWidth().overlayGlass(shape).padding(vertical = 6.dp)) {
        MentionGroups.of(PICKS, { it.kind }, { it.id }).forEach { (_, label, items) ->
            label.takeIf { it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12, Modifier.padding(start = 14.dp, top = 8.dp, bottom = 2.dp)) }
            items.forEach { p ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    KitAvatar(p.name, 32.dp, brand(p.id, p.name)?.let { Face.Agent(it) } ?: Face.Person(null))
                    Box(Modifier.weight(1f)) { Text(p.name, c.text, 15, weight = FontWeight.Medium) }
                    Text(p.sub, c.textSecondary, 12)
                }
            }
        }
    }
}

@Composable
private fun DeliveryRoom() {
    val room = remember {
        ChatRoomState(ME) { "20:16" }.apply {
            (baseMsgs() + listOf(
                ChatMsg("m2", ME, "@Hark 2 帮我看下登录页的截图, 按钮间距对不对", "20:10", at = listOf("Hark 2", "Hark", "Claude Code")),
                ChatMsg("a2", HARK2, "收到, 我先看截图再回你。", "20:11"),
                ChatMsg("m4", ME, "@Claude Code 晚上跑一遍桌面测试", "20:12", at = listOf("Hark 2", "Hark", "Claude Code")),
                ChatMsg("m5", ME, "@Hark 顺便更新周报", "20:13", at = listOf("Hark 2", "Hark", "Claude Code")),
            )).forEach { append(it, animate = false) }
            subtitle = "Hark 2 处理中"
        }
    }
    val h = remember { handler { m -> DELIVERY[m.id]?.let { items -> { MentionDeliveryLine(items, {}) } } } }
    ChatRoom(room, h, "HX-AIOA 反馈", count = 5)
}

@Composable
private fun EmbeddedChat(m: Modifier) {
    val room = remember {
        ChatRoomState(ME) { "20:16" }.apply {
            listOf(
                ChatMsg("c1", ME, "群里 @ 你说的: 帮我看下登录页的截图, 按钮间距对不对", "20:10", divider = "今天 20:10"),
                ChatMsg("c2", HARK2, "看了, 主按钮与次按钮间距 8, 规范是 12, 我在 #661 里改。", "20:12"),
            ).forEach { append(it, animate = false) }
            names = false
        }
    }
    val h = remember { handler() }
    Box(m) { ChatRoom(room, h, "Hark 2", header = false) }
}

@Composable
private fun AgentSheet(status: MentionDelivery?, embedded: Boolean) {
    // 同 App AgentChatSheet 的 Sheet (弹层在单独窗口里, 截图按 OverlayShotTest 画同一张琉璃面与遮罩)
    val shape = RoundedCornerShape(Liuli.radius)
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = VEIL)))
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) { SheetSurface(Modifier.fillMaxWidth().padding(8.dp).overlayGlass(shape, OverlayTier.sheet)) {
        SheetHeader(if (embedded) "Hark 2" else "Hark")
        AgentChatView(
            if (embedded) "Hark 2" else "Hark", "${AgentKinds.CLOUD} · 恒心 接入", brand(if (embedded) "ctx:h2" else "ctx:h1", "Hark"), status,
            onOpenFull = if (embedded) ({}) else null,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp).then(if (embedded) Modifier.height(SHEET_H) else Modifier),
            note = if (embedded) MentionDeliveries.PRIVATE_CHAT else MentionDeliveries.GROUP_CHAT,
            chat = if (embedded) ({ m -> EmbeddedChat(m) }) else null,
        )
    } }
}

// 成员栏: 群里全部 Agent, 与候选同一批, 只读的另标 (AgentKinds.railTag)
private val RAIL = listOf(RailAgent("agent:k1", POLL, "${AgentKind.CLOUD_POLL.title} · ${AgentKinds.CLOUD_NOTE}", RailState.ONLINE, null, poll = true)) +
    BOTS.map { RailAgent(it.id, it.name, "${it.kind.title} · ${it.issuer} 接入", it.state, brand(it.id, it.name), tag = AgentKinds.railTag(it.joined, it.canMention).takeIf { _ -> it.joined }) }

/** 成员页 (同 App RoomMembersPage): Agent 在前, 再是群主 · 管理员与成员。 */
@Composable
private fun MembersPage() {
    Column(Modifier.fillMaxSize().padding(horizontal = PAGE_MARGIN)) {
        PageBar("成员与 Agent", onBack = {})
        SectionTitle("Agent", RAIL.size)
        RailAgentsView(RAIL, {})
        SectionTitle("群主 · 管理员", 1)
        KitRowGroup { KitRow("林", "在线", lead = { KitAvatar("林", 40.dp, Face.Person(null)) }) }
        SectionTitle(AgentKinds.MEMBERS, 2)
        KitRowGroup {
            KitRow("小明", "5 分钟前在线", lead = { KitAvatar("小明", 40.dp, Face.Person(null)) })
            KitRow("HX", "在线", lead = { KitAvatar("HX", 40.dp, Face.Person(null)) })
        }
    }
}

@OptIn(ExperimentalTestApi::class)
class MentionShotTest {
    private fun shot(dark: Boolean, name: String, test: androidx.compose.ui.test.DesktopComposeUiTest.() -> Unit = {}, body: @Composable () -> Unit) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                if (dark) {
                    AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                        WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
                    }
                } else {
                    AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        test()
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 候选() = shot(true, "09-mention-picker", { onNodeWithText(MentionGroups.AGENTS).assertExists(); onNodeWithText(POLL).assertExists(); onAllNodesWithText("Codex").assertCountEquals(0) }) { PickerRoom("@", emptyList(), true) }

    @Test fun 输入框实体() = shot(true, "09-mention-entity") { PickerRoom("请 @Hark 2 看下登录页 ", listOf("@Hark 2"), false) }

    @Test fun 投递状态() = shot(true, "09-mention-delivery", { onNodeWithText(FAILED.line).assertExists() }) { DeliveryRoom() }

    @Test fun 投递状态_亮色() = shot(false, "09-mention-delivery-light") { DeliveryRoom() }

    @Test fun 临时对话() = shot(true, "09-agent-chat", { onNodeWithText(MentionDeliveries.OPEN_FULL).assertExists() }) { DeliveryRoom(); AgentSheet(DELIVERED, true) }

    @Test fun 临时对话_失败() = shot(true, "09-agent-chat-failed", { onAllNodesWithText(FAILED.line).assertCountEquals(2) }) { DeliveryRoom(); AgentSheet(FAILED, false) }

    @Test fun 成员栏() = shot(true, "09-rail-agents", { onNodeWithText(RailState.NOT_JOINED.label).assertExists(); onNodeWithText(AgentKinds.READ_ONLY).assertExists(); onNodeWithText(POLL).assertExists() }) { MembersPage() }
}
