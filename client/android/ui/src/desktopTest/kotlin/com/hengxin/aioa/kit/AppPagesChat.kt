package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color

// 复刻 app/.../ui/chat/GroupRoomPage: 群聊只写适配层, 页面就是 kit 的 ChatRoom
private val ME = Who("me", "我", WhoKind.Me, Color(0xFF9DB4FF))
private val ALICE = Who("alice", "Alice", WhoKind.Person, Color(0xFF7DD3FC), role = "群主")
private val ZHOU = Who("zhou", "老周", WhoKind.Person, Color(0xFFFBBF24))
private val CODEX = Who("codex", "Codex", WhoKind.Agent, Color(0xFFFF6A3D), role = "Agent")
private val CLAUDE = Who("claude", "Claude", WhoKind.Agent, Color(0xFFA78BFA), "sparkles", role = "Agent")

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
    val handler = remember { object : ChatRoomHandler { override suspend fun send(msg: ChatMsg) = true } }
    ChatRoom(room, handler, "HX-AIOA 开发", count = 5)
}
