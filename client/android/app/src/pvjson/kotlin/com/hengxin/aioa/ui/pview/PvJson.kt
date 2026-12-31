package com.hengxin.aioa.ui.pview

import com.hengxin.hxui.FlowItem
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvAttnRow
import com.hengxin.aioa.kit.PvBadge
import com.hengxin.aioa.kit.PvCard
import com.hengxin.aioa.kit.PvCell
import com.hengxin.aioa.kit.PvChip
import com.hengxin.aioa.kit.PvRating
import com.hengxin.aioa.kit.PvRowCover
import com.hengxin.aioa.kit.PvStars
import com.hengxin.aioa.kit.PV_COVER_THUMB
import com.hengxin.aioa.kit.PV_LAYOUT_WALL
import com.hengxin.aioa.kit.PV_STARS_MAX
import com.hengxin.aioa.kit.PvField
import com.hengxin.aioa.kit.PvKpi
import com.hengxin.aioa.kit.PvLine
import com.hengxin.aioa.kit.PvLink
import com.hengxin.aioa.kit.PvNode
import com.hengxin.aioa.kit.PvOption
import com.hengxin.aioa.kit.PvPlan
import com.hengxin.aioa.kit.PvPoster
import com.hengxin.aioa.kit.PvGridCell
import com.hengxin.aioa.kit.PvBarSeries
import com.hengxin.aioa.kit.PvKanbanCard
import com.hengxin.aioa.kit.PvKanbanColumn
import com.hengxin.aioa.kit.PvPosterProgress
import com.hengxin.aioa.kit.PvPosterTag
import com.hengxin.aioa.kit.PvRailItem
import com.hengxin.aioa.kit.PvRow
import com.hengxin.aioa.kit.PvTab
import com.hengxin.aioa.kit.PvTime
import com.hengxin.aioa.kit.PvToggle
import com.hengxin.aioa.kit.PvTreeNode
import org.json.JSONArray
import org.json.JSONObject

private const val K_LABEL = "label"
private const val K_TONE = "tone"
private const val K_TITLE = "title"
private const val K_NODES = "nodes"
private const val K_ITEMS = "items"
private const val K_ROWS = "rows"
private const val K_EMPTY = "empty"
private const val K_TEXT = "text"
// 同协议 MAX_POSTER_TAGS (#2204)
private const val MAX_POSTER_TAGS = 3
private const val K_VALUE = "value"
private const val K_URL = "url"
private const val K_TIME = "time"
private const val K_BADGES = "badges"
private const val K_ACTION = "action"
private const val K_ACTIONS = "actions"
private const val K_NOTE = "note"
private const val K_PEEK = "peek"
private const val K_KEY = "key"
private const val K_NODE = "node"
private const val K_MENU = "menu"
private const val K_COVER = "cover"
private const val K_COUNT = "count"
private const val K_MAX = "max"
private const val K_RATING = "rating"
private const val K_ICON = "icon"
private const val K_FACTS = "facts"
private const val K_ON = "on"

/** 插件界面 JSON (protocol/src/v1/plugin-view.ts, 1.1 含行 facts 与 tabs, 1.3 含 Agent 节点, 1.13 新节点见 PvJsonV113) 转成共享组件库的模型; 认不出的节点跳过, 不让整页挂掉。 */
object PvJson {
    fun view(o: JSONObject): PluginView {
        val r = o.optJSONObject("refresh")
        return PluginView(o.str(K_TITLE), nodes(o.optJSONArray(K_NODES)), r?.optBoolean("data") == true, r?.optInt("everySec")?.takeIf { it > 0 }, o.optJSONArray("kpi").map(::kpi), o.str("accent"))
            .apply { src = o }
    }

    /**
     * 回包的局部替换 (协议 ViewReply.patch): 在界面 JSON 的副本里把 key 相同的节点原地换掉 (node 为 null 删掉), 其余不动;
     * 有一个 key 找不到就回 null, 宿主退回重取整页。
     */
    fun patch(view: JSONObject, ops: JSONArray): JSONObject? {
        val out = JSONObject(view.toString())
        for (i in 0 until ops.length()) {
            val op = ops.optJSONObject(i) ?: return null
            val key = op.str(K_KEY) ?: return null
            if (!swap(out, key, if (op.isNull(K_NODE)) null else op.optJSONObject(K_NODE))) return null
        }
        return out
    }

    private fun JSONObject.keyed(key: String) = str(K_KEY) == key

