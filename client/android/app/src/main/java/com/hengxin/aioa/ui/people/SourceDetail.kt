package com.hengxin.aioa.ui.people

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.GlassBox
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.PageFrame
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.Text
import com.hengxin.aioa.ui.ErrorCard
import com.hengxin.aioa.ui.SourceItem
import com.hengxin.aioa.ui.SourcesState

private const val NAME_SP = 22
private const val SUB_SP = 13
private const val NOTE_SP = 12
private val FACE = 64.dp
private val FACE_ICON = 28.dp

/**
 * S13 来源详情 (L3): 页头 → 写到哪 (主体) / key / 规则 → 删除。
 * 读数板 (24h 条数, 健康) 要服务端按来源汇总, 今天没有, 不画; 规则与优先级上限在 Web 端编辑。
 */
@Composable
fun SourceDetail(state: SourcesState, s: SourceItem, onBack: () -> Unit) {
    val c = Aioa.colors
    val kind = state.typeOf(s)
    var confirm by remember { mutableStateOf(false) }
    PageFrame(s.name, onBack) {
        state.error?.let { ErrorCard(it) }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            GlassBox(FACE) { Icon(s.icon ?: kind?.icon ?: s.type, c.text, FACE_ICON) }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(s.name, c.text, NAME_SP, weight = FontWeight.SemiBold)
                Text(listOfNotNull("来源", kind?.name ?: s.type).joinToString(SEP), c.textSecondary, SUB_SP)
            }
        }
        Column {
            SectionTitle("写入")
            KitRowGroup {
                KitRow("主体", "事件不写 subject 时用它", value = s.subject ?: UNKNOWN, lead = { GlassGlyph("tag") })
                KitRow("来源 id", s.id, lead = { GlassGlyph("circle-dot") })
            }
        }
        Column {
            SectionTitle("接入 key")
            KitRowGroup {
                KitRow(
                    if (s.keyId != null) "已绑定 key" else "没有绑定 key", "key 只在创建时显示一次; 丢了就删掉重建",
                    value = s.keyId ?: UNKNOWN, lead = { GlassGlyph("key-round") },
                )
            }
        }
        kind?.setup?.let { Paragraph(it, c.textSecondary, NOTE_SP) }
        HxButton("删除来源", { confirm = true }, Modifier.fillMaxWidth(), HxButtonVariant.Destructive, HxButtonSize.Lg, icon = "trash-2")
    }
    KitConfirm(
        confirm, "删除 ${s.name}?",
        onConfirm = { state.delete(s) { onBack() }; confirm = false },
        onDismiss = { confirm = false },
        description = "删除后它的 key 立即失效, 外部系统再推送会被拒绝。",
        action = "删除", danger = true,
    )
}
