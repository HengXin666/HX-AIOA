package com.hengxin.aioa.ui.people

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.GlassBox
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitStat
import com.hengxin.aioa.kit.KitStats
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MetaGroup
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.chat.ChatMeta

private const val NAME_SP = 22
private const val SUB_SP = 13
private const val NOTE_SP = 12
private const val G1_NOTE = "等协议 G1 (Agent 互读) 上线后可开"
private val FACE = 64.dp
private val FACE_ICON = 28.dp

/**
 * S13 Agent 详情 (L3): 页头 (头像 64 + 名 + 类型) → 读数格 → 可读的群 / 接入 → 互读开关 (需 G1, 置灰写原因) → 主键 "Agent 设置"。
 * 改名, 可读范围, 重新接入, 移除都在 Agent 设置页 (同一张编辑表, 上下文条点开的也是它)。
 */
@Composable
fun AgentDetail(e: AgentEntry, metas: Map<String, ChatMeta>, onBack: () -> Unit, openSettings: () -> Unit) {
    val c = Aioa.colors
    val a = e.agent
    val (state, tone) = agentState(a)
    PageFrame(a.name, onBack) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            GlassBox(FACE) { Icon("bot", c.text, FACE_ICON) }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(a.name, c.text, NAME_SP, weight = FontWeight.SemiBold)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SoftTag(if (a.mode == MODE_PUSH) "仅推送" else "群 Agent", c.textSecondary)
                    SoftTag(state, toneColor(tone))
                }
                Text("在 ${e.groupTitle}", c.textSecondary, SUB_SP)
            }
        }
        KitStats(
            listOf(
                KitStat("${a.reads.size.coerceAtLeast(1)}", "可读的群"),
                KitStat(a.handled?.let { "#$it" } ?: UNKNOWN, "处理到"),
                KitStat(ago(a.lastRun ?: a.active), "最近运行", if (tone == AgentTone.WARN) KitTone.Warning else KitTone.Default),
            ),
        )
        Column {
            SectionTitle("可读的群", a.reads.size)
            MetaGroup {
                val reads = a.reads.ifEmpty { listOf(e.group) }
                reads.forEach { ch -> MetaRow(groupTitle(metas, ch), if (ch == e.group) "所在群" else "", lead = { GlassGlyph("message-circle") }) }
            }
        }
        Column {
            SectionTitle("接入")
            MetaGroup {
                MetaRow("指令版本", if (a.pending) "指令变了, 等它重新报到" else "", value = a.setup?.let { "v$it" } ?: UNKNOWN, lead = { GlassGlyph("file-text") })
                MetaRow("客户端", a.skills?.let { "已上报 skill 版本" }.orEmpty(), value = a.client ?: UNKNOWN, lead = { GlassGlyph("terminal") })
                MetaRow("报到", "接入于 ${ago(a.created)}", value = ago(a.joined), lead = { GlassGlyph("clock") })
                MetaRow("可读其他 Agent", G1_NOTE, dim = true, lead = { GlassGlyph("users") }, end = { FlatSwitch(false, enabled = false) })
            }
        }
        HxButton("Agent 设置", openSettings, Modifier.fillMaxWidth(), size = HxButtonSize.Lg, icon = "settings")
        Paragraph("改名, 可读范围, 复制接入语, 重新接入与移除都在 Agent 设置里。", c.textSecondary, NOTE_SP)
    }
}
