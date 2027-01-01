package com.hengxin.aioa.ui.chat

import org.json.JSONArray
import org.json.JSONObject

// 议题 (#829 #833): 群下面的一级线程, 形状照协议 protocol/src/v1/topic.ts, 接口 docs/api/topics.md; App 与截图测试共用这一份

enum class TopicStatus(val wire: String, val text: String) {
    Open("open", "进行中"), Done("done", "已结"), Dropped("dropped", "放弃");

    companion object { fun of(s: String?): TopicStatus = entries.firstOrNull { it.wire == s } ?: Open }
}

data class TopicLink(val kind: String, val url: String, val title: String? = null) {
    /** 关联胶囊上的字: "issue #831 登录页白屏", 没标题写链接去掉协议头。 */
    val label: String get() {
        val num = Topics.NUM.find(url)?.groupValues?.get(1)
        val head = if (kind == Topics.KIND_URL) "" else "$kind ${num?.let { "#$it " }.orEmpty()}"
        return (head + (title ?: if (num != null && kind != Topics.KIND_URL) "" else url.substringAfter("://"))).trim()
    }

    fun json(): JSONObject = JSONObject().put("kind", kind).put("url", url).apply { title?.let { put("title", it) } }
}

/** 议题里说过话的人与 Agent (服务端读时现算, 旧服务端没有)。 */
data class TopicPerson(val id: String, val name: String, val agent: Boolean = false)

data class TopicCard(val goal: String, val now: String? = null, val story: String? = null, val conclusion: String? = null, val refs: List<Long> = emptyList())

data class Topic(
    val id: Long,
    val room: String,
    val title: String,
    val status: TopicStatus,
    val card: TopicCard,
    val links: List<TopicLink> = emptyList(),
    val closedBy: Long? = null,
    val by: String = "",
    val at: Long = 0,
    val last: Long = 0,
    val count: Int = 0,
    val collected: List<Long> = emptyList(),
    val people: List<TopicPerson> = emptyList(),
    val peopleMore: Int = 0,
    // 主分类 (#1838): 议题自己打的; 没打为 null, 显示时按标题推断 (kit TopicTags)
    val tag: String? = null,
    // 结构化字段 (#2423): 状态, 负责人, 验收, 交付, 原话; 老服务端没有时都是空, 两端显示 "未填"
    val track: TopicTrackData = TopicTrackData(),
    // 子项与关卡 (#2426 L7, 界面 #2543): 老服务端或没挂时为空, 议题卡不出那两行
    val tree: TopicTreeData = TopicTreeData(),
) {
    val open: Boolean get() = status == TopicStatus.Open
    /** 参与人数: 列出的加没列出的。 */
    val peopleCount: Int get() = people.size + peopleMore
}

enum class TopicField(val wire: String, val text: String) {
    Title("title", "标题"), Tag("tag", "分类"), Goal("goal", "目标"), Now("now", "现在"), Story("story", "来龙去脉"),
    Conclusion("conclusion", "结论"), Refs("refs", "引用"), Links("links", "关联"), Status("status", "状态"),
    State("state", "进行状态"), Owner("owner", "负责人"), Acceptance("acceptance", "验收"), Delivery("delivery", "交付"), Source("source", "原话"), Budget("budget", "预算");

    companion object { fun of(s: String?): TopicField? = entries.firstOrNull { it.wire == s } }
}

/** 改卡记录一行; before / after 已写成给人看的字。 */
data class TopicEdit(val id: Long, val topic: Long, val by: String, val name: String, val at: Long, val field: TopicField, val before: String, val after: String, val reverted: Long? = null)

data class TopicAnchor(val anchor: Long, val seqs: List<Long>)

/** 未归类视图一条 (同协议 TopicUnsortedItem): 本群没挂议题的派活, line 服务端拼好 ("已接入 · 01/01 19:30 派"), 只列不开议题。 */
data class TopicUnsorted(val gid: String, val name: String, val at: Long, val line: String)

/** 议题列表的筛选: 进行中 / 已结 (含放弃) / 全部。 */
enum class TopicFilter(val text: String) { Open("进行中"), Done("已结"), All("全部") }

/** 群流里排出来的一格: topic 非空是议题卡 (end 为结论卡), under 非空是展开在那张卡下的被收进的消息。 */
data class TopicSlot<T>(val item: T, val topic: Topic? = null, val end: Boolean = false, val under: Long? = null)

