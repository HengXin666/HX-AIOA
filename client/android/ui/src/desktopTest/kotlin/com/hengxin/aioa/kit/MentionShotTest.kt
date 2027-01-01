package com.hengxin.aioa.kit

import com.hengxin.hxui.*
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
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.AgentLine
import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.MentionDeliveries
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionGroups
import com.hengxin.aioa.proto.MentionKind
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.proto.PresenceLine
import com.hengxin.aioa.proto.QuotaLines
import com.hengxin.aioa.proto.QuotaMeter
import com.hengxin.aioa.proto.RailState
import com.hengxin.aioa.ui.chat.AgentChatView
import com.hengxin.aioa.ui.chat.MentionDeliveryLine
import com.hengxin.aioa.ui.chat.RailAgent
import com.hengxin.aioa.ui.chat.RailAgentsView
import com.hengxin.aioa.ui.chat.keepWords
import com.hengxin.aioa.ui.chat.railQuotaFacts
import com.hengxin.aioa.ui.groupinfo.faceBrand
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 云 Agent 名称与 @ (#661): 412x915 dp 2 倍, 暗色铺内置壁纸, 亮色对照; 出到 roborazzi/chat/09-mention-*
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private val SHEET_H = 620.dp
private const val VEIL = 0.32f

private val FEATURED = AgentFeatured(listOf("claude", "codex"), listOf("hark", "grok"))
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified)
// 显示名就是主人起的名称, 不带 "HX的" 前缀; 次行写种类与谁接入 (同成员栏)
private val GROK = Who("ctx:k1", "Grok", WhoKind.Agent, Color.Unspecified, role = AgentKinds.botTag(AgentKind.CLOUD_USER, "HX"))
private val CLAUDE = Who("ctx:c1", "Claude Code", WhoKind.Agent, Color.Unspecified, role = AgentKinds.botTag(AgentKind.LOCAL, "小明"))
private val BRAND = mapOf(GROK.id to ("grok" to AgentKind.CLOUD_USER), CLAUDE.id to ("claude" to AgentKind.LOCAL), "ctx:h1" to ("hark" to AgentKind.CLOUD_USER), "ctx:g1" to ("gemini" to AgentKind.LOCAL), "ctx:x1" to ("codex" to AgentKind.LOCAL))
// 同服务端切点 agent.face (#711): 只有单独展示的产品进 face
private fun faceOf(id: String) = com.hengxin.aioa.proto.AgentFace(product = BRAND[id]?.first?.takeIf { it in FEATURED.local + FEATURED.cloud })
private fun brand(id: String, @Suppress("UNUSED_PARAMETER") name: String) = faceBrand(faceOf(id))

// 同协议 MENTION_REASON.waiting / .missed (服务端给原因, 两端只显示)
// Grok 接了网关账号, 也是桥接 (#672): 它在群里回了, 状态是已回复
private val DELIVERED = MentionDelivery(GROK.id, GROK.name, MentionState.REPLIED, "它的回复已发回本群")
private val WAITING = MentionDelivery(CLAUDE.id, CLAUDE.name, MentionState.WAITING, "它现在没在听, 上线后会收到")
private val FAILED = MentionDelivery("ctx:x1", "Codex", MentionState.FAILED, "它读不到本群或被过滤, 请接入它的人放开后再 @")
// 桥接 (#672): 同协议 MENTION_REASON.replied / .forwarded
private val REPLIED = MentionDelivery("ctx:h1", "Hark", MentionState.REPLIED, "它的回复已发回本群")
private val FORWARDED = MentionDelivery("ctx:h1", "Hark", MentionState.FORWARDED, "已经网关以接入它的人的身份转给它, 回复会发回本群")
private val HARK = Who("ctx:h1", "Hark", WhoKind.Agent, Color.Unspecified, role = AgentKinds.botTag(AgentKind.CLOUD_USER, "HX"))
private val DELIVERY = mapOf("m2" to listOf(DELIVERED), "m4" to listOf(WAITING), "m5" to listOf(FAILED), "m6" to listOf(REPLIED), "m7" to listOf(FORWARDED))
private const val ACCOUNT = "Grok 主力号"
// 嵌的对话里它用网关账号自己的名字
private val GW = Who("ca:acc_g", ACCOUNT, WhoKind.Agent, Color.Unspecified)

