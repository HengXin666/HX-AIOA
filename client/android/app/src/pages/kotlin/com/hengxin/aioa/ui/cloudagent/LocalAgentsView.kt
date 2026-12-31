package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import com.hengxin.aioa.proto.LocalAgentRow
import com.hengxin.aioa.proto.LocalAgents
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.SectionTitle

// 云 Agent 页 (人员池) 的本地 Agent 一组 (#2496, 同 Web LocalAgents.tsx): 无状态, 读在 App 的 CloudAgentBoard; :ui 截图测试也编这个文件
// 次行照画服务端 line (协议 localLine), 标签写产品与 可派 / 不派 (阻塞的警示色, 离线灰); 离线的整行淡显; 没有行不画

private fun pickTone(r: LocalAgentRow) = if (r.can) KitTone.Success else if (r.blocked) KitTone.Warning else KitTone.Muted

@Composable
fun LocalAgentsSection(rows: List<LocalAgentRow>) {
    if (rows.isEmpty()) return
    SectionTitle(LocalAgents.TITLE, count = rows.size)
    KitRowGroup {
        rows.forEach { r ->
            key(r.id) {
                val tags = listOfNotNull(r.product.takeIf { it.isNotEmpty() }?.let { KitTag(it, KitTone.Muted) }, KitTag(if (r.can) LocalAgents.CAN else LocalAgents.NO, pickTone(r)))
                KitRow(r.name, r.line, tags = tags, dim = !r.online, lead = { GlassGlyph("terminal") })
            }
        }
    }
}
