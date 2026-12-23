package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import com.hengxin.hxui.*

// 插件界面 1.7 (#1104) 的依赖流节点 -> KitFlow, 只做映射; 与 Web pview/ViewFlow.tsx 同规则: check 加 id, link / unlink 加 from 与 to, unlink 写了 confirm 先确认
private fun PvAction.with(more: Map<String, Any>) = copy(args = args + more)

@Composable
internal fun PvFlow(n: PvNode.Flow) {
    val host = LocalPvHost.current
    val un = n.unlink
    KitFlow(
        n.items,
        title = n.title,
        count = n.count,
        graph = n.graph,
        show = n.show,
        empty = n.empty,
        checkLabel = n.check?.label ?: "完成",
        onCheck = n.check?.let { a -> { id: String -> host.act(a.with(mapOf("id" to id)), null) {} } },
        onLink = n.link?.let { a -> { from: String, to: String -> host.act(a.with(mapOf("from" to from, "to" to to)), null) {} } },
        onUnlink = un?.let { a -> { e: DepEdge -> host.act(a.copy(confirm = null).with(mapOf("from" to e.from, "to" to e.to)), null) {} } },
        unlinkConfirm = un?.let { a -> a.confirm?.let { PvFmt.confirmParts(it, a.label).let { (t, d) -> Triple(t, d, a.label) } } },
    )
}