// 本群的 Agent (同 Web &mention 假数据): 定时巡群 1 个, 外接令牌 6 个; Hark 经网关接入是桥接 (#672): 进候选, @ 经网关转给它, 回复发回群; Gemini 我接入但没接入成功; 候选与成员栏都由 AgentKinds 的规则算
private const val POLL = "构建机器人"
private data class SBot(val id: String, val name: String, val kind: AgentKind, val issuer: String, val joined: Boolean, val canMention: Boolean, val state: RailState, val mode: String? = null)
private val BOTS = listOf(
    SBot(GROK.id, GROK.name, AgentKind.CLOUD_USER, "HX", true, true, RailState.ONLINE, "bridge"),
    SBot("ctx:h1", "Hark", AgentKind.CLOUD_USER, "HX", true, true, RailState.BUSY, "bridge"),
    SBot(CLAUDE.id, CLAUDE.name, AgentKind.LOCAL, "小明", true, true, RailState.OFFLINE),
    SBot("ctx:x1", "Codex", AgentKind.LOCAL, "小红", true, true, RailState.ONLINE),
    SBot("ctx:m1", "小明的助手", AgentKind.LOCAL, "小明", true, true, RailState.BUSY),
    SBot("ctx:g1", "Gemini", AgentKind.LOCAL, "HX", false, false, RailState.NOT_JOINED),
)
private fun bot(id: String) = BOTS.first { it.id == id }
private fun botSub(b: SBot) = "${b.kind.title} · ${AgentKinds.railTag(b.joined, b.canMention, b.mode)} · ${b.issuer} 接入"
// 群里 5 个人 (同 Web &mention 假数据): 群主是我 (HX), 成员 林, 小明, 小红, 张宇; 在线 3 个: 我, 林, 小红
private const val OWNER = "群主"
private val MEMBERS = listOf("HX" to "在线", "林" to "在线", "小明" to "5 分钟前在线", "小红" to "在线", "张宇" to "昨天在线")

private data class MPick(val id: String, val name: String, val sub: String, val kind: MentionKind)
// 候选: 只列收 @ 的 (AgentKinds.mentionable), 只读的 Codex 与没接入的 Gemini 不在; 备注写种类与谁接入
private val PICKS = listOf(MPick("all", "全体成员", "${MEMBERS.size} 人", MentionKind.All), MPick("agent:k1", POLL, AgentKinds.pollSub(true), MentionKind.Cloud)) +
    BOTS.filter { AgentKinds.mentionable(it.joined, it.canMention) }.map { MPick(it.id, it.name, "${AgentKinds.familyLabel(it.kind)} · ${AgentKinds.railTag(it.joined, it.canMention, it.mode)} · ${it.issuer} 接入", AgentKinds.mentionKind(it.kind)) } +
    MEMBERS.filter { it.first != ME.name }.map { (n, _) -> MPick("u_$n", n, AgentKinds.MEMBERS, MentionKind.Member) }

