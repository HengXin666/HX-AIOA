package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable

// 插件界面 1.10 (#1196) 的热力格节点 -> KitHeat, 只做映射; 与 Web pview/ViewHeat.tsx 同规则
@Composable
internal fun PvHeat(n: PvNode.Heat) {
    KitHeat(n.start, n.values, title = n.title, value = n.value, note = n.note, tone = kitTone(n.tone), focus = n.focus, empty = n.empty)
}
