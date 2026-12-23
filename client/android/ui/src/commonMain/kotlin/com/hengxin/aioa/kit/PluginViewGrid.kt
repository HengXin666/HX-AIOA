package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

// 插件界面 1.5 (#942) 的格子节点 -> KitCellGrid, 只做映射; 与 Web pview/ViewGrid.tsx 同规则: 点一格执行 action, 写了 confirm 先确认
private const val FAILED_ACT = "没有成功, 再试一次"

@Composable
internal fun PvGrid(n: PvNode.Grid) {
    val host = LocalPvHost.current
    var ask by remember { mutableStateOf<PvAction?>(null) }
    val items = n.items.map { g ->
        val a = g.action
        KitGridCell(g.id, g.label, g.on, kitTone(g.tone), g.dim, g.note, a?.let { { if (it.confirm != null) ask = it else host.act(it, null) {} } })
    }
    KitCellGrid(items, title = n.title, note = n.note, empty = n.empty)
    val a = ask ?: return
    val (title, desc) = PvFmt.confirmParts(a.confirm ?: return, a.label)
    KitConfirm(true, title, onConfirm = {
        val ok = suspendCancellableCoroutine { k -> host.act(a, null) { k.resume(it) } }
        if (!ok) error(FAILED_ACT)
    }, onDismiss = { ask = null }, action = a.label, description = desc, danger = a.tone == "danger")
}
