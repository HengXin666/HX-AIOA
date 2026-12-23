package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.MentionGroups
import com.hengxin.aioa.proto.MentionKind
import com.hengxin.aioa.proto.Unread
import com.hengxin.aioa.proto.UnreadState
import com.hengxin.hxui.*

// 复刻 app/.../ui/chat/GroupRoomPage: 群聊只写适配层, 页面就是 kit 的 ChatRoom
private val ME = Who("me", "我", WhoKind.Me, Color(0xFF9DB4FF))
private val ALICE = Who("alice", "Alice", WhoKind.Person, Color(0xFF7DD3FC), role = "群主")
private val ZHOU = Who("zhou", "老周", WhoKind.Person, Color(0xFFFBBF24))
private val CODEX = Who("codex", "Codex", WhoKind.Agent, Color(0xFFFF6A3D), role = AgentKinds.CLOUD)
private val CLAUDE = Who("claude", "Claude", WhoKind.Agent, Color(0xFFA78BFA), "sparkles", role = AgentKinds.CLOUD)
private val XM_BOT = Who("ctx:g1", "小明的 Claude Code", WhoKind.Agent, Color(0xFFA78BFA), role = AgentKinds.botTag(com.hengxin.aioa.proto.AgentKind.LOCAL, "小明"))
// 同 App GroupRoom (#586): 身份标按消息上盖的种类; 令牌已结束又没盖种类的旧消息只写 Agent
private val HARK_BOT = Who("ctx:g2", "恒心的 Hark", WhoKind.Agent, Color(0xFF7DD3FC), role = AgentKinds.botTag(AgentKinds.sourceKind(AgentKinds.SOURCE_CTX, "cloud-user"), "恒心"))
private val OLD_BOT = Who("ctx:g9", "老周的助手", WhoKind.Agent, Color(0xFFFBBF24), role = AgentKinds.botTag(AgentKinds.sourceKind(AgentKinds.SOURCE_CTX, null), null))
private val XY_BOT = Who("ctx:g3", "小雨的 Gemini", WhoKind.Agent, Color(0xFF34D399), role = AgentKinds.botTag(com.hengxin.aioa.proto.AgentKind.LOCAL, "小雨"))
// 同 App 群聊 (#711): 服务端解析的 face 只带单独展示的产品 (清单同协议 FEATURED_PRODUCTS), Gemini 没单独展示画通用图标, 老周的令牌已结束画兜底
private val READING = mapOf(XM_BOT.id to ("claude" to com.hengxin.aioa.proto.AgentKind.LOCAL), HARK_BOT.id to ("hark" to com.hengxin.aioa.proto.AgentKind.CLOUD_USER), XY_BOT.id to ("gemini" to com.hengxin.aioa.proto.AgentKind.LOCAL))
private val SHOT_FEATURED = com.hengxin.aioa.proto.AgentFeatured(listOf("claude", "codex", "antigravity", "opencode", "pi", "dsh", "omp"), listOf("hark", "grok", "muse"))

/** #711: 恒心的 Hark 由接入人设过的头像 (截图用色块), 消息头, @ 候选, 成员与 Agent, 管理面板同一张。 */
internal const val HARK_PHOTO = 3

private const val REPLY = "Neon.kt 看完了, 光晕三层没问题, 环的两层窄光晕刚好。\n\n两点建议: 分段条的淡光再降一点; 大字的常规字重映射到 Light 是对的, 大数字更利落。"

/** 群聊: 真人与 Agent 混排, 引用, 跨天分隔, 停靠的 Agent。 */
@Composable
fun GroupChatPage(state: ChatRoomState? = null) {
    val room = state ?: remember { groupChatRoom() }
    val handler = remember { object : ChatRoomHandler { override suspend fun send(msg: ChatMsg) = true; override fun avatar(who: Who): @Composable (androidx.compose.ui.unit.Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) } } }
    ChatRoom(room, handler, "HX-AIOA 开发", count = 5)
}

/** 群聊截图的会话状态; 动效帧 (动效_群聊发送) 拿它在截图中途追加自己发的一条。 */
internal fun groupChatRoom(): ChatRoomState =
        ChatRoomState(ME) { "20:16" }.apply {
            listOf(
                ChatMsg("m1", ALICE, "晚上那个 PR 大家看了吗?", "20:02", divider = "今天 20:02"),
                ChatMsg("m2", ZHOU, "我看了一半, 卡在 Neon.kt", "20:12"),
                ChatMsg("m3", ME, "光晕那块我也拿不准", "20:13"),
                ChatMsg("m3b", ME, "尤其是暗色下", "20:13"),
                ChatMsg("m4", ALICE, "@Codex 帮忙过一遍", "20:14"),
                ChatMsg("m5", ME, "好, 它在跑了", "20:14", replyTo = "m4"),
                ChatMsg("a1", CODEX, REPLY, "20:16"),
            ).forEach { append(it, animate = false) }
            subtitle = "5 人在线"
            badge = 3
            // 输入框有字: 截图里能看到发送键 (白实心圆钮)
            draft = "我也看看"
            docked = listOf(DockedAgent(CODEX, false, "待命"), DockedAgent(CLAUDE, true, "整理 #230 评论"))
        }