object Topics {
    const val KIND_ISSUE = "issue"
    const val KIND_PR = "pr"
    const val KIND_URL = "url"
    const val KEY_PREFIX = "topic:"
    const val END_SUFFIX = ":end"
    const val TITLE_MAX = 200
    const val EMPTY = "(空)"
    // 切点 (功能阐述 #833): 界面部位用 Point(id) 包住, 插件与内部的皮按 id 叠加
    const val POINT_CARD = "ui.chat.topic.card"
    const val POINT_STREAM = "ui.chat.topic.stream"
    const val POINT_MENU = "ui.chat.topic.menu"
    const val POINT_LIST = "ui.chat.topic.list"
    const val POINT_PANEL = "ui.chat.topic.panel"
    const val POINT_COMPOSE = "ui.chat.topic.compose"
    const val POINT_REPO = "ui.group.repo"
    const val POINT_UNSORTED = "ui.chat.topic.unsorted"
    // 同协议 TOPIC_UNSORTED_TITLE / TOPIC_UNSORTED_HINT
    const val UNSORTED_TITLE = "未归类"
    const val UNSORTED_HINT = "没挂议题的派活, 不会自动开议题; 点 挂到议题 收进去"
    // 同协议 TOPIC_UNSORTED_ATTACH (#2594, 切点 topic.unsorted.attach)
    const val UNSORTED_ATTACH = "挂到议题"
    const val UNSORTED_ATTACH_NEW = "新议题…"
    fun attachNote(name: String) = "把 $name 收进议题, 之后 @ 它就在议题里接活"
    const val SEND_LABEL = "发到议题"
    const val ROOM_HINT = "在议题里说话, @ Agent 就是派活"
    const val PANEL_NOTE = "Agent 只读这张卡和议题里的消息"
    const val SWITCH_HINT = "关掉就和现在一样只发消息; 这个群记住你的选择"
    const val ANCHOR_LINE = "从这里开始 · 勾上更早的一条可上移"
    internal val NUM = Regex("""/(?:issues|pull)/(\d+)""")
    private const val MINUTE = 60_000L
    private const val HOUR = 60 * MINUTE
    private const val DAY = 24 * HOUR

    fun parse(o: JSONObject?): Topic? {
        if (o == null) return null
        val id = o.optLong("id").takeIf { it > 0 } ?: return null
        val c = o.optJSONObject("card") ?: JSONObject()
        return Topic(
            id = id,
            room = o.optString("room"),
            title = o.optString("title"),
            status = TopicStatus.of(o.optString("status")),
            card = TopicCard(c.optString("goal"), str(c, "now"), str(c, "story"), str(c, "conclusion"), seqs(c.optJSONArray("refs"))),
            links = links(o.optJSONArray("links")),
            closedBy = o.optLong("closedBy").takeIf { it > 0 },
            by = o.optString("by"),
            at = o.optLong("at"),
            last = o.optLong("last"),
            count = o.optInt("count"),
            collected = seqs(o.optJSONArray("collected")),
            people = people(o.optJSONArray("people")),
            peopleMore = o.optInt("peopleMore"),
            tag = str(o, "tag"),
            track = TopicTrack.parse(o),
            tree = TopicTree.parse(o),
        )
    }

    /** GET topics 的回应: 议题们与没列出的个数。 */
    fun list(o: JSONObject): Pair<List<Topic>, Int> =
        (0 until (o.optJSONArray("topics")?.length() ?: 0)).mapNotNull { parse(o.optJSONArray("topics")?.optJSONObject(it)) } to o.optInt("hidden")

    /** GET topics 回应里的 unsorted (旧服务端没有, 给空)。 */
    fun unsorted(o: JSONObject): List<TopicUnsorted> = (0 until (o.optJSONArray("unsorted")?.length() ?: 0)).mapNotNull { i ->
        o.optJSONArray("unsorted")?.optJSONObject(i)?.let { u -> u.optString("gid").ifEmpty { null }?.let { TopicUnsorted(it, u.optString("name").ifEmpty { it }, u.optLong("at"), u.optString("line")) } }
    }

    fun edits(o: JSONObject): List<TopicEdit> = (0 until (o.optJSONArray("edits")?.length() ?: 0)).mapNotNull { i -> o.optJSONArray("edits")?.optJSONObject(i)?.let(::edit) }

