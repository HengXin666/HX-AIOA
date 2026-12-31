package com.hengxin.aioa.kit

import com.hengxin.hxui.*

// 插件界面 (plugin-view v1.1, #209 #214) 的数据模型: 与 protocol/src/v1/plugin-view.ts 一一对应, App 从 JSON 解析成它, 这里只管画
data class PvTime(val at: Long, val fmt: String, val label: String? = null)
// menu: 点按弹出下拉, 不执行 call; yes: 确认键文字; alt: 确认框第二个选项 (#2204, 协议 plugin-view-ext.ts); pending: 点下到回包前按钮上的乐观文案
data class PvAction(
    val call: String,
    val label: String,
    val args: Map<String, Any> = emptyMap(),
    val confirm: String? = null,
    val tone: String? = null,
    val icon: String? = null,
    val menu: List<PvAction> = emptyList(),
    val yes: String? = null,
    val alt: PvAction? = null,
    val pending: String? = null,
    // 乐观补丁 (#2351, 协议 ViewAction.optimistic) 的 JSON 原文, 宿主点下先套
    val optimistic: String? = null,
    // 1.13 pop: 点了弹出的只读节点 (底部弹层), 不执行 call; 对象形确认 ask 解析时已折成 confirm + yes + tone
    val pop: List<PvNode> = emptyList(),
)
// copy (1.13): 值旁一个复制按钮
data class PvCell(val label: String, val value: String? = null, val time: PvTime? = null, val tone: String? = null, val copy: Boolean = false)
data class PvBadge(val text: String, val tone: String? = null, val live: Boolean = false)
data class PvKanbanCard(val id: String, val title: String, val meta: String? = null, val tone: String? = null, val ring: String? = null, val done: Boolean = false, val badge: PvBadge? = null)
data class PvKanbanColumn(val id: String, val title: String, val cards: List<PvKanbanCard>, val count: String? = null, val tone: String? = null, val empty: String? = null)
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
    val max: Int? = null,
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
    // 1.3 (#612): actions 常显在行尾, 不收进点开
    val pin: Boolean = false,
    // #2351: 行首缩略图与只读星级 (协议 ViewRowExt)
    val cover: PvRowCover? = null,
    val stars: PvStars? = null,
    // 1.13: 行首图标 / 头像 / 语气点, 尾部次要文字, 尾部快捷键
    val lead: PvLead? = null,
    val meta: String? = null,
    val kbd: List<String> = emptyList(),
)
/** 行首缩略图 (#2351): shape 是 thumb 方角 (默认) / round 圆形 / poster 2:3 小封面。 */
data class PvRowCover(val url: String, val shape: String = PV_COVER_THUMB)
/** 只读星级 (#2351): value 是 0 到 max 的数。 */
data class PvStars(val value: Float, val max: Int = PV_STARS_MAX)
/** 带数可点的标签 (#2351, 协议 ViewChip): action 给了可点, on 是当前选中的筛选。 */
data class PvChip(val text: String, val count: Int? = null, val action: PvAction? = null, val on: Boolean = false)
/** 评分 (#2351, 协议 ViewRatingBody): score 0 到 max, count 人数, rank 排名, mine 我的评分 (0 是没打)。 */
data class PvRating(val score: Float, val max: Int = PV_STARS_MAX, val count: Int? = null, val rank: Int? = null, val mine: Int = 0, val label: String? = null, val action: PvAction? = null)
const val PV_COVER_THUMB = "thumb"
const val PV_COVER_ROUND = "round"
const val PV_COVER_POSTER = "poster"
// 同协议 VIEW_RATING_MAX / MAX_VIEW_STARS
const val PV_STARS_MAX = 10
// 海报排法 (#2351, 协议 VIEW_POSTER_LAYOUTS)
const val PV_LAYOUT_WALL = "wall"
const val PV_LAYOUT_RAIL = "rail"
const val PV_LAYOUT_ROWS = "rows"

