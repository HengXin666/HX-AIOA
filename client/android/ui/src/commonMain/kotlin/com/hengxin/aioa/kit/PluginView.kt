package com.hengxin.aioa.kit

// 插件界面 (plugin-view v1.1, #209 #214) 的数据模型: 与 protocol/src/v1/plugin-view.ts 一一对应, App 从 JSON 解析成它, 这里只管画
data class PvTime(val at: Long, val fmt: String, val label: String? = null)
data class PvAction(val call: String, val label: String, val args: Map<String, Any> = emptyMap(), val confirm: String? = null, val tone: String? = null, val icon: String? = null)
data class PvCell(val label: String, val value: String? = null, val time: PvTime? = null, val tone: String? = null)
data class PvBadge(val text: String, val tone: String? = null, val live: Boolean = false)
data class PvLink(val label: String, val url: String)
data class PvOption(val value: String, val label: String)
data class PvField(
    val name: String,
    val label: String,
    val type: String,
    val value: Any? = null,
    val placeholder: String? = null,
    val options: List<PvOption> = emptyList(),
    val hint: String? = null,
)
data class PvToggle(val on: Boolean, val action: PvAction)
data class PvRow(
    val id: String,
    val title: String,
    val subtitle: String? = null,
    val value: String? = null,
    val tone: String? = null,
    val delta: PvBadge? = null,
    val note: String? = null,
    val dim: Boolean = false,
    val badges: List<PvBadge> = emptyList(),
    val time: PvTime? = null,
    val spark: List<Float> = emptyList(),
    val links: List<PvLink> = emptyList(),
    val toggle: PvToggle? = null,
    val actions: List<PvAction> = emptyList(),
    val detail: List<PvNode> = emptyList(),
    // 1.1: 独立的次要数据 (史低, 目标价), 收起时在次行下横排 (KitFacts)
    val facts: List<PvCell> = emptyList(),
)
data class PvTab(val id: String, val title: String, val badge: String? = null, val nodes: List<PvNode> = emptyList())
data class PvTreeNode(
    val id: String,
    val title: String,
    val summary: List<PvCell> = emptyList(),
    val badges: List<PvBadge> = emptyList(),
    val open: Boolean? = null,
    val children: List<PvTreeNode> = emptyList(),
    val rows: List<PvRow> = emptyList(),
)

sealed interface PvNode {
    // fold: 默认收起, 只露标题与 summary, 点标题展开
    data class Section(val title: String?, val nodes: List<PvNode>, val summary: String? = null, val fold: Boolean = false) : PvNode
    data class Text(val text: String, val tone: String? = null, val size: String? = null) : PvNode
    data class Stats(val items: List<PvCell>) : PvNode
    data class Kv(val items: List<PvCell>) : PvNode
    data class Rows(val rows: List<PvRow>, val empty: String? = null) : PvNode
    data class Tree(val nodes: List<PvTreeNode>, val empty: String? = null) : PvNode
    data class Progress(val i: Int, val n: Int, val label: String? = null, val tone: String? = null, val live: Boolean = false) : PvNode
    data class Table(val cols: List<String>, val rows: List<List<String>>) : PvNode
    data class Image(val url: String, val alt: String?) : PvNode
    data class Link(val label: String, val url: String) : PvNode
    data class Actions(val items: List<PvAction>) : PvNode
    data class Form(val id: String, val fields: List<PvField>, val actions: List<PvAction>, val auto: Boolean = false) : PvNode
    data class Banner(val text: String, val tone: String, val title: String? = null, val action: PvAction? = null) : PvNode
    data class Empty(val text: String, val tone: String? = null) : PvNode
    // 1.1: 标签页, 选中哪页由客户端记
    data class Tabs(val items: List<PvTab>) : PvNode
}

/** 1.2: 界面最重点的几个数字, 铃铛数据道的单行小看板读它 (#431)。 */
data class PvKpi(val label: String, val value: String? = null, val time: PvTime? = null, val tone: String? = null, val delta: PvBadge? = null, val spark: List<Float> = emptyList())

data class PluginView(val title: String?, val nodes: List<PvNode>, val refreshData: Boolean = false, val everySec: Int? = null, val kpi: List<PvKpi> = emptyList())

/** 渲染器要宿主给的: 现在时刻, 本地时间格式 (clock / date / datetime), 执行动作 (回调是否成功), 打开链接。 */
interface PvHost {
    fun now(): Long
    fun local(ts: Long, fmt: String): String
    fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit)
    fun open(url: String)
}