    private fun swap(o: JSONObject, key: String, node: JSONObject?): Boolean {
        for (k in o.keys().asSequence().toList()) {
            when (val v = o.opt(k)) {
                is JSONObject -> if (v.keyed(key)) {
                    if (node == null) o.remove(k) else o.put(k, node)
                    return true
                } else if (swap(v, key, node)) return true
                is JSONArray -> if (swapIn(v, key, node)) return true
            }
        }
        return false
    }

    private fun swapIn(a: JSONArray, key: String, node: JSONObject?): Boolean {
        for (i in 0 until a.length()) {
            val v = a.optJSONObject(i) ?: continue
            if (v.keyed(key)) {
                if (node == null) a.remove(i) else a.put(i, node)
                return true
            }
            if (swap(v, key, node)) return true
        }
        return false
    }

    private fun kpi(o: JSONObject): PvKpi {
        val spark = o.optJSONArray("spark")
        return PvKpi(
            o.optString(K_LABEL), o.str(K_VALUE), time(o.optJSONObject(K_TIME)), o.str(K_TONE), o.optJSONObject("delta")?.let(::badge),
            if (spark == null) emptyList() else (0 until spark.length()).map { spark.optDouble(it).toFloat() },
        )
    }

    private fun JSONObject.str(k: String): String? = if (has(k) && !isNull(k)) optString(k) else null