/** 动效帧里 "我" 发出的一条。 */
internal fun groupChatSent(id: String, text: String, state: SendState) = ChatMsg(id, ME, text, "20:16", state = state)

private val UNREAD_TEXTS = listOf("PR 合了, 大家拉一下 main", "安卓构建绿了", "截图我放评论里了", "@我 帮忙看下第 3 张", "分隔线颜色是不是太亮", "我觉得刚好", "那就先这样", "晚点我再跑一遍桌面测试", "盲审排上了吗", "排上了, 明早出结果", "我把 Web 的截图也补上", "两端用词对齐了", "那我先合 Web 那边", "等安卓构建绿了再说")

/** 打开群停在第一条未读 (#399): 上面 6 条已读, 下面 14 条未读 (超过一屏, 右下报 "14 条新消息"); above 时未读开头不在本地, 停在底部, 右上 "n+ 条未读"。 */
@Composable
fun GroupChatUnreadPage(above: Boolean = false) {
    val room = remember {
        ChatRoomState(ME) { "20:30" }.apply {
            val read = listOf(
                ChatMsg("r1", ALICE, "晚上那个 PR 大家看了吗?", "20:02", divider = "今天 20:02"),
                ChatMsg("r2", ZHOU, "我看了一半, 卡在 Neon.kt", "20:12"),
                ChatMsg("r3", ME, "光晕那块我也拿不准", "20:13"),
                ChatMsg("r4", ALICE, "@Codex 帮忙过一遍", "20:14"),
                ChatMsg("r5", CODEX, REPLY, "20:16"),
                ChatMsg("r6", ME, "好, 我先去吃饭", "20:17"),
            )
            val fresh = UNREAD_TEXTS.mapIndexed { i, t -> ChatMsg("n$i", if (i % 2 == 0) ALICE else ZHOU, t, "21:${10 + i}", divider = if (i == 0) "21:00" else "") }
            (if (above) fresh else read + fresh).forEach { append(it, animate = false) }
            subtitle = "5 人在线"
            if (above) unreadAbove = Unread.aboveLabel(UnreadState(60, null, loaded = false, exact = false)) else { unreadLine = "n0"; land("n0") }
        }
    }
    val handler = remember { object : ChatRoomHandler { override suspend fun send(msg: ChatMsg) = true; override fun avatar(who: Who): @Composable (androidx.compose.ui.unit.Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) } } }
    ChatRoom(room, handler, "HX-AIOA 开发", count = 5)
}

private const val HARK_PICK = "ctx:2"

private data class Pick(val id: String, val name: String, val sub: String, val kind: MentionKind)

private val PICKS = listOf(
    Pick("all", "全体成员", "5 人", MentionKind.All),
    Pick("agent:k1", "Codex", AgentKinds.CLOUD_NOTE, MentionKind.Cloud),
    Pick("ctx:2", "恒心的 Hark", AgentKinds.issuedBy("恒心"), AgentKinds.mentionKind(com.hengxin.aioa.proto.AgentKind.CLOUD_USER)),
    Pick("ctx:1", "小明的 Claude Code", AgentKinds.issuedBy("小明"), AgentKinds.mentionKind(com.hengxin.aioa.proto.AgentKind.LOCAL)),
    Pick("ctx:9", "老周的助手", AgentKinds.issuedBy("老周"), AgentKinds.mentionKind(null)),
    Pick("u_alice", "Alice", "群主", MentionKind.Member),
    Pick("u_xm", "小明", "成员", MentionKind.Member),
    Pick("u_zhou", "老周", "成员", MentionKind.Member),
)


