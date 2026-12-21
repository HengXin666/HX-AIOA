package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.Constants
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.AgentLine
import com.hengxin.aioa.proto.CtxPollAgent
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTagChip
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.color
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.groupinfo.AgentGlyph
import com.hengxin.aioa.ui.groupinfo.GiNote

private const val GLYPH = 28
private const val POLL_FACE = 40

/** Agent 的颜色: 按在群里的顺序轮换图表色。 */
@Composable
fun agentTone(i: Int): Color {
    val p = hxPalette()
    return listOf(p.chart2, p.chart3, p.chart4, p.chart5)[Math.floorMod(i, 4)]
}

/** 状态标签: 运行中 / 在听 / 待报到 / 未接入 / 插件; 在听同 Web agentStatus; 与 KitRow 的标签同一种 Kit 胶囊 (#600)。 */
@Composable
fun AgentStateTag(a: ChatAgent, state: AgentState, broken: Boolean = false) {
    val tag = when {
        // 跑不起来的中间态 (#201) 盖过其它: 旧密钥的活跃时间不代表它现在还能干活
        broken -> KitTag("需处理", KitTone.Danger)
        state == AgentState.WAITING -> KitTag("未报到")
        state == AgentState.PENDING -> KitTag("待报到", KitTone.Warning)
        state == AgentState.LISTENING -> KitTag(AgentKinds.HEARD, KitTone.Success)
        a.plugin != null -> KitTag("插件")
        else -> KitTag("运行中", KitTone.Primary)
    }
    KitTagChip(tag, tag.tone.color(Aioa.colors.textSecondary))
}

/** 群聊设置与成员页里定时巡群的云 Agent (#137 #534): 一行一条, 点进 Agent 设置; 接入在输入卡 + 与群成员的 +。 */
@Composable
fun AgentsSection(model: ChatModel, group: String, agents: List<ChatAgent>, openAgent: (String) -> Unit) {
    val now = rememberNow()
    val listening = model.groups.presence.listening(group, now)
    HomeSection(Constants.CLOUD_AGENT, agents.size) {
        if (agents.isEmpty()) GiNote("${Constants.CLOUD_AGENT} 是云端的个人助理, 定时巡群的它用群密钥定时看群消息, 自己接活处理。在会话输入框左边的 + 里接入, 把生成的一句话发给它就好。")
        agents.forEachIndexed { i, a -> AgentLine(group, a, a.keyId in listening, i, now) { openAgent(a.keyId) } }
    }
}

/** 群资料 "群里的 Agent" 里定时巡群的行 (#591, 同 Web AgentRow): 与外接令牌的行同一种 KitRow, 次行 "接入人 · 类型 · 触发方式" (切点 ui.chat.agents.line), 再接胶囊放不下的状态说明 (在听只在胶囊里, #600), 状态标签在行尾; 群主 (openAgent 非空) 点进 Agent 设置, 行尾 ›, 其余人只看。 */
@Composable
fun PollAgentRows(model: ChatModel, group: String, agents: List<ChatAgent>, openAgent: ((String) -> Unit)?, onFace: ((String, String) -> Unit)? = null) {
    val now = rememberNow()
    val listening = model.groups.presence.listening(group, now)
    agents.forEach { a ->
        val on = a.keyId in listening
        val state = stateOf(a, on)
        val bad = agentAccess(a, now, on, group).issues.firstOrNull { it.level == AccessLevel.ERROR }
        val name = com.hengxin.aioa.ui.chat.MentionOps.agentName(a)
        val line = bad?.title ?: stateLine(a, state, now).takeIf { state != AgentState.LISTENING }
        KitRow(
            name, listOfNotNull(AgentLine.of(AgentLine.OWNER, AgentKind.CLOUD_POLL, AgentLine.pollTrigger(AgentKinds.pollRelays(a.target))), line).joinToString(AgentLine.SEP), subColor = if (bad != null) Aioa.colors.danger else null,
            lead = { AgentGlyph(name, POLL_FACE, a.sourceId) },
            end = { AgentStateTag(a, state, bad != null); if (openAgent != null) MetaChevron() },
            onClick = openAgent?.let { o -> { o(a.keyId) } },
            onLong = a.sourceId?.let { sid -> onFace?.let { f -> { f(sid, name) } } },
        )
    }
}

/** 成员看到的定时巡群 (#601, 同 Web AgentsPage 的 MemberPollRow): 服务端给的只读名单, 只看; 在听 (presence 按名字认) 时行尾 "在听", 不在听不标。 */
@Composable
fun MemberPollRows(model: ChatModel, group: String, polls: List<CtxPollAgent>, onFace: ((String, String) -> Unit)? = null) {
    if (polls.isEmpty()) return
    val heard = model.groups.presence.listeners(group, rememberNow()).map { it.name }.toSet()
    polls.forEach { p ->
        KitRow(
            if (p.plugin != null) "${p.name} · 插件" else p.name, AgentLine.of(AgentLine.OWNER, AgentKind.CLOUD_POLL, AgentLine.pollTrigger(p.taskTitle != null)), lead = { com.hengxin.aioa.ui.chat.AgentFaceAvatar(p.sourceId, p.face, POLL_FACE.dp) },
            end = if (p.name in heard) ({ KitTagChip(KitTag(AgentKinds.HEARD, KitTone.Success), Aioa.colors.success) }) else null,
            onLong = onFace?.let { f -> { f(p.sourceId, p.name) } },
        )
    }
}

@Composable
private fun AgentLine(group: String, a: ChatAgent, listening: Boolean, i: Int, now: Long, onClick: () -> Unit) {
    val c = Aioa.colors
    val state = stateOf(a, listening)
    val bad = agentAccess(a, now, listening, group).issues.firstOrNull { it.level == AccessLevel.ERROR }
    Column(Modifier.fillMaxWidth().pressable(onClick)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            AgentGlyph(com.hengxin.aioa.ui.chat.MentionOps.agentName(a), GLYPH, a.sourceId)
            Text(com.hengxin.aioa.ui.chat.MentionOps.agentName(a), c.text, 15, Modifier.padding(start = 4.dp), weight = FontWeight.Medium)
            Text(bad?.title ?: stateLine(a, state, now), if (bad != null) c.danger else c.textSecondary, 12, Modifier.weight(1f))
            if (a.reads.isNotEmpty()) {
                Icon("eye", c.textSecondary, 12.dp)
                Text("${a.reads.size}", c.textSecondary, 11)
            }
            SkillMarks(group, a, now)
            AgentStateTag(a, state, bad != null)
        }
    }
}
