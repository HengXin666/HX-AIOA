package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AgentPhase
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.kit.ChatMotion
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatRoom
import com.hengxin.aioa.kit.ChatRoomHandler
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.ChatToolCard
import com.hengxin.aioa.kit.ChatToolState
import com.hengxin.aioa.kit.DockedAgent
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.LocalChatMotion
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import com.hengxin.aioa.kit.frameDelay
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.kit.raisedSkin

private val ME = Who("me", "我", WhoKind.Me, Color(0xFF9DB4FF))
private val ALICE = Who("alice", "Alice", WhoKind.Person, Color(0xFF7DD3FC), role = "群主")
private val ZHOU = Who("zhou", "老周", WhoKind.Person, Color(0xFFFBBF24))
private val CODEX = Who("codex", "Codex", WhoKind.Agent, Color(0xFFFF6A3D), role = "Agent")
private val CLAUDE = Who("claude", "Claude", WhoKind.Agent, Color(0xFFA78BFA), "sparkles", role = "Agent")
private val NAS = Who("nas", "巡检", WhoKind.Agent, Color(0xFF34D3B4), role = "Agent")

private const val REPLY = "Neon.kt 看完了, 光晕三层没问题, 环的两层窄光晕刚好。\n\n两点建议: 分段条的淡光再降一点; Fonts.kt 里大字的常规字重映射到 Light 是对的, 大数字更利落。"

/**
 * 群聊样张, 也是插件接入 [ChatRoom] 的范例: 这里的 "插件" 只是一段写好的时间线 (按帧时钟走, 截动图可复现),
 * 真插件把它换成网络收发即可。也演示通用扩展: 运行中停止钮 (running / onStop), + 号托盘 (extras),
 * 自定义正文 (content, 工具卡片), 标题栏下的常驻条 (banner)。
 */
@Composable
fun ChatDemo(script: Boolean = true, motion: ChatMotion = ChatMotion.Soft) = CompositionLocalProvider(LocalChatMotion provides motion) {
    val room = remember {
        ChatRoomState(ME) { "20:15" }.apply {
            listOf(
                ChatMsg("m1", ALICE, "晚上那个 PR 大家看了吗?", "20:02"),
                ChatMsg("m2", ZHOU, "我看了一半, 卡在 Neon.kt", "20:12"),
                ChatMsg("m3", ME, "光晕那块我也拿不准", "20:13"),
                ChatMsg("m3b", ME, "尤其是暗色下", "20:13"),
                ChatMsg("m4", ALICE, "@Codex 帮忙过一遍", "20:14"),
                ChatMsg("m5", ME, "好, 它在跑了", "20:14", replyTo = "m4"),
            ).forEach { append(it, animate = false) }
            subtitle = "5 人在线"
        }
    }
    fun docked(codex: Boolean) {
        room.docked = listOf(
            DockedAgent(CODEX, codex, if (codex) "审 PR #231" else "待命"),
            DockedAgent(CLAUDE, true, "整理 #230 评论"),
            DockedAgent(NAS, false, "每小时巡检一次"),
        )
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg): Boolean { frameDelay(600); return true }
            override fun actions(msg: ChatMsg) = listOf(
                ChatAction("forward", "转发") {},
                ChatAction("star", "收藏") {},
                ChatAction("list-checks", "多选") {},
            ) + if (msg.who.id == ME.id) listOf(ChatAction("undo-2", "撤回") { room.remove(msg.id) })
            else listOf(ChatAction("trash-2", "删除", danger = true) { room.remove(msg.id) })
            override fun onStop() { room.running = false; room.agent("a1").post(AgentPhase.Idle); room.toast("已停止") }
            override fun extras() = listOf(
                ChatAction("image", "图片") {},
                ChatAction("file", "文件") {},
                ChatAction("message-square-plus", "新建对话") {},
                ChatAction("layers", "会话") {},
            )
            // 回复写完后正文换成自定义画法: 先一张工具卡片, 再是正文; 流式输出期间仍用默认文字
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? {
                if (msg.id != "a1" || msg.streaming) return null
                return { fg: Color ->
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ChatToolCard("gradle desktopTest", ChatToolState.Done, fg, "BUILD SUCCESSFUL, 128 个测试通过")
                        Paragraph(msg.text, fg, 15)
                    }
                }
            }
        }
    }
    LaunchedEffect(Unit) { docked(false) }

    if (script) LaunchedEffect(Unit) {
        val t0 = withFrameMillis { it }
        suspend fun at(ms: Long) { while (withFrameMillis { it } - t0 < ms) Unit }
        at(600); room.subtitle = "Alice 正在输入…"; room.live = true; room.typing = ALICE
        at(2200); room.append(ChatMsg("m6", ALICE, "它说十分钟内给结论", "20:15")); room.typing = null; room.subtitle = "5 人在线"; room.live = false
        val draft = "顺便让它看下字体"
        for (i in 1..draft.length) { at(2800L + i * 70); room.draft = draft.take(i) }
        // 演示里替用户按发送: 与界面上点发送走同一条路 (先插 "发送中", 再交给 handler.send)
        at(3600); room.draft = ""; room.append(ChatMsg("s0", ME, draft, "20:15"))
        at(4300)
        val st = room.agent("a1")
        room.append(ChatMsg("a1", CODEX, "", "20:16", streaming = true)); docked(true)
        room.running = true; room.hint = "运行中, 发送会插话给 Codex"
        st.post(AgentPhase.Thinking); room.subtitle = "Codex 思考中"; room.live = true
        at(5000); st.post(AgentPhase.Reading("Neon.kt")); room.subtitle = "Codex 正在读文件"
        at(5600); st.post(AgentPhase.Reading("Chart.kt")); at(5700); st.post(AgentPhase.Reading("Fonts.kt"))
        at(6400); st.post(AgentPhase.Tool("gradle desktopTest")); room.subtitle = "Codex 正在跑测试"
        at(7600); st.post(AgentPhase.Writing); room.subtitle = "Codex 正在回复"
        // 每 80ms 并一批字进来, 不逐字刷新
        val chunks = REPLY.chunked(6)
        chunks.indices.forEach { i -> at(7700L + i * 80); room.stream("a1", chunks.take(i + 1).joinToString("")) }
        at(9800); room.stream("a1", REPLY, done = true); st.post(AgentPhase.Idle); docked(false); room.subtitle = "5 人在线"; room.live = false
        room.running = false; room.hint = "发消息"
        at(10400); room.menuFor = "m6"
        at(11600); room.menuFor = null; room.toast("已复制")
        at(13000); room.dockPick = "claude"
        at(14200); room.dockPick = null; room.flash = "m4" to 1
        at(15200); room.remove("m3b")
        at(15600); room.extrasOpen = true
    }

    ChatRoom(room, handler, "AIOA 设计组", 5, banner = { DemoBanner(room.running) })
}

/** 常驻条范例: 当前话题 + 在跑的数量, 点开切换 (云 Agent 用它放会话切换)。 */
@Composable
private fun DemoBanner(running: Boolean) {
    val c = Aioa.colors
    Row(
        Modifier.padding(horizontal = 12.dp, vertical = 4.dp).raisedSkin(RoundedCornerShape(percent = 50)).pressable {}.padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon("layers", c.textSecondary, 14.dp)
        Text("话题: PR #231 审查", c.text, 12)
        if (running) Text("1 个在跑", c.accent, 12)
        Icon("chevron-down", c.textSecondary, 14.dp)
    }
}