/** 群聊里输入 "@": 复刻 app/.../ui/chat/MentionList, 分组 全体 (无组头) / 云 Agent / 本地 Agent / 成员按工作区 / 其他成员 (#399); 消息上本地 Agent 标 "本地 Agent · 小明 接入"。 */
@Composable
fun GroupChatMentionPage(picker: Boolean = true, custom: Boolean = false) {
    val room = remember {
        ChatRoomState(ME) { "20:16" }.apply {
            listOf(
                ChatMsg("m1", ALICE, "晚上那个 PR 大家看了吗?", "20:02", divider = "今天 20:02"),
                ChatMsg("a1", XM_BOT, "我把 #436 的改动过了一遍, 用词与 Web 一致。", "20:10"),
                ChatMsg("a3", HARK_BOT, "周报草稿放群文件了, 按模块分了三段", "20:12"),
                ChatMsg("a5", XY_BOT, "测试用例跑完了, 两条按时钟的跳过", "20:12"),
                ChatMsg("a4", OLD_BOT, "上周的构建日志我归档了", "20:13"),
                ChatMsg("a2", CODEX, REPLY, "20:14"),
            ).forEach { append(it, animate = false) }
            subtitle = AgentKinds.readersLine(listOf(Triple("小明的 Claude Code", com.hengxin.aioa.proto.AgentKind.LOCAL, "小明"), Triple("恒心的 Hark", com.hengxin.aioa.proto.AgentKind.CLOUD_USER, "恒心"))).orEmpty()
            draft = if (picker) "@" else ""
        }
    }
    val handler = remember { object : ChatRoomHandler { override suspend fun send(msg: ChatMsg) = true; override fun avatar(who: Who): @Composable (androidx.compose.ui.unit.Dp) -> Unit = { size -> KitAvatar(who.name, size, READING[who.id]?.let { (p, _) -> Face.Agent(com.hengxin.aioa.ui.groupinfo.faceBrand(com.hengxin.aioa.proto.AgentFace(product = p.takeIf { it in SHOT_FEATURED.local + SHOT_FEATURED.cloud })), samplePhoto(HARK_PHOTO).takeIf { custom && who.id == HARK_BOT.id }) } ?: fallbackFace(who)) } } }
    ChatRoom(room, handler, "HX-AIOA 开发", count = 5, composerTop = { if (picker) MentionPicks(custom) })
}

@Composable
private fun MentionPicks(custom: Boolean = false) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(Liuli.radius)
    Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp).fillMaxWidth().overlayGlass(shape).padding(vertical = 6.dp)) {
        MentionGroups.of(PICKS, { it.kind }, { it.id }).forEach { (_, label, items) ->
            label.takeIf { it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12, Modifier.padding(start = 14.dp, top = 8.dp, bottom = 2.dp)) }
            items.forEach { p ->
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 6.dp).clip(RoundedCornerShape(AioaShape.control)).padding(horizontal = 8.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    KitAvatar(p.name, 32.dp, Face.Agent(brandOf(p.name), samplePhoto(HARK_PHOTO).takeIf { custom && p.id == HARK_PICK }))
                    Box(Modifier.weight(1f)) { Text(p.name, c.text, 15, weight = FontWeight.Medium) }
                    Text(p.sub, c.textSecondary, 12)
                }
            }
        }
    }
}

private const val HARK_AVATAR = "av_agent_hark"
// 成员与 Agent (同 App RoomMembersPage 的 Agent 段, 复用 RailAgentsView): 与上面群聊同一批 Agent, 恒心的 Hark 设过图时画同一张 (#711)
private val MEMBER_AGENTS = listOf(
    com.hengxin.aioa.ui.chat.RailAgent(HARK_BOT.id, HARK_BOT.name, AgentKinds.railSub(com.hengxin.aioa.proto.AgentKind.CLOUD_USER, "恒心"), com.hengxin.aioa.proto.RailState.ONLINE, com.hengxin.aioa.proto.AgentFace(HARK_AVATAR, "hark")),
    com.hengxin.aioa.ui.chat.RailAgent(XM_BOT.id, XM_BOT.name, AgentKinds.railSub(com.hengxin.aioa.proto.AgentKind.LOCAL, "小明"), com.hengxin.aioa.proto.RailState.ONLINE, com.hengxin.aioa.proto.AgentFace(product = "claude")),
    com.hengxin.aioa.ui.chat.RailAgent(XY_BOT.id, XY_BOT.name, AgentKinds.railSub(com.hengxin.aioa.proto.AgentKind.LOCAL, "小雨"), com.hengxin.aioa.proto.RailState.OFFLINE, com.hengxin.aioa.proto.AgentFace()),
)

/** 群成员页的 Agent 段: custom 时恒心的 Hark 画接入人设的图, 否则画产品品牌。 */
@Composable
fun GroupMembersAgentsPage(custom: Boolean = true) {
    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Agent · ${MEMBER_AGENTS.size}", Aioa.colors.textSecondary, 13)
        com.hengxin.aioa.ui.chat.RailAgentsView(MEMBER_AGENTS, {}, photo = { id -> samplePhoto(HARK_PHOTO).takeIf { custom && id == HARK_AVATAR } })
    }
}
