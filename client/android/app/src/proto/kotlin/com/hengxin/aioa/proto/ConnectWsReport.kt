package com.hengxin.aioa.proto

/** 接入工作区的逐项结果 (#926, 同协议 CtxWsItem): 接不上的项跳过并带原因, 不整单失败; name 是绑定或范围的显示名。 */
data class CtxWsItem(val name: String, val linked: Boolean, val reason: String? = null)

/** 同协议 connectWsDegraded / connectWsReportText: 有跳过项才在工作区开关下提示, 逐项写名字与原因; 全接上不提示。 */
object ConnectWsReport {
    const val HEAD = "工作区没全接上, Agent 已照常接入: "
    const val UNKNOWN = "原因不明"

    fun degraded(items: List<CtxWsItem>): Boolean = items.any { !it.linked }

    fun text(items: List<CtxWsItem>): String = HEAD + items.joinToString("; ") { if (it.linked) "${it.name} 已接入" else "${it.name} 已跳过 (${it.reason ?: UNKNOWN})" }

    /** 颁发回应里的逐项结果; 有跳过项时给提示文字, 否则 null。 */
    fun noticeOf(items: List<CtxWsItem>): String? = if (degraded(items)) text(items) else null
}
