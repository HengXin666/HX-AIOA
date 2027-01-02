package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.hxui.KitFact
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.SheetHeader
import com.hengxin.hxui.TopBarSquare
import com.hengxin.hxui.Text
import com.hengxin.hxui.pointerTap
import com.hengxin.hxui.Point
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.proto.MentionDeliveries
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.proto.QuotaLine
import com.hengxin.aioa.proto.QuotaLines
import com.hengxin.aioa.proto.RailState

// @ 投递状态, 临时对话与成员栏里的 Agent (#661, 同 Web chat/MentionDelivery.tsx): 只依赖 kit 与 proto, App 与截图测试画同一份
private val FACE = 40.dp
private val CHAT_CORNER = 12.dp
private val CHIP_ICON = 12.dp
private const val CHIP_SP = 11
private const val SUB_SP = 13
private val LINE_MAX = 240.dp
// 组头与行同一个左缘 (KitRow 内边距)
private val GROUP_HEAD_PAD = 14.dp
private const val CLOSE = "关闭"

private fun icon(s: MentionState): String = when (s) {
    MentionState.DELIVERED -> "circle-check"
    MentionState.WAITING -> "clock"
    MentionState.FORWARDED -> "forward"
    MentionState.REPLIED -> "corner-up-left"
    MentionState.FAILED -> "alert-triangle"
    MentionState.PAUSED -> "circle-pause"
}

private fun tone(s: MentionState): KitTone = when (s) {
    MentionState.DELIVERED, MentionState.REPLIED -> KitTone.Success
    MentionState.WAITING, MentionState.FORWARDED -> KitTone.Muted
    MentionState.FAILED, MentionState.PAUSED -> KitTone.Danger
}

@Composable
private fun tint(s: MentionState): Color = when (s) {
    MentionState.DELIVERED, MentionState.REPLIED -> Aioa.colors.success
    MentionState.WAITING, MentionState.FORWARDED -> Aioa.colors.textSecondary
    MentionState.FAILED, MentionState.PAUSED -> Aioa.colors.danger
}

/**
 * 切点 ui.chat.mention.status (#661): 自己发的 @ 消息下面一行, 每个 @ 的 Agent 一颗 "@名字 · 已送达 / 等它来取 / 送达失败: 原因"; 点了开临时对话; 接入失效且自动重接没成的另给 "重接" 按钮 (#2415);
 * 急停或预算拦下的给 "重发" (#2605, 同 Web ResendButton), paused (急停还开着) 时灰着, 下面一行提示先关掉暂停。
 */
