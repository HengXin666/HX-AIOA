package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 插件界面 1.7 (#1104) 的依赖流节点 -> KitFlow, 只做映射; 与 Web pview/ViewFlow.tsx 同规则: check 加 id, link / unlink 加 from 与 to, unlink 写了 confirm 先确认
private fun PvAction.with(more: Map<String, Any>) = copy(args = args + more)

private const val HEAD_SP = 26

/** 自带页头的插件页 (#1160, 照 NextTodo "接下来"): 左边大标题, 右边几个小按钮; 安卓待办宿主与截图共用。 */
@Composable
fun FlowPageHead(title: String, actions: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    androidx.compose.foundation.layout.Row(
        androidx.compose.ui.Modifier.fillMaxWidth(),
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp),
        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
    ) {
        Text(title, Aioa.colors.text, HEAD_SP, androidx.compose.ui.Modifier.weight(1f), androidx.compose.ui.text.font.FontWeight.Bold)
        actions()
    }
}

/** 依赖流点行与看板点卡 (#1160, #1309): 宿主接管时返回 true (待办页打开自己的详情, 切点 ui.todo.flow.open); 不接管才回到插件的 open 动作。 */
val LocalFlowOpen = androidx.compose.runtime.staticCompositionLocalOf<((String) -> Boolean)?> { null }

@Composable
internal fun PvFlow(n: PvNode.Flow) {
    val host = LocalPvHost.current
    val hostOpen = LocalFlowOpen.current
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
        onOpen = n.open?.let { a -> { id: String -> if (hostOpen?.invoke(id) != true) host.act(a.with(mapOf("id" to id)), null) {} } },
        ring = { n.rings[it] },
        onLink = n.link?.let { a -> { from: String, to: String -> host.act(a.with(mapOf("from" to from, "to" to to)), null) {} } },
        onUnlink = un?.let { a -> { e: DepEdge -> host.act(a.copy(confirm = null).with(mapOf("from" to e.from, "to" to e.to)), null) {} } },
        unlinkConfirm = un?.let { a -> a.confirm?.let { PvFmt.confirmParts(it, a.label).let { (t, d) -> Triple(t, d, a.label) } } },
    )
}
