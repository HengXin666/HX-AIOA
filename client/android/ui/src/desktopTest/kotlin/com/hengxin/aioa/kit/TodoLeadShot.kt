package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 派活看板 (#1062, 同 App todo/TodoBoard 的 派活方 看法): 每个派活方一节, 在做与 已完成 · 勾选清除 两组; 用真的 kit TodoLine, 假数据
private const val NOW = 1_766_400_000_000L
private const val MIN = 60_000L

private fun row(id: String, title: String, state: String, lead: String, who: String, link: Boolean = false) =
    TodoRow(id, title, null, state, 2, null, NOW - MIN, lead = lead, leadId = "ctx_$lead", who = who, link = if (link) "https://github.com/HengXin666/HX-AIOA/issues/1062" else null)

private class LeadSection(val lead: String, val doing: List<TodoRow>, val done: List<TodoRow>)

private val SECTIONS = listOf(
    LeadSection("看板开发-小澪", listOf(row("a", "待办插件看板: 按派活方分组", TodoRow.STATE_DOING, "小澪", "安卓子 Agent", true)), listOf(row("b", "hxaioa ctx board 读写命令", TodoRow.STATE_DONE, "小澪", "小澪", true))),
    LeadSection("网关开发-白泽", listOf(row("c", "网关 run.failed 映射", TodoRow.STATE_DOING, "白泽", "Codex", true), row("d", "换出口 IP 后再重发", TodoRow.STATE_OPEN, "白泽", "Hark 2")), listOf(row("e", "额度预警同组切换", TodoRow.STATE_DONE, "白泽", "Codex", true))),
)

@Composable
fun TodoLeadBoardShot(clearing: String? = "e") {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        Tabs(listOf(TabItem("LEAD", "派活方", "users"), TabItem("STATE", "看板", "square-kanban"), TabItem("AREA", "分区", "layers"), TabItem("DUE", "截止", "alarm-clock")), "LEAD", {}, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp))
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SECTIONS.forEach { s ->
                Text("${s.lead}  ${s.doing.size} 在做 · ${s.done.size} 完成", c.text, 15, weight = FontWeight.SemiBold)
                Text("在做", c.textSecondary, 12)
                s.doing.forEach { r -> TodoLine(r, NOW, {}, {}, who = r.who, onLink = r.link?.let { {} }) }
                Text("已完成 · 勾选清除", c.textSecondary, 12)
                s.done.forEach { r -> TodoLine(r, NOW, {}, {}, who = r.who, onLink = r.link?.let { {} }, cleared = r.id == clearing) }
            }
        }
    }
}
