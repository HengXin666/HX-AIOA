package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.countsUnread

/** 镜头 (W5 拍板: 全部 / 对话 / 运行中 / 来源); 未读, @我, 标签是过滤, 不是镜头。 */
enum class Lens(val label: String) {
    ALL("全部"),
    // 人与群: 排除来源 (邮件, 信息流) 与系统
    TALK("对话"),
    // 有 Agent 正在工作的会话 (正在输入 / 在听) + 运行中的任务
    RUNNING("运行中"),
    // 来源合流: 邮件群与信息流群
    SOURCE("来源"),
}

/** 过滤菜单的状态: 只看未读, 只看 @我, 某个标签里的会话; 都空时不过滤。 */
data class BusFilter(val unread: Boolean = false, val atMe: Boolean = false, val tag: String? = null) {
    val active get() = unread || atMe || tag != null
}

/** 这一行是不是来源 (邮件群, 信息流群)。 */
fun GroupRowData.isSource(): Boolean = meta?.isMail == true || meta?.isFeed == true

/** 镜头 + 过滤是否留下这一行; working 为这一行此刻有 Agent 活动 (presence 有字)。 */
fun lensKeep(r: GroupRowData, lens: Lens, filter: BusFilter, working: Boolean, tagged: Set<String>?): Boolean {
    val inLens = when (lens) {
        Lens.ALL -> true
        Lens.TALK -> !r.isSource()
        Lens.RUNNING -> working
        Lens.SOURCE -> r.isSource()
    }
    if (!inLens) return false
    if (filter.unread && !countsUnread(r)) return false
    if (filter.atMe && !r.atMe) return false
    return tagged == null || r.key in tagged
}
