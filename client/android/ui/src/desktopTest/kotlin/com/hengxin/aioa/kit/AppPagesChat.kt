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
import com.hengxin.aioa.proto.MentionKind

// 复刻 app/.../ui/chat/GroupRoomPage: 群聊只写适配层, 页面就是 kit 的 ChatRoom
private val ME = Who("me", "我", WhoKind.Me, Color(0xFF9DB4FF))
private val ALICE = Who("alice", "Alice", WhoKind.Person, Color(0xFF7DD3FC), role = "群主")
private val ZHOU = Who("zhou", "老周", WhoKind.Person, Color(0xFFFBBF24))
private val CODEX = Who("codex", "Codex", WhoKind.Agent, Color(0xFFFF6A3D), role = AgentKinds.CLOUD)
private val CLAUDE = Who("claude", "Claude", WhoKind.Agent, Color(0xFFA78BFA), "sparkles", role = AgentKinds.CLOUD)
private val XM_BOT = Who("ctx:g1", "小明的 Claude Code", WhoKind.Agent, Color(0xFFA78BFA), role = AgentKinds.localTag("小明"))

private const val REPLY = "Neon.kt 看完了, 光晕三层没问题, 环的两层窄光晕刚好。\n\n两点建议: 分段条的淡光再降一点; 大字的常规字重映射到 Light 是对的, 大数字更利落。"

/** 群聊: 真人与 Agent 混排, 引用, 跨天分隔, 停靠的 Agent。 */
@Composable
fun GroupChatPage() {
    val room = remember {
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
    }
    val handler = remember { object : ChatRoomHandler { override suspend fun send(msg: ChatMsg) = true; override fun avatar(who: Who): @Composable (androidx.compose.ui.unit.Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) } } }
    ChatRoom(room, handler, "HX-AIOA 开发", count = 5)
}

private data class Pick(val name: String, val sub: String, val kind: MentionKind)

private val PICKS = listOf(
    Pick("全体成员", "5 人", MentionKind.All),
    Pick("Codex", AgentKinds.CLOUD_NOTE, MentionKind.Cloud),
    Pick("小明的 Claude Code", AgentKinds.issuedBy("小明"), MentionKind.Local),
    Pick("Alice", "群主", MentionKind.Member),
    Pick("老周", "成员", MentionKind.Member),
)

/** 群聊里输入 "@": 复刻 app/.../ui/chat/MentionList, 分组 全体 (无组头) / 云 Agent / 本地 Agent / 成员 (#436); 消息上本地 Agent 标 "本地 Agent · 小明的"。 */
@Composable
fun GroupChatMentionPage() {
    val room = remember {
        ChatRoomState(ME) { "20:16" }.apply {
            listOf(
                ChatMsg("m1", ALICE, "晚上那个 PR 大家看了吗?", "20:02", divider = "今天 20:02"),
                ChatMsg("a1", XM_BOT, "我把 #436 的改动过了一遍, 用词与 Web 一致。", "20:10"),
                ChatMsg("a2", CODEX, REPLY, "20:14"),
            ).forEach { append(it, animate = false) }
            subtitle = "小明的 Claude Code (本地 Agent, 小明 颁发) 在读"
            draft = "@"
        }
    }
    val handler = remember { object : ChatRoomHandler { override suspend fun send(msg: ChatMsg) = true; override fun avatar(who: Who): @Composable (androidx.compose.ui.unit.Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) } } }
    ChatRoom(room, handler, "HX-AIOA 开发", count = 5, composerTop = { MentionPicks() })
}

@Composable
private fun MentionPicks() {
    val c = Aioa.colors
    val shape = RoundedCornerShape(Liuli.radius)
    Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp).fillMaxWidth().overlayGlass(shape).padding(vertical = 6.dp)) {
        AgentKinds.groups(PICKS) { it.kind }.forEach { (kind, items) ->
            AgentKinds.label(kind).takeIf { it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12, Modifier.padding(start = 14.dp, top = 8.dp, bottom = 2.dp)) }
            items.forEach { p ->
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 6.dp).clip(RoundedCornerShape(AioaShape.control)).padding(horizontal = 8.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    KitAvatar(p.name, 32.dp, Face.Agent(brandOf(p.name)))
                    Box(Modifier.weight(1f)) { Text(p.name, c.text, 15, weight = FontWeight.Medium) }
                    Text(p.sub, c.textSecondary, 12)
                }
            }
        }
    }
}