@Composable
fun MentionDeliveryLine(
    items: List<MentionDelivery>, onOpen: (MentionDelivery) -> Unit, modifier: Modifier = Modifier, onRelink: ((MentionDelivery) -> Unit)? = null,
    onResend: ((MentionDelivery) -> Unit)? = null, paused: Boolean = false,
) {
    if (items.isEmpty()) return
    val c = Aioa.colors
    // 两种排法都靠右 (同 Web MentionDelivery.tsx items-end), 每个 Agent 一行; 失败原因在限宽内换行, 不截掉下一步
    Column(modifier.fillMaxWidth().padding(top = 2.dp), horizontalAlignment = Alignment.End) {
        items.forEach { d ->
            Row(Modifier.pointerTap { onOpen(d) }.padding(horizontal = 4.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(icon(d.state), tint(d.state), CHIP_ICON)
                Text("@${d.shown} · ", c.textSecondary, CHIP_SP)
                Text(d.line, if (d.state == MentionState.FAILED || d.state == MentionState.PAUSED) c.danger else c.textSecondary, CHIP_SP, Modifier.widthIn(max = LINE_MAX), maxLines = 2)
                Icon("chevron-right", c.textSecondary, CHIP_ICON)
            }
            if (onRelink != null && d.relinkable) HxButton(MentionDelivery.RELINK_ACTION, { onRelink(d) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "refresh-cw")
            if (onResend != null && d.resendable) {
                HxButton(MentionDelivery.RESEND_ACTION, { onResend(d) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "send", enabled = !paused)
                if (paused) Text(MentionDelivery.RESEND_PAUSED, c.textSecondary, CHIP_SP, Modifier.padding(horizontal = 4.dp))
            }
        }
    }
}

/**
 * 切点 ui.chat.agent.chat (#661, 对标企业微信 / QQ 点群里的机器人, 同 Web AgentChat): 临时窗口的内容, 头是名字与右上 X (ui-spec overlay-nav), 下面一行种类, 谁接入与网关账号,
 * 从 @ 进来时再是投递状态; 有单独对话 (我接入且接了网关账号) 就地嵌对话并给 "打开完整对话", 否则一句说明在哪里和它说话 (MentionDeliveries.note)。chat 由 App 传云 Agent 插件的对话, 截图传 kit ChatRoom。
 */
@Composable
fun AgentChatView(
    title: String, sub: String, status: MentionDelivery?, onOpenFull: (() -> Unit)?, onClose: () -> Unit, modifier: Modifier = Modifier,
    note: String = MentionDeliveries.GROUP_CHAT, chat: (@Composable (Modifier) -> Unit)? = null, quote: String? = null,
    // 看对话 (#2120 一): 嵌的不是它现在的会话时顶上一行淡提示 (MsgCards.CONV_STALE)
    stale: String? = null,
) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth()) {
        SheetHeader(title, action = { TopBarSquare("x", onClose, label = CLOSE) })
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp).then(if (chat != null) Modifier.weight(1f) else Modifier), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (sub.isNotEmpty()) Text(sub, c.textSecondary, SUB_SP, Modifier.padding(horizontal = 8.dp))
            // 从投递状态进来时状态作标题, 正文是失败原因 (整句不截) 与回显被点的那条群消息 (MentionDeliveries.echo, 同 Web)
            status?.let { s ->
                if (quote == null) KitNotice(s.line, tone(s.state), icon = icon(s.state))
                else KitNotice(listOfNotNull(s.reason?.takeIf { s.state != MentionState.DELIVERED }, MentionDeliveries.echo(quote)).joinToString("\n"), tone(s.state), title = s.state.label, icon = icon(s.state))
            }
            stale?.let { KitNotice(it, KitTone.Default) }
            if (chat != null) Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(CHAT_CORNER))) { chat(Modifier.fillMaxSize()) }
            else if (note.isNotEmpty()) KitQuiet(note, icon = "message-circle")
            onOpenFull?.let { open -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HxButton(MentionDeliveries.OPEN_FULL, open, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "external-link") } }
        }
    }
}

/**
 * 成员栏里的一个 Agent: sub 是次行 "接入人 · 类型 · 触发方式" (切点 ui.chat.agents.line, AgentLine.of); why 是离线原因, 接在次行最后; 状态按 MentionDeliveries.rail 算, 只在行尾一个胶囊;
 * poll 是定时巡群; quota 是我接入的云 Agent 的额度 (railQuotaFacts, 只露 AgentLine.QUOTA_LINES 行); work 是它在本群做的活 (#789); group 是自助接入的分组 (#877, 切点 ui.chat.agents.group)。
 */
data class RailAgent(
    val id: String, val name: String, val sub: String, val state: RailState, val face: com.hengxin.aioa.proto.AgentFace, val poll: Boolean = false,
    val quota: List<KitFact> = emptyList(), val work: com.hengxin.aioa.proto.AgentWork? = null, val group: com.hengxin.aioa.proto.CtxAgentGroup? = null, val why: String? = null,
)

/** 切点 ui.chat.rail.agent.quota 的画法 (#688, 算法 QuotaLines, 同 Web RailQuota): 读中 (null) 一段 "读额度", 每项一段 "今日 剩 72% · 00:00 刷新"。 */
fun railQuotaFacts(lines: List<QuotaLine>?): List<KitFact> =
    lines?.map { l -> KitFact(l.label, listOfNotNull(l.value, l.reset).joinToString(" · "), KitTone.entries.firstOrNull { it.key == l.tone } ?: KitTone.Default) }
        ?: listOf(KitFact("", QuotaLines.LOADING, KitTone.Muted))

/** 行尾的状态胶囊 (两端同: 工作中 / 在线 · 待命 / 离线 / 未接入), 群资料与成员栏同一个。 */
fun railStateTag(s: RailState): KitTag = when (s) {
    RailState.BUSY -> KitTag(s.label, KitTone.Primary, live = true)
    RailState.ONLINE -> KitTag(s.label, KitTone.Success)
    RailState.RELINK -> KitTag(s.label, KitTone.Warning)
    RailState.OFFLINE, RailState.NOT_JOINED -> KitTag(s.label)
}