// 输入框实体同 App MentionOps.tags: 只有对上候选名的 "@名字" 才画底色
private fun marksOf(draft: String) = mentionRanges(draft, PICKS.map { "@${it.name}" }).map { draft.substring(it.first, it.last + 1) }
private val LIVE = PresenceLine.of(listOf("ctx:m1" to "小明的助手"), emptyList())!!
// 桥接 Agent 的状态行 (#681): Hark 在干活时与读写模式的小明的助手并成一段; 出错与超时单独一段带原因
private const val NOW = 1_000_000L
private val BRIDGE = "ctx:h1" to "Hark"
private fun bridgeLine(w: CtxWork) = PresenceLine.of(listOf(BRIDGE, "ctx:m1" to "小明的助手"), emptyList(), mapOf(BRIDGE.first to w), NOW)!!
private val BRIDGE_WORK = CtxWork(CtxWork.WORKING, due = NOW + 1, live = "正在执行 generate_image")
private val BRIDGE_WORKING = bridgeLine(BRIDGE_WORK)
// 输入框上方的工作轨 (#712, 同 App GroupRoomPage workRail / Web ChatAgentRail): Hark 写上游此刻在做什么, 小明的助手 (读写模式, 没有动态) 写工作中
private val BRIDGE_RAIL = PresenceLine.rail(listOf(BRIDGE, "ctx:m1" to "小明的助手"), mapOf(BRIDGE.first to BRIDGE_WORK), NOW).let { w ->
    ChatRail(w.map { Who(it.id, it.name, WhoKind.Agent, Color.Unspecified) }, w.joinToString(" · ") { it.text }, w.first().id)
}
private const val FAIL_REASON = "它回复出错 (超过 30 分钟仍未回完), 可以稍后再 @ 一次"
private val BRIDGE_FAILED = bridgeLine(CtxWork(CtxWork.FAILED, FAIL_REASON))
private val BRIDGE_TIMEOUT = bridgeLine(CtxWork(CtxWork.WORKING, due = NOW - 1))
private const val ENTITY = "请 @Claude Code 看下登录页 "

private fun handler(swipe: ((ChatMsg) -> Unit)? = null, after: (ChatMsg) -> (@Composable () -> Unit)? = { null }) = object : ChatRoomHandler {
    override suspend fun send(msg: ChatMsg) = true
    override val onSwipe: ((ChatMsg) -> Unit)? get() = swipe
    override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, brand(who.id, who.name)?.let { Face.Agent(it) } ?: fallbackFace(who)) }
    override fun after(msg: ChatMsg) = after(msg)
}

private fun baseMsgs() = listOf(
    ChatMsg("m1", LIN, "登录页改版的截图我放群文件了", "20:02", divider = "今天 20:02"),
    ChatMsg("a1", CLAUDE, "我把 #658 的改动过了一遍, 用词与 Web 一致。", "20:05"),
)

@Composable
private fun PickerRoom(draft: String, picker: Boolean) {
    val room = remember { ChatRoomState(ME) { "20:16" }.apply { baseMsgs().forEach { append(it, animate = false) }; this.draft = draft; this.marks = marksOf(draft); subtitle = LIVE } }
    val h = remember { handler() }
    ChatRoom(room, h, "HX-AIOA 反馈", count = MEMBERS.size, composerTop = { if (picker) Picks() })
}

@Composable
private fun Picks() {
    val c = Aioa.colors
    val shape = RoundedCornerShape(Liuli.radius)
    Point(MentionGroups.POINT) { Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp).fillMaxWidth().overlayGlass(shape).padding(vertical = 6.dp)) {
        MentionGroups.of(PICKS, { it.kind }, { it.id }).forEach { (_, label, items) ->
            label.takeIf { it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12, Modifier.padding(start = 14.dp, top = 8.dp, bottom = 2.dp)) }
            items.forEach { p ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    KitAvatar(p.name, 32.dp, brand(p.id, p.name)?.let { Face.Agent(it) } ?: Face.Person(null))
                    // 同 App MentionItem (#754): 备注在名字下面按段换行, 不截掉 "即时收 @"
                    Column(Modifier.weight(1f)) {
                        Text(p.name, c.text, 15, weight = FontWeight.Medium)
                        Text(keepWords(p.sub), c.textSecondary, 12, maxLines = 3)
                    }
                }
            }
        }
    } }
}

private val AT = listOf(GROK.name, CLAUDE.name, "Codex")
private const val ASK_GROK = "@Grok 帮我看下登录页的截图, 按钮间距对不对"
private const val ASK_CODEX = "@Codex 顺便更新周报"
private const val ASK_HARK = "@Hark 登录页报错帮看下原因"

