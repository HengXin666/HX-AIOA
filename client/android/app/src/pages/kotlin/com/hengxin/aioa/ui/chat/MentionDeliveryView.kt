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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.TopBarSquare
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.Point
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
private const val CLOSE = "关闭"

private fun icon(s: MentionState): String = when (s) {
    MentionState.DELIVERED -> "circle-check"
    MentionState.WAITING -> "clock"
    MentionState.FORWARDED -> "forward"
    MentionState.REPLIED -> "corner-up-left"
    MentionState.FAILED -> "alert-triangle"
}

private fun tone(s: MentionState): KitTone = when (s) {
    MentionState.DELIVERED, MentionState.REPLIED -> KitTone.Success
    MentionState.WAITING, MentionState.FORWARDED -> KitTone.Muted
    MentionState.FAILED -> KitTone.Danger
}

@Composable
private fun tint(s: MentionState): Color = when (s) {
    MentionState.DELIVERED, MentionState.REPLIED -> Aioa.colors.success
    MentionState.WAITING, MentionState.FORWARDED -> Aioa.colors.textSecondary
    MentionState.FAILED -> Aioa.colors.danger
}

/** 切点 ui.chat.mention.status (#661): 自己发的 @ 消息下面一行, 每个 @ 的 Agent 一颗 "@名字 · 已送达 / 等它来取 / 送达失败: 原因"; 点了开临时对话。 */
@Composable
fun MentionDeliveryLine(items: List<MentionDelivery>, onOpen: (MentionDelivery) -> Unit, modifier: Modifier = Modifier) {
    if (items.isEmpty()) return
    val c = Aioa.colors
    // 两种排法都靠右 (同 Web MentionDelivery.tsx items-end), 每个 Agent 一行; 失败原因在限宽内换行, 不截掉下一步
    Column(modifier.fillMaxWidth().padding(top = 2.dp), horizontalAlignment = Alignment.End) {
        items.forEach { d ->
            Row(Modifier.pointerTap { onOpen(d) }.padding(horizontal = 4.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(icon(d.state), tint(d.state), CHIP_ICON)
                Text("@${d.name} · ", c.textSecondary, CHIP_SP)
                Text(d.line, if (d.state == MentionState.FAILED) c.danger else c.textSecondary, CHIP_SP, Modifier.widthIn(max = LINE_MAX), maxLines = 2)
                Icon("chevron-right", c.textSecondary, CHIP_ICON)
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
            if (chat != null) Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(CHAT_CORNER))) { chat(Modifier.fillMaxSize()) }
            else if (note.isNotEmpty()) KitQuiet(note, icon = "message-circle")
            onOpenFull?.let { open -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HxButton(MentionDeliveries.OPEN_FULL, open, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "external-link") } }
        }
    }
}

/** 成员栏里的一个 Agent: 状态按 MentionDeliveries.rail 算; tag 是附加标 (只读, AgentKinds.railTag); poll 是定时巡群; quota 是我接入的云 Agent 的额度 (railQuotaFacts); work 是它在本群做的活 (#789)。 */
data class RailAgent(
    val id: String, val name: String, val sub: String, val state: RailState, val face: com.hengxin.aioa.proto.AgentFace, val tag: String? = null, val poll: Boolean = false,
    val quota: List<KitFact> = emptyList(), val work: com.hengxin.aioa.proto.AgentWork? = null,
)

/** 切点 ui.chat.rail.agent.quota 的画法 (#688, 算法 QuotaLines, 同 Web RailQuota): 读中 (null) 一段 "读额度", 每项一段 "今日 剩 72% · 00:00 刷新"。 */
fun railQuotaFacts(lines: List<QuotaLine>?): List<KitFact> =
    lines?.map { l -> KitFact(l.label, listOfNotNull(l.value, l.reset).joinToString(" · "), KitTone.entries.firstOrNull { it.key == l.tone } ?: KitTone.Default) }
        ?: listOf(KitFact("", QuotaLines.LOADING, KitTone.Muted))

private fun railTag(s: RailState): KitTag = when (s) {
    RailState.BUSY -> KitTag(s.label, KitTone.Primary, live = true)
    RailState.ONLINE -> KitTag(s.label, KitTone.Success)
    RailState.OFFLINE, RailState.NOT_JOINED -> KitTag(s.label)
}

/**
 * 切点 ui.chat.rail.agents (#661, 对标企业微信 / QQ 群成员里的机器人): 成员列表最前面列本群全部 Agent (与 @ 候选同一批), 头像, 显示名, 种类与谁接入, 处理中 / 在线 / 离线, 不收 @ 的另标只读;
 * 我接入但还没接入成功的排在最后, 变淡并标 "未接入" (不进 @ 候选); 点一行开临时对话。
 */
@Composable
// photo: 头像 id 的位图 (App 里读缓存与下载, 截图测试给空)
fun RailAgentsView(rows: List<RailAgent>, onOpen: (RailAgent) -> Unit, modifier: Modifier = Modifier, photo: @Composable (String?) -> androidx.compose.ui.graphics.ImageBitmap? = { null }) {
    if (rows.isEmpty()) return
    KitRowGroup(modifier) {
        rows.sortedBy { it.state == RailState.NOT_JOINED }.forEach { r ->
            // 有活 (#789, 切点 ui.chat.agent.work): 次行换成 #N · 第 n/m 步, 下面细进度条, 行尾只一个标签 (需要你看与此刻进度总显示, 其余在线写状态词, 离线写离线)
            val w = r.work
            val badge = w?.let { AgentWorks.badge(it, r.state == RailState.BUSY || r.state == RailState.ONLINE) }
            val tags = if (w == null) listOf(railTag(r.state)) + listOfNotNull(r.tag?.let { KitTag(it) })
            else listOf(badge?.let { workTag(w, it) } ?: railTag(r.state))
            // 行尾写离线 (没有状态词) 时进度条用中性色, 与标签同色
            val bar: (@Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit)? = if (w == null || w.fill == null) null else ({ Point(AgentWorks.POINT) { AgentWorkBar(w, offline = badge == null) } })
            KitRow(
                r.name, if (w == null) keepWords(r.sub) else AgentWorks.sub(w), subLines = 2, tags = tags, facts = r.quota, dim = r.state == RailState.NOT_JOINED, below = bar,
                lead = { KitAvatar(r.id, FACE, Face.Agent(com.hengxin.aioa.ui.groupinfo.faceBrand(r.face), photo(r.face.avatar))) },
                end = { Icon("chevron-right", Aioa.colors.textSecondary, CHIP_ICON) },
                onClick = { onOpen(r) },
            )
        }
    }
}

/** 次行按 " · " 分段整段换行: 段内用不换行空格与零宽连接符 (U+2060) 粘住, 不把 "HX 接入" 断成 "HX 接 / 入"。 */
internal fun keepWords(s: String): String = s.split(" · ").joinToString(" · ") { seg -> seg.replace(' ', '\u00A0').toList().joinToString("\u2060") }