/**
 * Agent 列表的组头 (#877 盲审, 切点 ui.chat.agents.group): 同 Web 组头 (layouts-v2-screens 组头 13 次级), 小一号次级色, 行尾箭头, 点了折叠 / 展开; 群资料与成员栏同一个。
 */
@Composable
fun AgentGroupHeadRow(head: String, open: Boolean, onToggle: () -> Unit) = Point(com.hengxin.aioa.proto.AgentGroups.POINT) {
    com.hengxin.hxui.LiuliHeading(head, open, onToggle, Modifier.padding(horizontal = GROUP_HEAD_PAD))
}

/**
 * 切点 ui.chat.rail.agents (#661, 对标企业微信 / QQ 群成员里的机器人): 成员列表最前面列本群全部 Agent (与 @ 候选同一批), 头像, 显示名, 次行 "接入人 · 类型 · 触发方式" (ui.chat.agents.line), 行尾一个状态胶囊, 下面一行额度;
 * 我接入但还没接入成功的排在最后, 变淡并标 "未接入" (不进 @ 候选); 点一行开临时对话。有自助接入的分组时按组折叠 (切点 ui.chat.agents.group, 同 Web AgentList 与群资料), 没分组的收进 "未分组"。
 */
@Composable
// photo: 头像 id 的位图 (App 里读缓存与下载, 截图测试给空); folded: 起始收起的组 (截图用)
fun RailAgentsView(rows: List<RailAgent>, onOpen: (RailAgent) -> Unit, modifier: Modifier = Modifier, folded: Set<String> = emptySet(), photo: @Composable (String?) -> androidx.compose.ui.graphics.ImageBitmap? = { null }) {
    if (rows.isEmpty()) return
    var shut by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(folded) }
    val grouped = com.hengxin.aioa.proto.AgentGroups.of(rows.sortedBy { it.state == RailState.NOT_JOINED }) { it.group }
    val row: @Composable (RailAgent, String) -> Unit = { r, more ->
        // 有活 (#789, 切点 ui.chat.agent.work): 次行换成 #N · 第 n/m 步, 下面细进度条, 行尾只一个标签 (需要你看与此刻进度总显示, 其余在线写状态词, 离线写离线)
        val w = r.work
        val badge = w?.let { AgentWorks.badge(it, r.state == RailState.BUSY || r.state == RailState.ONLINE) }
        val tags = listOf(badge?.let { workTag(w, it) } ?: railStateTag(r.state))
        // 行尾写离线 (没有状态词) 时进度条用中性色, 与标签同色
        val bar: (@Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit)? = if (w == null || w.fill == null) null else ({ Point(AgentWorks.POINT) { AgentWorkBar(w, offline = badge == null) } })
        val sub = listOf(r.sub, more, r.why.orEmpty()).filter { it.isNotEmpty() }.joinToString(com.hengxin.aioa.proto.AgentLine.SEP)
        KitRow(
            r.name, if (w == null) keepWords(sub) else AgentWorks.sub(w), subLines = 2, tags = tags, facts = r.quota.take(com.hengxin.aioa.proto.AgentLine.QUOTA_LINES), dim = r.state == RailState.NOT_JOINED, below = bar,
            lead = { KitAvatar(com.hengxin.aioa.ui.groupinfo.agentSeed(r.face, r.id), FACE, com.hengxin.aioa.ui.groupinfo.agentKitFace(r.face, photo(com.hengxin.aioa.ui.groupinfo.agentPhotoId(r.face)))) },
            end = { Icon("chevron-right", Aioa.colors.textSecondary, CHIP_ICON) },
            onClick = { onOpen(r) },
        )
    }
    KitRowGroup(modifier) {
        grouped.rest.forEach { row(it, "") }
        grouped.groups.forEach { g ->
            val open = g.key !in shut
            AgentGroupHeadRow(g.head, open) { shut = if (open) shut + g.key else shut - g.key }
            if (open) g.items.forEach { row(it, g.more) }
        }
    }
}

/** 次行按 " · " 分段整段换行: 段内用不换行空格与零宽连接符 (U+2060) 粘住, 不把 "HX 接入" 断成 "HX 接 / 入"。 */
internal fun keepWords(s: String): String = s.split(" · ").joinToString(" · ") { seg -> seg.replace(' ', '\u00A0').toList().joinToString("\u2060") }