    fun edit(o: JSONObject): TopicEdit? {
        val f = TopicField.of(o.optString("field")) ?: return null
        return TopicEdit(o.optLong("id"), o.optLong("topic"), o.optString("by"), o.optString("name").ifEmpty { o.optString("by") }, o.optLong("at"), f, valueText(f, o.opt("before")), valueText(f, o.opt("after")), o.optLong("reverted").takeIf { it > 0 })
    }

    fun anchor(o: JSONObject): TopicAnchor = TopicAnchor(o.optLong("anchor"), seqs(o.optJSONArray("seqs")))

    /** 改卡记录里的值写成字: 文字原样, 引用 "#1 #2", 关联按胶囊字, 状态中文; 空写 (空)。 */
    fun valueText(f: TopicField, v: Any?): String = when {
        v == null || v == JSONObject.NULL -> EMPTY
        f == TopicField.Status -> TopicStatus.of(v.toString()).text
        f == TopicField.Refs -> seqs(v as? JSONArray).joinToString(" ") { "#$it" }.ifEmpty { EMPTY }
        f == TopicField.Links -> links(v as? JSONArray).joinToString(", ") { it.label }.ifEmpty { EMPTY }
        else -> (TopicTrack.valueText(f, v) ?: v.toString()).ifBlank { EMPTY }
    }

    /** 群流里带议题的消息是哪种: 去重键 topic:<id>:end 是结论卡, 其余是议题卡 (同协议 topicMsgKind)。 */
    fun isEnd(dedupeKey: String?, id: Long): Boolean = dedupeKey == "$KEY_PREFIX$id$END_SUFFIX"

    /** 切点 topic.list.order 的 core (同协议 topicOrder): 进行中在前, 按最近动静从新到旧。 */
    fun order(list: List<Topic>, all: Boolean = true): List<Topic> =
        list.filter { all || it.open }.sortedWith(compareBy<Topic> { if (it.open) 0 else 1 }.thenByDescending { it.last }.thenByDescending { it.id })

    fun filter(list: List<Topic>, f: TopicFilter): List<Topic> = order(list.filter { f == TopicFilter.All || (f == TopicFilter.Open) == it.open })

    fun count(list: List<Topic>, f: TopicFilter): Int = list.count { f == TopicFilter.All || (f == TopicFilter.Open) == it.open }

    /** 卡与列表行的次行: 进行中写 "现在", 没有写目标; 已结写结论 (同协议 topicCardText)。 */
    fun line(t: Topic): String = if (t.open) t.card.now ?: t.card.goal else t.card.conclusion ?: t.card.goal

    /** "3 人参与 · 14 条 · 2 分钟前"; 旧服务端没给参与者时不写人数。 */
    fun facts(t: Topic, now: Long): String =
        listOfNotNull(t.peopleCount.takeIf { it > 0 }?.let { "$it 人参与" }, "${t.count} 条", t.last.takeIf { it > 0 }?.let { ago(it, now) }).joinToString(" · ")

    /** 议题卡 "参与" 一行的名字: 列出的名字, 还有没列出的写 "等 N 人"。 */
    fun peopleText(t: Topic): String = t.people.joinToString(", ") { it.name } + if (t.peopleMore > 0) " 等 ${t.peopleCount} 人" else ""

    fun ago(ts: Long, now: Long): String {
        val d = (now - ts).coerceAtLeast(0)
        return when {
            d < MINUTE -> "刚刚"
            d < HOUR -> "${d / MINUTE} 分钟前"
            d < DAY -> "${d / HOUR} 小时前"
            else -> "${d / DAY} 天前"
        }
    }

    fun foldText(n: Int, open: Boolean): String = if (open) "收起 $n 条收进议题的消息" else "$n 条已收进议题, 展开"

    fun pickNote(after: Int, picked: Int): String = "起点之后 $after 条, 已选 $picked 条; 点勾选框去掉闲聊"

    fun entryText(open: Int): String = if (open > 0) "议题 $open" else "议题"

    /** 静 (新稿 v5) 议题里输入框的占位字。 */
    fun sendHint(t: Topic): String = "发到 #${t.id}"

    fun roomSub(group: String, t: Topic): String = "$group › 议题 · ${t.status.text}"

    fun closeTitle(t: Topic): String = "结议题 \"${t.title}\"?"