// 急停开着时那条 @Hark 被拦下 (#2577): 同协议 MENTION_STATE_LABEL.paused / MENTION_REASON.paused, 危险色, 不再显示 已转发; 带 retry=resend (#2605) 给 重发
private val PAUSED = DELIVERY + ("m7" to listOf(MentionDelivery("ctx:h1", "Hark", MentionState.PAUSED, "派活已暂停 (急停), 这条没转给它; 恢复派活后再 @ 一次", MentionDelivery.RESEND)))

// 出错与超时时那条 @Hark 的投递状态也是送达失败, 同一句原因 (#681)
private fun hark7(reason: String) = DELIVERY + ("m7" to listOf(MentionDelivery("ctx:h1", "Hark", MentionState.FAILED, reason)))

@Composable
// resend (#2605): 非 null 时画 重发 按钮, 值是急停此刻开着没有 (开着时灰着)
private fun DeliveryRoom(status: String = LIVE, delivery: Map<String, List<MentionDelivery>> = DELIVERY, swipe: Boolean = false, rail: ChatRail? = null, resend: Boolean? = null) {
    val room = remember {
        ChatRoomState(ME) { "20:16" }.apply {
            (baseMsgs() + listOf(
                ChatMsg("m2", ME, ASK_GROK, "20:10", at = AT),
                ChatMsg("a2", GROK, "看了, 主按钮左右间距差 4dp, 我在对话里跟你说细节。", "20:11", replyTo = "m2"),
                ChatMsg("m4", ME, "@Claude Code 晚上跑一遍桌面测试", "20:12", at = AT),
                ChatMsg("m5", ME, ASK_CODEX, "20:13", at = AT),
                ChatMsg("m6", ME, ASK_HARK, "20:14", at = AT + "Hark"),
                ChatMsg("a6", HARK, "看了, 是登录接口返回 401 时没清旧令牌, 我在对话里给了修法。", "20:15", replyTo = "m6"),
                ChatMsg("m7", ME, "@Hark 顺便看下注册页", "20:16", at = AT + "Hark"),
            )).forEach { append(it, animate = false) }
            subtitle = status
        }
    }
    // 左滑引用即 @ (#689, 同 App GroupHandler.onSwipe + replyTo 监听): 引用这条, 输入框带上 "@名字 "
    val h = remember { handler(if (swipe) { m -> room.replyTo = m; room.draft = "@${m.who.name} " } else null) { m -> delivery[m.id]?.let { items -> { MentionDeliveryLine(items, {}, onResend = resend?.let { { _: MentionDelivery -> } }, paused = resend == true) } } } }
    ChatRoom(room, h, "HX-AIOA 反馈", count = MEMBERS.size, composerTop = { rail?.let { ChatWorkRail(it, {}) } })
}

@Composable
private fun EmbeddedChat(m: Modifier) {
    val room = remember {
        ChatRoomState(ME) { "20:16" }.apply {
            // 同 Web &mention 的假网关对话: 接入时的初始化说明与它的回复; 群里 @ 它的经网关转进这个对话 (#672), 弹层顶上回显那条群消息
            listOf(
                ChatMsg("c1", ME, "你以 \"Grok\" 的身份帮我做事: 需求只来自我在这个对话里说的话, 怎么做按你自己的判断。我给你接上持久的工具: …", "19:46", divider = "今天 19:46"),
                ChatMsg("c2", GW, "接好了: hxaioa 已登录。群里 @ 我的会转到这里, 我的回复会发回群; 要单独交代的直接在这里跟我说。", "19:47"),
                ChatMsg("c3", ME, "HX 在群「HX-AIOA 反馈」说: ${ASK_GROK.removePrefix("@Grok ")}", "20:10", divider = "20:10"),
                ChatMsg("c4", GW, "看了, 主按钮左右间距差 4dp, 我在对话里跟你说细节。", "20:11"),
            ).forEach { append(it, animate = false) }
            names = true
            hint = "发给 $ACCOUNT"
        }
    }
    val h = remember { handler() }
    Box(m) { ChatRoom(room, h, GROK.name, header = false) }
}

