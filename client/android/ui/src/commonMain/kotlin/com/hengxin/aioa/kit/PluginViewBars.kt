package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable

// 插件界面 1.9 (#1259) 的柱状图节点 -> KitBars, 只做映射; 与 Web pview/ViewBars.tsx 同规则
@Composable
internal fun PvBars(n: PvNode.Bars) {
    KitBars(n.labels, n.series.map { KitBarSeries(it.label, it.values, kitTone(it.tone)) }, title = n.title, value = n.value, note = n.note, avg = n.avg, focus = n.focus, empty = n.empty, line = n.line?.let { KitBarSeries(it.label, it.values, kitTone(it.tone)) })
}
