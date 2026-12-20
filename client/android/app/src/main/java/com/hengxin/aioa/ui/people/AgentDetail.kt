package com.hengxin.aioa.ui.people

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.KitEntityHead
import com.hengxin.aioa.kit.KitEntitySize
import com.hengxin.aioa.kit.KitStat
import com.hengxin.aioa.kit.KitStats
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.ui.chat.ChatMeta

private const val NOTE_SP = 12
private const val G1_NOTE = "等协议 G1 (Agent 互读) 上线后可开"

/**
 * S13 Agent 详情 (L3): 页头 KitEntityHead (头像 + 名 + 类型) → 读数格 → 可读的群 / 接入 → 互读开关 (需 G1, 置灰写原因) → 主键 "Agent 设置"。
 * 改名, 可读范围, 重新接入, 移除都在 Agent 设置页 (同一张编辑表, 上下文条点开的也是它)。
 */
@Composable
fun AgentDetail(e: AgentEntry, metas: Map<String, ChatMeta>, onBack: () -> Unit, openSettings: () -> Unit) {
    val c = Aioa.colors
    val a = e.agent
    val (state, tone) = agentState(a)
    PageFrame(a.name, onBack) {
        KitEntityHead(a.name, sub = "在 ${e.groupTitle}", size = KitEntitySize.Page, tags = {
            SoftTag(if (a.mode == MODE_PUSH) "仅推送" else com.hengxin.aioa.Constants.CLOUD_AGENT, c.textSecondary)
            SoftTag(state, toneColor(tone))
        }) { AgentFace(a.name, a.keyId, KitEntitySize.Page.face) }
        KitStats(
            listOf(
                KitStat("${a.reads.size.coerceAtLeast(1)}", "可读的群"),
                KitStat(a.handled?.let { "#$it" } ?: UNKNOWN, "处理到"),
                KitStat(ago(a.lastRun ?: a.active), "最近运行", if (tone == AgentTone.WARN) KitTone.Warning else KitTone.Default),
            ),
        )
        Column {
            SectionTitle("可读的群", a.reads.size)
            KitRowGroup {
                val reads = a.reads.ifEmpty { listOf(e.group) }
                reads.forEach { ch -> KitRow(groupTitle(metas, ch), if (ch == e.group) "所在群" else "", lead = { GlassGlyph("messages-square") }) }
            }
        }
        Column {
            SectionTitle("接入")
            KitRowGroup {
                KitRow("指令版本", if (a.pending) "指令变了, 等它重新报到" else "", value = a.setup?.let { "v$it" } ?: UNKNOWN, lead = { GlassGlyph("file-text") })
                KitRow("客户端", a.skills?.let { "已上报 skill 版本" }.orEmpty(), value = a.client ?: UNKNOWN, lead = { GlassGlyph("terminal") })
                KitRow("报到", "接入于 ${ago(a.created)}", value = ago(a.joined), lead = { GlassGlyph("clock") })
                KitRow("可读其他 Agent", G1_NOTE, dim = true, lead = { GlassGlyph("users") }, end = { FlatSwitch(false, enabled = false) })
            }
        }
        HxButton("Agent 设置", openSettings, Modifier.fillMaxWidth(), size = HxButtonSize.Lg, icon = "settings")
        Paragraph("改名, 可读范围, 复制接入语, 重新接入与移除都在 Agent 设置里。", c.textSecondary, NOTE_SP)
    }
}