@Composable
private fun AgentSheet(status: MentionDelivery, embedded: Boolean, quote: String) {
    // 同 App AgentChatSheet 的 KitOverlay 底部弹层 (弹层在单独窗口里, 截图按 OverlayShotTest 画同一张琉璃面与遮罩); 嵌对话的是我接入且接了网关账号的 Grok
    val shape = RoundedCornerShape(Liuli.radius)
    val b = bot(status.id)
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = VEIL)))
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) { SheetSurface(Modifier.fillMaxWidth().padding(8.dp).overlayGlass(shape, OverlayTier.sheet)) {
        AgentChatView(
            b.name, MentionDeliveries.sub(botSub(b), if (embedded) ACCOUNT else null, b.name), status,
            onOpenFull = if (embedded) ({}) else null,
            onClose = {},
            modifier = if (embedded) Modifier.height(SHEET_H) else Modifier,
            note = MentionDeliveries.note(b.canMention, embedded || b.mode == "bridge", status.state == MentionState.FAILED),
            chat = if (embedded) ({ m -> EmbeddedChat(m) }) else null,
            quote = quote,
        )
    } }
}

// 我接入的云 Agent 行下面接额度 (#688, 同 Web 右栏 ?chatmock&rail): Grok 今日 + 周期, Hark 还在读; 别人接入的不画
private const val Q_NOW = 1_797_253_200_000L
private val QUOTA = mapOf(
    GROK.id to railQuotaFacts(QuotaLines.of(null, listOf(QuotaMeter("daily", "今日额度", 280.0, 1000.0, "token", 28.0, Q_NOW + 3 * 3_600_000L), QuotaMeter("pool", "周期额度", 9200.0, 10000.0, "token", 92.0, Q_NOW + 17 * 86_400_000L)), Q_NOW, java.time.ZoneId.of("Asia/Shanghai"))),
    "ctx:h1" to railQuotaFacts(null),
)
private const val SWIPE_ON = "看了, 主按钮左右间距差 4dp"
// 定时巡群接了网关账号 (#754): @ 已转进它的任务对话, 弹层说明写对话名 (同 Web &mention 的构建机器人)
private const val POLL_TASK = "每晚跑一遍构建并报结果"
private const val ASK_POLL = "@构建机器人 今晚的构建先跑一遍"
private val POLL_DONE = MentionDelivery("agent:k1", POLL, MentionState.DELIVERED)

@Composable
private fun PollSheet() {
    val shape = RoundedCornerShape(Liuli.radius)
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = VEIL)))
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) { SheetSurface(Modifier.fillMaxWidth().padding(8.dp).overlayGlass(shape, OverlayTier.sheet)) {
        AgentChatView(POLL, AgentKinds.pollSub(true), POLL_DONE, onOpenFull = null, onClose = {}, note = MentionDeliveries.pollNote(POLL_TASK, true), quote = ASK_POLL)
    } }
}

// 成员栏: 群里全部 Agent, 与候选同一批; 次行同 App railAgents (切点 ui.chat.agents.line): 接入人 · 类型 · 触发方式, 行尾一个状态胶囊 (#877 盲审)
private fun railOf(groups: Map<String, com.hengxin.aioa.proto.CtxAgentGroup> = emptyMap()) =
    listOf(RailAgent("agent:k1", POLL, AgentLine.of(AgentLine.OWNER, AgentKind.CLOUD_POLL, AgentLine.pollTrigger(true)), RailState.ONLINE, com.hengxin.aioa.proto.AgentFace(), poll = true)) +
        BOTS.map { RailAgent(it.id, it.name, AgentLine.of(if (it.issuer == "HX") AgentLine.ME else it.issuer, it.kind, if (it.joined) AgentLine.botTrigger(it.mode, it.canMention) else ""), it.state, faceOf(it.id), quota = QUOTA[it.id].orEmpty(), group = groups[it.id]) }