    private fun <T> JSONArray?.map(fn: (JSONObject) -> T?): List<T> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(fn) }

    private fun strings(a: JSONArray?): List<String> = if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }

    private fun scalars(o: JSONObject?): Map<String, Any> = o?.keys()?.asSequence()?.associateWith { o.get(it) } ?: emptyMap()

    internal fun time(o: JSONObject?): PvTime? = o?.let { PvTime(it.optLong("at"), it.optString("fmt"), it.str(K_LABEL)) }

    // 1.13: ask (对象形确认) 折成 confirm + yes + tone, 同协议 downAsk, 确认框照旧; pop 是点了弹出的只读节点
    internal fun action(o: JSONObject?): PvAction? = o?.let {
        val ask = PvJsonV113.ask(it)
        PvAction(
            it.optString("call"), it.optString(K_LABEL), scalars(it.optJSONObject("args")), ask?.confirm ?: it.str("confirm"), it.str(K_TONE) ?: ask?.tone, it.str(K_ICON), it.optJSONArray(K_MENU).map(::action),
            it.str("yes") ?: ask?.yes, action(it.optJSONObject("alt")), it.str("pending"), it.optJSONArray("optimistic")?.toString(), nodes(it.optJSONArray("pop")),
        )
    }

    internal fun badge(o: JSONObject) = PvBadge(o.optString(K_TEXT), o.str(K_TONE), o.optBoolean("live"))

    private fun cell(o: JSONObject) = PvCell(o.optString(K_LABEL), o.str(K_VALUE), time(o.optJSONObject(K_TIME)), o.str(K_TONE), o.optBoolean("copy"))

    private fun field(o: JSONObject) = PvField(
        o.optString("name"), o.optString(K_LABEL), o.optString("type"), if (o.has(K_VALUE)) o.get(K_VALUE) else null, o.str("placeholder"),
        o.optJSONArray("options").map { PvOption(it.optString(K_VALUE), it.optString(K_LABEL)) }, o.str("hint"), if (o.has(K_MAX)) o.optInt(K_MAX) else null,
    )

    private fun row(o: JSONObject): PvRow {
        val spark = o.optJSONArray("spark")
        return PvRow(
            o.optString("id"), o.optString(K_TITLE), o.str("subtitle"), o.str(K_VALUE), o.str(K_TONE), o.optJSONObject("delta")?.let(::badge), o.str(K_NOTE),
            o.optBoolean("dim"), o.optJSONArray(K_BADGES).map(::badge), time(o.optJSONObject(K_TIME)),
            if (spark == null) emptyList() else (0 until spark.length()).map { spark.optDouble(it).toFloat() },
            o.optJSONArray("links").map { PvLink(it.optString(K_LABEL), it.optString(K_URL)) },
            o.optJSONObject("toggle")?.let { t -> action(t.optJSONObject(K_ACTION))?.let { PvToggle(t.optBoolean(K_ON), it) } },
            o.optJSONArray(K_ACTIONS).map(::action), nodes(o.optJSONArray("detail")), o.optJSONArray(K_FACTS).map(::cell), o.optBoolean("pin"),
            o.optJSONObject(K_COVER)?.let { c -> c.str(K_URL)?.let { PvRowCover(it, c.str("shape") ?: PV_COVER_THUMB) } },
            o.optJSONObject("stars")?.let { PvStars(it.optDouble(K_VALUE).toFloat(), it.optMax()) },
            PvJsonV113.lead(o.optJSONObject("lead")), o.str("meta"), strings(o.optJSONArray("kbd")),
        )
    }

    // #2351: 评分 (hero.rating 与 rating 节点同形), 带数可点的标签
    private fun JSONObject.optMax(): Int = if (has(K_MAX)) optInt(K_MAX).takeIf { it > 0 } ?: PV_STARS_MAX else PV_STARS_MAX

    private fun JSONObject.optCount(k: String): Int? = if (has(k) && !isNull(k)) optInt(k) else null

    private fun rating(o: JSONObject) = PvRating(o.optDouble("score").toFloat(), o.optMax(), o.optCount(K_COUNT), o.optCount("rank"), o.optInt("mine"), o.str(K_LABEL), action(o.optJSONObject(K_ACTION)))

    private fun chips(a: JSONArray?): List<PvChip> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { i ->
        a.optJSONObject(i)?.let { PvChip(it.optString(K_TEXT), it.optCount(K_COUNT), action(it.optJSONObject(K_ACTION)), it.optBoolean(K_ON)) } ?: a.optString(i).takeIf { it.isNotEmpty() }?.let { PvChip(it) }
    }

    // 1.3 (#612): Agent 卡片, 时间线, 需要你看
    private fun line(o: JSONObject?): PvLine? = o?.let { PvLine(it.optString(K_TEXT), it.str(K_LABEL), it.str(K_NOTE), it.str(K_TONE), time(it.optJSONObject(K_TIME))) }

    private fun card(o: JSONObject): PvCard = PvCard(
        o.optString("id"), o.optString(K_TITLE), o.optString("state"), o.str("prefix"), o.optJSONObject("fresh")?.let(::badge), o.optInt("series"),
        o.optJSONObject("plan")?.let { PvPlan(it.optInt("i"), it.optInt("n"), it.optString("step")) },
        line(o.optJSONObject("ckpt")), line(o.optJSONObject("now")), line(o.optJSONObject("err")), o.optJSONArray(K_FACTS).map(::cell),
        o.optJSONArray(K_ACTIONS).map(::action), o.str("fold"), nodes(o.optJSONArray("detail")),
    )

    private fun rail(o: JSONObject): PvRailItem? = time(o.optJSONObject(K_TIME))?.let { PvRailItem(o.optString("id"), it, o.optString(K_TEXT), o.str(K_LABEL), o.str(K_TONE), o.str(K_NOTE), o.optBoolean("fresh")) }

    private fun attn(o: JSONObject) = PvAttnRow(o.optString("id"), o.optString("who"), o.optString("what"), o.optString(K_TEXT), o.str(K_TONE), time(o.optJSONObject(K_TIME)), action(o.optJSONObject(K_ACTION)), o.str("target"))

    private fun poster(o: JSONObject) = PvPoster(
        o.optString("id"), o.optString(K_TITLE), o.str("cover"), o.str("sub"), o.optJSONObject("badge")?.let(::badge),
        o.optJSONObject("progress")?.let { PvPosterProgress(it.optInt("i"), if (it.has("n")) it.optInt("n") else null, it.str(K_LABEL), it.str("at") == "cover") },
        o.optBoolean("dim"), action(o.optJSONObject(K_ACTION)), action(o.optJSONObject("quick")),
        o.optJSONObject("tag")?.let { PvPosterTag(it.optString(K_TEXT), it.optBoolean(K_ON)) }, o.str("corner"),
        strings(o.optJSONArray("tags")).take(MAX_POSTER_TAGS), o.optJSONObject("hint")?.let(::badge), o.optJSONArray(K_MENU).map(::action),
        action(o.optJSONObject("aux")),
    )

    private fun gridCell(o: JSONObject) = PvGridCell(o.optString("id"), o.optString(K_LABEL), o.optBoolean(K_ON), o.str(K_TONE), o.optBoolean("dim"), o.str(K_NOTE), action(o.optJSONObject(K_ACTION)), o.optBoolean("next"), o.str(K_COUNT))

    // 1.8 (#1160): 依赖流里可做圈的颜色, 事项 id -> tone
    private fun rings(a: JSONArray?): Map<String, String> = a.map { it }.mapNotNull { o -> o.str("ring")?.let { o.optString("id") to it } }.toMap()

    // 1.7 (#1104): 依赖流的一项
    private fun flowItem(o: JSONObject) = FlowItem(
        o.optString("id"), o.optString(K_TITLE), o.optString("state"), strings(o.optJSONArray("after")), o.str("meta"), o.str(K_TONE), o.optInt("unlocks"), o.str("place"),
    )

    private fun JSONObject.peek(): Int? = if (has(K_PEEK)) optInt(K_PEEK).takeIf { it > 0 } else null

    private fun tree(o: JSONObject): PvTreeNode = PvTreeNode(
        o.optString("id"), o.optString(K_TITLE), o.optJSONArray("summary").map(::cell), o.optJSONArray(K_BADGES).map(::badge),
        if (o.has("open")) o.optBoolean("open") else null, o.optJSONArray("children").map(::tree), o.optJSONArray(K_ROWS).map(::row),
    )

    fun nodes(a: JSONArray?): List<PvNode> = a.map(::node)

    private fun node(o: JSONObject): PvNode? = when (o.optString("t")) {
        "section" -> PvNode.Section(
            o.str(K_TITLE), nodes(o.optJSONArray(K_NODES)), o.str("summary"), o.optBoolean("fold"), o.str("anchor"),
            o.str(K_ICON), o.optJSONObject("badge")?.let(::badge), o.str(K_COUNT), o.optJSONArray(K_ACTIONS).map(::action), o.optJSONArray(K_MENU).map(::action),
        )
        "text" -> PvNode.Text(o.optString(K_TEXT), o.str(K_TONE), o.str("size"))
        "stats" -> PvNode.Stats(o.optJSONArray(K_ITEMS).map(::cell))
        "kv" -> PvNode.Kv(o.optJSONArray(K_ITEMS).map(::cell), o.str("layout"))
        "list" -> PvNode.Rows(o.optJSONArray(K_ROWS).map(::row), o.str(K_EMPTY))
        "tree" -> PvNode.Tree(o.optJSONArray(K_NODES).map(::tree), o.str(K_EMPTY))
        "progress" -> PvNode.Progress(o.optInt("i"), o.optInt("n"), o.str(K_LABEL), o.str(K_TONE), o.optBoolean("live"))
        "table" -> PvNode.Table(strings(o.optJSONArray("cols")), o.optJSONArray(K_ROWS)?.let { r -> (0 until r.length()).map { strings(r.optJSONArray(it)) } } ?: emptyList())
        "image" -> PvNode.Image(o.optString(K_URL), o.str("alt"))
        "link" -> PvNode.Link(o.optString(K_LABEL), o.optString(K_URL))
        "actions" -> PvNode.Actions(o.optJSONArray(K_ITEMS).map(::action), o.optBoolean("block"))
        "form" -> PvNode.Form(o.optString("id"), o.optJSONArray("fields").map(::field), o.optJSONArray(K_ACTIONS).map(::action), o.optBoolean("auto"), o.optBoolean("quick"), o.str("sheet"))
        "banner" -> PvNode.Banner(o.optString(K_TEXT), o.optString(K_TONE), o.str(K_TITLE), action(o.optJSONObject(K_ACTION)))
        "empty" -> PvNode.Empty(o.optString(K_TEXT), o.str(K_TONE), o.str(K_TITLE), o.str(K_ICON), action(o.optJSONObject(K_ACTION)))
        // 1.1: 标签页, 每页一串节点
        "tabs" -> PvNode.Tabs(o.optJSONArray(K_ITEMS).map { PvTab(it.optString("id"), it.optString(K_TITLE), it.str("badge"), nodes(it.optJSONArray(K_NODES)), it.str(K_ICON), it.str(K_COUNT)) })
        "cards" -> PvNode.Cards(o.optJSONArray(K_ITEMS).map(::card), o.str(K_EMPTY))
        "group" -> PvNode.Group(o.optString(K_TITLE), nodes(o.optJSONArray(K_NODES)), o.str(K_ICON), o.optJSONObject("badge")?.let(::badge), o.str(K_COUNT))
        "rail" -> PvNode.Rail(o.optJSONArray(K_ITEMS).map(::rail), o.peek(), o.str(K_EMPTY))
        "chips" -> chips(o.optJSONArray(K_ITEMS)).let { c -> PvNode.Chips(c.map { it.text }, o.str(K_TITLE), o.optBoolean("path"), o.peek(), c) }
        "attention" -> PvNode.Attention(o.optJSONArray(K_ROWS).map(::attn), o.str(K_TITLE))
        "digest" -> PvNode.Digest(o.optString(K_TITLE), o.optJSONArray(K_ITEMS).map(::cell), o.str("quiet"), o.str(K_NOTE), action(o.optJSONObject(K_ACTION)))
        // 1.4 (#909): 海报墙
        "posters" -> PvNode.Posters(o.optJSONArray(K_ITEMS).map(::poster), o.str(K_EMPTY), o.str("layout") ?: PV_LAYOUT_WALL)
        // #2351: 条目头, 评分, 底部弹层
        "hero" -> PvNode.Hero(
            o.optString(K_TITLE), o.str(K_COVER), o.str("backdrop"), o.str("sub"), o.optJSONArray(K_FACTS).map(::cell), o.optJSONArray(K_BADGES).map(::badge),
            o.optJSONObject(K_RATING)?.let(::rating), o.optJSONArray(K_ACTIONS).map(::action),
        )
        K_RATING -> PvNode.Rating(rating(o))
        "sheet" -> PvNode.Sheet(o.optString(K_LABEL), nodes(o.optJSONArray(K_NODES)), o.str(K_ICON), o.str(K_TITLE), o.str(K_TONE) == "primary")
        "grid" -> PvNode.Grid(o.optJSONArray(K_ITEMS).map(::gridCell), o.str(K_TITLE), o.str(K_NOTE), o.str(K_EMPTY), o.optJSONArray(K_MENU).map(::action))
        // 1.7 (#1104): 依赖流
        "flow" -> PvNode.Flow(
            o.optJSONArray(K_ITEMS).map(::flowItem), o.str(K_TITLE), o.str(K_COUNT), o.optBoolean("graph"), o.str("show") ?: "list", o.str(K_EMPTY),
            action(o.optJSONObject("check")), action(o.optJSONObject("open")), action(o.optJSONObject("link")), action(o.optJSONObject("unlink")),
            rings(o.optJSONArray(K_ITEMS)),
        )
        // 1.9 (#1259): 柱状图
        "bars" -> PvNode.Bars(
            strings(o.optJSONArray("labels")), o.optJSONArray("series").map(::barSeries), o.str(K_TITLE), o.str(K_VALUE), o.str(K_NOTE),
            if (o.has("avg")) o.optDouble("avg").toFloat() else null, if (o.has("focus")) o.optInt("focus") else null, o.str(K_EMPTY),
            o.optJSONObject("line")?.let(::barSeries),
        )
        // 1.10 (#1196): 热力格
        "heat" -> PvNode.Heat(
            o.optString("start"), o.optJSONArray("values").let { v -> if (v == null) emptyList() else (0 until v.length()).map { v.optDouble(it).toFloat() } },
            o.str(K_TITLE), o.str(K_VALUE), o.str(K_NOTE), o.str("unit"), o.str(K_TONE), if (o.has("focus")) o.optInt("focus") else null, o.str(K_EMPTY),
        )
        // 1.11 (#1308): 看板
        "kanban" -> PvNode.Kanban(
            o.optJSONArray("columns").map(::kanbanColumn), o.str(K_TITLE),
            action(o.optJSONObject("check")), action(o.optJSONObject("open")), action(o.optJSONObject("move")), o.str(K_EMPTY),
        )
        // 1.13 (P3): 新节点在 PvJsonV113.kt
        else -> PvJsonV113.node(o)
    }

    private fun kanbanColumn(o: JSONObject) = PvKanbanColumn(
        o.optString("id"), o.optString(K_TITLE),
        o.optJSONArray("cards").map { c -> PvKanbanCard(c.optString("id"), c.optString(K_TITLE), c.str("meta"), c.str(K_TONE), c.str("ring"), c.optBoolean("done"), c.optJSONObject("badge")?.let(::badge)) },
        o.str(K_COUNT), o.str(K_TONE), o.str(K_EMPTY),
    )

    private fun barSeries(o: JSONObject): PvBarSeries {
        val v = o.optJSONArray("values")
        return PvBarSeries(o.optString(K_LABEL), if (v == null) emptyList() else (0 until v.length()).map { v.optDouble(it).toFloat() }, o.str(K_TONE))
    }

    /** 动作请求体: { call, args, form }。 */
    fun actBody(a: PvAction, form: Map<String, Any>?): JSONObject = JSONObject().put("call", a.call).apply {
        if (a.args.isNotEmpty()) put("args", JSONObject(a.args))
        if (!form.isNullOrEmpty()) put("form", JSONObject(form))
    }
}