    /** 开成议题的标题预填: @ 那句的首行, 去掉 @名字, 最多 200 字。 */
    fun titleFrom(draft: String, names: List<String>): String {
        var s = draft.trim().substringBefore('\n')
        names.sortedByDescending { it.length }.forEach { s = s.replace("@$it", " ") }
        return s.replace(Regex("""\s+"""), " ").trim().take(TITLE_MAX)
    }

    /** 用户粘贴的关联链接猜 kind: /pull/ 是 PR, /issues/ 是 issue, 其余 url; 不是 http(s) 给 null。 */
    fun linkOf(raw: String): TopicLink? {
        val u = raw.trim()
        if (!Regex("""^https?://\S+$""").matches(u)) return null
        val kind = when {
            "/pull/" in u -> KIND_PR
            "/issues/" in u -> KIND_ISSUE
            else -> KIND_URL
        }
        return TopicLink(kind, u)
    }

    /** POST topics 的正文: 给了 anchor / seqs 才从群流收消息。 */
    fun createBody(title: String, links: List<TopicLink>, anchor: Long? = null, seqs: List<Long>? = null, goal: String? = null): JSONObject = JSONObject().apply {
        put("title", title.trim())
        goal?.takeIf { it.isNotBlank() }?.let { put("goal", it.trim()) }
        if (links.isNotEmpty()) put("links", JSONArray(links.map { it.json() }))
        anchor?.takeIf { it > 0 }?.let { put("anchor", it) }
        seqs?.let { put("seqs", JSONArray(it)) }
    }

    /**
     * 切点 ui.chat.topic.stream 的 core (群流怎么排, 同 docs/api/topics.md 第 1 节): 发进议题的不出现; 议题卡只留每个议题最新的一版,
     * 放在它自己的 seq (#904 主流严格按时间, 不再钉在议题根 seq); 收进议题的消息从原位置拿掉, 展开时按原顺序接在那张卡下。
     * 已结的议题只留一张卡 (#1086, 同 Web topicStream): 卡在本地且已结时结论消息不再单出一格, 历史已结同样; 卡不在本地时结论照常。
     */
    fun <T> arrange(items: List<T>, seq: (T) -> Long, inTopic: (T) -> Boolean, cardOf: (T) -> Pair<Topic, Boolean>?, expanded: Set<Long>): List<TopicSlot<T>> {
        val shown = items.filter { !inTopic(it) }
        val cards = HashMap<Long, T>()
        shown.forEach { m -> cardOf(m)?.takeIf { !it.second }?.let { (t) -> if (cards[t.id]?.let { seq(it) < seq(m) } != false) cards[t.id] = m } }
        val topicOf = cards.mapValues { cardOf(it.value)!!.first }
        val collected = topicOf.values.flatMapTo(HashSet()) { it.collected }
        val closed = topicOf.filterValues { !it.open }.keys
        val bySeq = shown.associateBy(seq)
        val base = shown.filter { m ->
            val c = cardOf(m)
            when {
                c != null && !c.second -> cards[c.first.id] === m
                c != null -> c.first.id !in closed
                else -> seq(m) !in collected
            }
        }
        val keyed = base.map { m -> m to seq(m) }.sortedBy { it.second }
        val out = ArrayList<TopicSlot<T>>(shown.size)
        keyed.forEach { (m, _) ->
            val c = cardOf(m)
            out += TopicSlot(m, c?.first, c?.second == true)
            val t = c?.first?.takeIf { !c.second } ?: return@forEach
            if (t.id in expanded) t.collected.sorted().mapNotNull(bySeq::get).forEach { out += TopicSlot(it, under = t.id) }
        }
        return out
    }

    private fun str(o: JSONObject, k: String): String? = if (o.isNull(k)) null else o.optString(k).ifBlank { null }

    private fun seqs(a: JSONArray?): List<Long> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optLong(it)?.takeIf { s -> s > 0 } }

    private fun people(a: JSONArray?): List<TopicPerson> = (0 until (a?.length() ?: 0)).mapNotNull { i ->
        a?.optJSONObject(i)?.let { o -> o.optString("id").ifEmpty { null }?.let { TopicPerson(it, o.optString("name").ifEmpty { it }, o.optBoolean("agent")) } }
    }

    private fun links(a: JSONArray?): List<TopicLink> = (0 until (a?.length() ?: 0)).mapNotNull { i ->
        a?.optJSONObject(i)?.let { o -> o.optString("url").ifEmpty { null }?.let { TopicLink(o.optString("kind").ifEmpty { KIND_URL }, it, str(o, "title")) } }
    }
}
