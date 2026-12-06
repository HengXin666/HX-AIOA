// HX-UI: 无对应件。图标按钮的无障碍: TalkBack 读中文名字, 双击能点 (pointerTap / pressable 只认手势, 没有语义上的点击)。
package com.hengxin.aioa.kit

import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.SemanticsPropertyReceiver

// 顶栏图标钮常用图标的默认读法; 调用方可以传更具体的 label
private val ICON_LABELS = mapOf(
    "chevron-left" to "返回",
    "plus" to "新建",
    "refresh-cw" to "刷新",
    "ellipsis" to "更多",
    "search" to "搜索",
    "menu" to "菜单",
    "folder" to "文件",
    "chevrons-up-down" to "切换",
    "check-check" to "全部标为已读",
    "key-round" to "凭邀请码加入",
    "x" to "关闭",
    "settings" to "设置",
    "user-plus" to "加人",
    "trash-2" to "删除",
    "pencil" to "编辑",
    "share-2" to "共享",
    "sliders-horizontal" to "筛选",
)
private const val FALLBACK = "按钮"

/** 图标的中文读法; 没登记的读 "按钮", 调用方应传 label。 */
fun iconLabel(icon: String): String = ICON_LABELS[icon] ?: FALLBACK

/**
 * 把一块图标按钮在无障碍树里收成一个按钮: 读 label, 双击执行 onClick; 里面的图标不再单独被读。
 * keepChildren: 里面的节点只并进来不清掉 (头像: 测试要认出画的是账号头像还是兜底图形), 里面不能有会被读的字。
 */
fun Modifier.iconButton(label: String, onClick: () -> Unit, keepChildren: Boolean = false): Modifier {
    val set: SemanticsPropertyReceiver.() -> Unit = { role = Role.Button; contentDescription = label; onClick { onClick(); true } }
    return if (keepChildren) semantics(mergeDescendants = true, properties = set) else clearAndSetSemantics(set)
}