private val RAIL = railOf()
// 自助接入的分组 (#877, 切点 ui.chat.agents.group, 同 Web &group=1): Grok 与 Hark 一组, Claude Code 与小明的助手一组, 其余 (含定时巡群) 收进 "未分组"
private val RAIL_GROUPS = mapOf(
    GROK.id to com.hengxin.aioa.proto.CtxAgentGroup("HX-AIOA", "写代码", "主账号"),
    "ctx:h1" to com.hengxin.aioa.proto.CtxAgentGroup("HX-AIOA", "写代码", "主账号"),
    CLAUDE.id to com.hengxin.aioa.proto.CtxAgentGroup("HX-OA", "评审", com.hengxin.aioa.proto.AgentGroups.NONE),
    "ctx:m1" to com.hengxin.aioa.proto.CtxAgentGroup("HX-OA", "评审", com.hengxin.aioa.proto.AgentGroups.NONE),
)
private val RAIL_GROUPED = railOf(RAIL_GROUPS)

/** 成员页 (同 App RoomMembersPage): Agent 段在前, 再是一段群成员 (群主排前带身份标, 同 Web 右栏)。 */
@Composable
private fun MembersPage(rail: List<RailAgent> = RAIL, folded: Set<String> = emptySet()) {
    Column(Modifier.fillMaxSize().padding(horizontal = PAGE_MARGIN)) {
        PageBar("成员与 Agent", onBack = {})
        SectionTitle("Agent", rail.size)
        RailAgentsView(rail, {}, folded = folded)
        SectionTitle(MentionGroups.MEMBERS, MEMBERS.size)
        KitRowGroup { MEMBERS.forEach { (n, s) -> KitRow(n, s, tags = if (n == ME.name) listOf(KitTag(OWNER)) else emptyList(), lead = { KitAvatar(n, 40.dp, Face.Person(null)) }) } }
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

    @Test fun 候选() = shot(true, "09-mention-picker", { onNodeWithText(MentionGroups.AGENTS).assertExists(); onNodeWithText(MentionGroups.MEMBERS).assertExists(); onNodeWithText(POLL).assertExists(); onNodeWithText("Hark").assertExists(); onAllNodesWithText("Gemini").assertCountEquals(0); onNodeWithText("张宇").assertExists() }) { PickerRoom("@", true) }

    @Test fun 输入框实体() = shot(true, "09-mention-entity", { assertEquals(listOf("@Claude Code"), marksOf(ENTITY)); assertEquals(emptyList<String>(), marksOf("请 @Gemini 看下")) }) { PickerRoom(ENTITY, false) }

    @Test fun 投递状态() = shot(true, "09-mention-delivery", { onNodeWithText(FAILED.line).assertExists() }) { DeliveryRoom() }

    @Test fun 投递状态_亮色() = shot(false, "09-mention-delivery-light") { DeliveryRoom() }

    // Multica 排法下自己发的 @ 的投递状态也靠右 (同 Web MentionDelivery.tsx 两种排法都 items-end)
    @Test fun 投递状态_Multica靠右() = shot(true, "09-mention-delivery-multica", {
        onNodeWithText(FAILED.line).assertExists()
        // 短的一行 (等它来取) 才看得出左右: 靠右时 "@名字 · " 在屏幕右半边, 跟正文靠左时贴着正文左缘
        val chip = onNodeWithText("@${WAITING.name} · ").fetchSemanticsNode().boundsInRoot
        assertTrue(chip.left > W * SCALE / 2, "投递状态靠右, 不跟正文靠左: left=${chip.left}")
    }) { CompositionLocalProvider(LocalChatLook provides ChatLook.Multica) { DeliveryRoom() } }

    @Test fun 桥接工作中() = shot(true, "09-bridge-working", { onNodeWithText("Hark, 小明的助手 工作中").assertExists(); onNodeWithText("Hark: 正在执行 generate_image · 小明的助手 工作中").assertExists() }) { DeliveryRoom(BRIDGE_WORKING, rail = BRIDGE_RAIL) }

    @Test fun 桥接出错() = shot(true, "09-bridge-failed", { onNodeWithText("Hark 出错: $FAIL_REASON", substring = true).assertExists(); onNodeWithText("${MentionState.FAILED.label}: $FAIL_REASON", substring = true).assertExists() }) { DeliveryRoom(BRIDGE_FAILED, hark7(FAIL_REASON)) }

    @Test fun 急停拦下() = shot(true, "09-mention-paused", {
        assertTrue(onAllNodesWithText(MentionState.PAUSED.label).fetchSemanticsNodes().isNotEmpty(), "拦下的 @ 写 已拦下"); onAllNodesWithText(MentionState.FORWARDED.label).assertCountEquals(0)
        onNodeWithText(MentionDelivery.RESEND_ACTION).assertExists(); onNodeWithText(MentionDelivery.RESEND_PAUSED).assertExists() // #2605: 急停开着 重发 灰着并提示
    }) { DeliveryRoom(delivery = PAUSED, resend = true) }

    @Test fun 急停拦下_亮色() = shot(false, "09-mention-paused-light", { assertTrue(onAllNodesWithText(MentionState.PAUSED.label).fetchSemanticsNodes().isNotEmpty()) }) { DeliveryRoom(delivery = PAUSED, resend = true) }

    // #2605: 主人关掉暂停后 重发 可点, 没有提示行
    @Test fun 急停关后可重发() = shot(true, "09-mention-resend", { onNodeWithText(MentionDelivery.RESEND_ACTION).assertExists(); onAllNodesWithText(MentionDelivery.RESEND_PAUSED).assertCountEquals(0) }) { DeliveryRoom(delivery = PAUSED, resend = false) }

    @Test fun 桥接超时() = shot(false, "09-bridge-timeout", { onNodeWithText("Hark 掉线: ${CtxWork.TIMEOUT_REASON}", substring = true).assertExists() }) { DeliveryRoom(BRIDGE_TIMEOUT, hark7(CtxWork.TIMEOUT_REASON)) }

    @Test fun 临时对话() = shot(true, "09-agent-chat", { onNodeWithText(MentionDeliveries.OPEN_FULL).assertExists(); onNodeWithText("网关账号 $ACCOUNT", substring = true).assertExists(); onNodeWithContentDescription("关闭").assertExists(); onNodeWithText(MentionDeliveries.echo(ASK_GROK), substring = true).assertExists(); assertTrue(onAllNodesWithText(MentionState.REPLIED.label, substring = true).fetchSemanticsNodes().size >= 2); assertTrue(onAllNodesWithText(ACCOUNT).fetchSemanticsNodes().isNotEmpty()) }) { DeliveryRoom(); AgentSheet(DELIVERED, true, ASK_GROK) }

    @Test fun 临时对话_失败() = shot(true, "09-agent-chat-failed", { onAllNodesWithText(FAILED.line).assertCountEquals(1); onNodeWithText(MentionDeliveries.echo(ASK_CODEX), substring = true).assertExists(); onAllNodesWithText(FAILED.reason!!, substring = true).assertCountEquals(2); onAllNodesWithText(MentionDeliveries.GROUP_CHAT, substring = true).assertCountEquals(0) }) { DeliveryRoom(); AgentSheet(FAILED, false, ASK_CODEX) }

    @Test fun 临时对话_桥接() = shot(true, "09-agent-chat-bridge", { onNodeWithText(MentionDeliveries.GATEWAY_CHAT, substring = true).assertExists(); assertTrue(onAllNodesWithText(MentionState.REPLIED.label, substring = true).fetchSemanticsNodes().size >= 2) }) { DeliveryRoom(); AgentSheet(REPLIED, false, ASK_HARK) }

    @Test fun 临时对话_定时巡群() = shot(true, "09-agent-chat-patrol", { onNodeWithText(MentionDeliveries.pollNote(POLL_TASK, true), substring = true).assertExists(); onAllNodesWithText(MentionDeliveries.GROUP_CHAT, substring = true).assertCountEquals(0) }) { DeliveryRoom(); PollSheet() }

    @Test fun 成员栏_额度_亮色() = shot(false, "09-rail-quota-light", { onNodeWithText("剩 72% · 00:00 刷新").assertExists(); onNodeWithText(QuotaLines.LOADING).assertExists() }) { MembersPage() }

    // 左滑引用 (#689, 切点 ui.chat.message.swipe): 拖到一半整行跟手, 右侧露出回复键; 松手后引用这条, 输入框带上 @
    @Test fun 左滑中() = shot(true, "09-swipe-quote", { onNodeWithText(SWIPE_ON, substring = true).performTouchInput { down(center); moveBy(Offset(-24f, 0f)); moveBy(Offset(-120f, 0f)); moveBy(Offset(-60f, 0f)) }; mainClock.advanceTimeBy(100) }) { DeliveryRoom(swipe = true) }

    @Test fun 左滑引用后() = shot(true, "09-swipe-quoted", { onNodeWithText(SWIPE_ON, substring = true).performTouchInput { down(center); moveBy(Offset(-24f, 0f)); moveBy(Offset(-180f, 0f)); up() }; mainClock.advanceTimeBy(SETTLE_MS); assertTrue(onAllNodesWithText("@Grok ").fetchSemanticsNodes().any { it.config.getOrNull(SemanticsProperties.TextSelectionRange) == TextRange(6) }, "输入框带上 @Grok, 光标在它后面") }) { DeliveryRoom(swipe = true) }

    @Test fun 左滑引用后_亮色() = shot(false, "09-swipe-quoted-light", { onNodeWithText(SWIPE_ON, substring = true).performTouchInput { down(center); moveBy(Offset(-24f, 0f)); moveBy(Offset(-180f, 0f)); up() }; mainClock.advanceTimeBy(SETTLE_MS) }) { DeliveryRoom(swipe = true) }

    @Test fun 成员栏() = shot(true, "09-rail-agents", { onNodeWithText(RailState.NOT_JOINED.label).assertExists(); assertTrue(RAIL.count { "桥接" in it.sub } == 2, "次行写触发方式 (#877 盲审, 同 Web)"); onAllNodesWithText(AgentLine.TRIGGER.getValue("bridge")).assertCountEquals(0); onNodeWithText(POLL).assertExists(); onNodeWithText("张宇").assertExists(); onNodeWithText(OWNER).assertExists() }) { MembersPage() }
    // 成员与 Agent 按分组 (#877 盲审, 切点 ui.chat.agents.group): 组头次级色小一号, 没分组的收进最后一组 "未分组 (N)"; 亮 / 暗, 再一张折叠
    @Test fun 成员栏分组() = shot(true, "09-rail-agents-grouped", { onNodeWithText("HX-AIOA (2)").assertExists(); onNodeWithText("HX-OA (2)").assertExists(); onNodeWithText("未分组 (3)").assertExists() }) { MembersPage(RAIL_GROUPED) }
    @Test fun 成员栏分组亮色() = shot(false, "09-rail-agents-grouped-light") { MembersPage(RAIL_GROUPED) }
    @Test fun 成员栏分组折叠() = shot(false, "09-rail-agents-grouped-folded", { onNodeWithText("HX-OA (2)").assertExists(); onAllNodesWithText(CLAUDE.name).assertCountEquals(0) }) { MembersPage(RAIL_GROUPED, setOf(RAIL_GROUPS.getValue(CLAUDE.id).key)) }
}
