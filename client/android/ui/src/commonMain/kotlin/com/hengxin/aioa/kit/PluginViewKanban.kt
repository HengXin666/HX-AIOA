package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable

// 插件界面 1.11 (#1308) 的看板节点 -> KitKanban, 只做映射; 与 Web pview/ViewKanban.tsx 同规则: check / open 加 id, move 加 id 与 to; 打开同依赖流, 宿主可接管 (LocalFlowOpen, #1309)
private fun PvAction.with(more: Map<String, Any>) = copy(args = args + more)

@Composable
internal fun PvKanban(n: PvNode.Kanban) {
    val host = LocalPvHost.current
    val hostOpen = LocalFlowOpen.current
    KitKanban(
        n.columns.map { c ->
            KitKanbanColumn(c.id, c.title, c.cards.map { x -> KitKanbanCard(x.id, x.title, x.meta, kitTone(x.tone), kitTone(x.ring), x.done, x.badge?.text, kitTone(x.badge?.tone ?: "muted")) }, c.count, kitTone(c.tone ?: "muted"), c.empty)
        },
        title = n.title,
        empty = n.empty,
        onCheck = n.check?.let { a -> { id: String -> host.act(a.with(mapOf("id" to id)), null) {} } },
        onOpen = n.open?.let { a -> { id: String -> if (hostOpen?.invoke(id) != true) host.act(a.with(mapOf("id" to id)), null) {} } },
        onMove = n.move?.let { a -> { id: String, to: String -> host.act(a.with(mapOf("id" to id, "to" to to)), null) {} } },
    )
}