// 1.3 (#612): Agent 卡片与它的几行, 时间线, 需要你看; 形状同协议 ViewLine / ViewPlan / ViewCard / ViewRailItem / ViewAttnRow
data class PvLine(val text: String, val label: String? = null, val note: String? = null, val tone: String? = null, val time: PvTime? = null)
data class PvPlan(val i: Int, val n: Int, val step: String)
data class PvCard(
    val id: String,
    val title: String,
    val state: String,
    val prefix: String? = null,
    val fresh: PvBadge? = null,
    val series: Int = 0,
    val plan: PvPlan? = null,
    val ckpt: PvLine? = null,
    val now: PvLine? = null,
    val err: PvLine? = null,
    val facts: List<PvCell> = emptyList(),
    val actions: List<PvAction> = emptyList(),
    val fold: String? = null,
    val detail: List<PvNode> = emptyList(),
)
data class PvRailItem(val id: String, val time: PvTime, val text: String, val label: String? = null, val tone: String? = null, val note: String? = null, val fresh: Boolean = false)
// target: 同页一张卡片的 id, 点后滚到它并短暂高亮; 有 target 才画 › (#637)
data class PvAttnRow(val id: String, val who: String, val what: String, val text: String, val tone: String? = null, val time: PvTime? = null, val action: PvAction? = null, val target: String? = null)
// 1.4 (#909): 一张海报; progress.n 为 null 是不知道总数
/** 1.5 (#942) 格子的一格: label 短标签, on 高亮, tone 色点, dim 变淡, note 读屏说明。 */
/** 1.9 (#1259) 柱状图的一个系列: values 与横轴标签一一对应。 */
data class PvBarSeries(val label: String, val values: List<Float>, val tone: String? = null)
data class PvGridCell(val id: String, val label: String, val on: Boolean = false, val tone: String? = null, val dim: Boolean = false, val note: String? = null, val action: PvAction? = null, val next: Boolean = false, val count: String? = null)
// at "cover" (#2204): 只在封面底边画 2px 主色细条, 卡下不写进度字
data class PvPosterProgress(val i: Int, val n: Int? = null, val label: String? = null, val atCover: Boolean = false)
/** 海报左上状态标签 (#2204): 深灰底白字, on 时字用主色。 */
data class PvPosterTag(val text: String, val on: Boolean = false)
// 第二版 (#2204): tag 左上状态标签, corner 右上等宽角标, tags 卡下 #标签, hint 卡下带色点的提示; menu 长按弹出, 执行时 args 带 poster: 海报 id
data class PvPoster(
    val id: String,
    val title: String,
    val cover: String? = null,
    val sub: String? = null,
    val badge: PvBadge? = null,
    val progress: PvPosterProgress? = null,
    val dim: Boolean = false,
    val action: PvAction? = null,
    val quick: PvAction? = null,
    val tag: PvPosterTag? = null,
    val corner: String? = null,
    val tags: List<String> = emptyList(),
    val hint: PvBadge? = null,
    val menu: List<PvAction> = emptyList(),
    // #2351: 次按钮 (如 "选集"), 只在 rows 排法里和 quick 并排画, 别的排法放进长按菜单
    val aux: PvAction? = null,
)
data class PvTab(val id: String, val title: String, val badge: String? = null, val nodes: List<PvNode> = emptyList(), val icon: String? = null, val count: String? = null)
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
    // anchor (#1311): 宿主按它把这一段放到对应位置 (chat.message: 消息 seq), 别的位置不看它
    // 1.13 head: 头部图标, 标签, 计数, 右上至多 3 个动作与一个 ⋯ 菜单
    data class Section(
        val title: String?, val nodes: List<PvNode>, val summary: String? = null, val fold: Boolean = false, val anchor: String? = null,
        val icon: String? = null, val badge: PvBadge? = null, val count: String? = null, val actions: List<PvAction> = emptyList(), val menu: List<PvAction> = emptyList(),
    ) : PvNode
    data class Text(val text: String, val tone: String? = null, val size: String? = null) : PvNode
    data class Stats(val items: List<PvCell>) : PvNode
    data class Kv(val items: List<PvCell>, val layout: String? = null) : PvNode
    data class Rows(val rows: List<PvRow>, val empty: String? = null) : PvNode
    data class Tree(val nodes: List<PvTreeNode>, val empty: String? = null) : PvNode
    data class Progress(val i: Int, val n: Int, val label: String? = null, val tone: String? = null, val live: Boolean = false) : PvNode
    data class Table(val cols: List<String>, val rows: List<List<String>>) : PvNode
    data class Image(val url: String, val alt: String?) : PvNode
    data class Link(val label: String, val url: String) : PvNode
    // block (#2351): 全宽按钮, 一个一行
    data class Actions(val items: List<PvAction>, val block: Boolean = false) : PvNode
    // 1.8 (#1160): quick 是 NextTodo 的快速添加栏 (只一个文字字段, 胶囊输入框, 回车提交并清空)
    data class Form(val id: String, val fields: List<PvField>, val actions: List<PvAction>, val auto: Boolean = false, val quick: Boolean = false, val sheet: String? = null) : PvNode
    data class Banner(val text: String, val tone: String, val title: String? = null, val action: PvAction? = null) : PvNode
    data class Empty(val text: String, val tone: String? = null, val title: String? = null, val icon: String? = null, val action: PvAction? = null) : PvNode
    // 1.1: 标签页, 选中哪页由客户端记
    data class Tabs(val items: List<PvTab>) : PvNode
    // 1.3 (#612): Agent 卡片网格, 分组头, 时间线, 文件片, 需要你看, 自上次查看以来
    data class Cards(val items: List<PvCard>, val empty: String? = null) : PvNode
    data class Group(val title: String, val nodes: List<PvNode>, val icon: String? = null, val badge: PvBadge? = null, val count: String? = null) : PvNode
    data class Rail(val items: List<PvRailItem>, val peek: Int? = null, val empty: String? = null) : PvNode
    // chips (#2351): 带数可点的项; items 只是文字, 有一项带 count / action / on 时画成筛选标签
    data class Chips(val items: List<String>, val title: String? = null, val path: Boolean = false, val peek: Int? = null, val chips: List<PvChip> = emptyList()) : PvNode
    data class Attention(val rows: List<PvAttnRow>, val title: String? = null) : PvNode
    data class Digest(val title: String, val items: List<PvCell>, val quiet: String? = null, val note: String? = null, val action: PvAction? = null) : PvNode
    // 1.4 (#909): 海报墙
    // layout (#2351): wall 海报墙 (默认), rail 一行横滑, rows 左封面右文字一张一行
    data class Posters(val items: List<PvPoster>, val empty: String? = null, val layout: String = PV_LAYOUT_WALL) : PvNode
    // #2351 富节点: 条目头, 只读评分, 底部弹层 (页上一个按钮, 点开弹出 nodes)
    data class Hero(val title: String, val cover: String? = null, val backdrop: String? = null, val sub: String? = null, val facts: List<PvCell> = emptyList(), val badges: List<PvBadge> = emptyList(), val rating: PvRating? = null, val actions: List<PvAction> = emptyList()) : PvNode
    data class Rating(val body: PvRating) : PvNode
    data class Sheet(val label: String, val nodes: List<PvNode>, val icon: String? = null, val title: String? = null, val primary: Boolean = false) : PvNode
    data class Grid(val items: List<PvGridCell>, val title: String? = null, val note: String? = null, val empty: String? = null, val menu: List<PvAction> = emptyList()) : PvNode
    // 1.9 (#1259): 柱状图, focus 为 null 时高亮最后一格
    data class Bars(val labels: List<String>, val series: List<PvBarSeries>, val title: String? = null, val value: String? = null, val note: String? = null, val avg: Float? = null, val focus: Int? = null, val empty: String? = null, val line: PvBarSeries? = null) : PvNode
    // 1.10 (#1196): 热力格, start 是第一格日期, values 每天一格; focus 为 null 时高亮最后一格
    data class Heat(val start: String, val values: List<Float>, val title: String? = null, val value: String? = null, val note: String? = null, val unit: String? = null, val tone: String? = null, val focus: Int? = null, val empty: String? = null) : PvNode
    data class Kanban(val columns: List<PvKanbanColumn>, val title: String? = null, val check: PvAction? = null, val open: PvAction? = null, val move: PvAction? = null, val empty: String? = null) : PvNode
    // 1.7 (#1104): 依赖流, 事项形状同 KitFlow 的 FlowItem (协议 ViewFlowItem)
    data class Flow(
        val items: List<FlowItem>,
        val title: String? = null,
        val count: String? = null,
        val graph: Boolean = false,
        val show: String = "list",
        val empty: String? = null,
        val check: PvAction? = null,
        val open: PvAction? = null,
        val link: PvAction? = null,
        val unlink: PvAction? = null,
        // 1.8 (#1160): 可做圈的颜色 (事项 id -> tone), 待办拿它表示优先级; FlowItem 在 HX-UI 里, 圈色单独带
        val rings: Map<String, String> = emptyMap(),
    ) : PvNode
}

/** 1.2: 界面最重点的几个数字, 铃铛数据道的单行小看板读它 (#431)。 */
data class PvKpi(val label: String, val value: String? = null, val time: PvTime? = null, val tone: String? = null, val delta: PvBadge? = null, val spark: List<Float> = emptyList())

data class PluginView(val title: String?, val nodes: List<PvNode>, val refreshData: Boolean = false, val everySec: Int? = null, val kpi: List<PvKpi> = emptyList(), val accent: String? = null) {
    /** 解析来源 (宿主的 JSON): 回包的 patch 在它上面按 key 换节点再重解析; 不参与相等比较, copy 后为空 (宿主退回重取)。 */
    var src: Any? = null
}

/** 渲染器要宿主给的: 现在时刻, 本地时间格式 (clock / date / datetime), 执行动作 (回调是否成功), 打开链接。 */
interface PvHost {
    fun now(): Long
    fun local(ts: Long, fmt: String): String
    fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit)
    fun open(url: String)

    /** 点了插件界面里的图片: 返回 true 表示宿主接管, 默认 false 由 KitMedia 看大图 (image.md)。 */
    fun view(url: String, alt: String?): Boolean = false
}
