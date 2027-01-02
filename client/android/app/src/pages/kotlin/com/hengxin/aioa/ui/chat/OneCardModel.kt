package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.CtxKeys
import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.TurnState
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.proto.Mentions
import com.hengxin.hxui.ChatLook
import org.json.JSONObject

// #2340 群流 "一件事一张卡" 的分组层 (纯函数, 照 Web client/web/src/ui/chat/onecard/model.ts 移植, 单测 OneCardModelTest 与 Web model.check.ts 读同一份样例 sample.json):
// 群流消息 -> 画什么。人 (或 Agent) @ Agent 的那条是锚, 之后回它的回复, 回执, 送达出错, 引用它的补充都收进锚下的一张卡;
// 议题卡在群流只留 "变化一行"; 其余消息照旧一条一行。状态只取一处: 在线状态 (presence 的 work, 同底部胶囊与群头) > 回复 > 投递状态。
// 预览阶段 (外观 → 群聊信息 → 群流, 默认 逐条): 主人定版前不开切点, 定版时登记 ui.chat.flow.card (同 Web aop-ratchet 的登记)

/** 分组要的一条消息 (只取用得到的字段, 同 Web 的 Envelope 子集); text 是 data.summary ?? data.title, title 是 data.title。 */
data class OneMsg(
    val seq: Long,
    val ts: Long,
    val srcId: String,
    val srcName: String,
    val srcType: String? = null,
    val text: String = "",
    val title: String? = null,
    val mentions: List<String> = emptyList(),
    val replySeq: Long? = null,
    val rcptSeq: Long? = null,
    // 回合卡 data.card: 状态 (going ...), 来源 face.src, 时间线上插过的补充 note.ins (#29821)
    val cardState: String? = null,
    val cardSrc: Long? = null,
    val cardIns: List<Long> = emptyList(),
    // 议题卡 / 结论卡的 data.topic (topicEnd 为结论卡), inTopic 是发进议题的消息所在议题 (群流不出)
    val topic: Topic? = null,
    val topicEnd: Boolean = false,
    val inTopic: Long? = null,
    val deleted: Boolean = false,
    val by: String? = null,
    // 卡里对话气泡画的整段正文 (#2340 二版): 回合卡按 markdown 段 (插进来的补充 note 不算, 它自己是一条), 否则 summary ?: title; 去掉尾巴上的回执段
    val body: String = text,
)

/** 卡上的 Agent: 被 @ 的在前 (asked), 没被 @ 但回了的跟在后面; by 是在这一回合里 @ 它派活的 Agent (Agent 派 Agent, #2340 二版)。 */
data class CardAgent(val id: String, val name: String, val asked: Boolean, val by: String? = null)

/** 一张卡: 锚与收进来的消息 (按 seq)。 */
data class OneCardGroup(val anchor: OneMsg, val agents: List<CardAgent>, val folded: List<OneMsg>)

/** 议题变化一行: 同一议题连着的几条并一行, seqs 是并进来的那几条。 */
data class TopicDelta(val m: OneMsg, val topic: Topic, val from: String?, val to: String, val seqs: List<Long>)

sealed interface OneRow {
    val seq: Long
    data class Plain(val m: OneMsg) : OneRow { override val seq get() = m.seq }
    data class Card(val g: OneCardGroup) : OneRow { override val seq get() = g.anchor.seq }
    data class TopicLine(val d: TopicDelta) : OneRow { override val seq get() = d.m.seq }
}

/** 本群在线状态的一项 (同协议 PresenceEntry 的子集): topic 是它此刻在干的议题, at 是 work 的时间 (没有给 0)。 */
data class OnePresence(val id: String, val name: String, val work: CtxWork? = null, val topic: Long? = null, val at: Long = 0L)

// Check (#2403, 同 Web check): 服务端问网关忙闲问不清, 正退避再问 (presence 的 work.unsure), 回合仍开着; 不写成 已回复 也不写成 出错
enum class CardState(val key: String, val text: String) { Run("run", "进行中"), Check("check", TurnState.UNSURE_LABEL), Done("done", "已回复"), Error("error", "出错"), Wait("wait", "等你确认") }
/** 确认中 的说明 (同 Web CARD_CHECK_HINT; 安卓没有悬停, 写在卡里 在做 一行): 为什么还没落定, 最迟什么时候落定。 */
val CARD_CHECK_HINT = "网关一时说不清它闲没闲, 按 1, 2, 5 分钟再问; 最后一条回复后安静满 ${TurnState.UNSURE_CAP_MS / 60_000L} 分钟才算落定"
enum class SummaryKind(val text: String) { Doing("在做"), None("状态") }
/** 卡头一位 Agent: 名字 + 状态胶囊 (等你确认 / 出错 也只在这里); summary 只给 在做 (presence 的此刻) 与 出错 的人话原因, 不再有 结论 一行。 */
data class CardLine(val id: String, val name: String, val asked: Boolean, val state: CardState, val at: Long, val summary: String, val summaryKind: SummaryKind, val face: OneMsg? = null)
data class CardRetry(val id: String, val name: String)
/** 等你确认: 哪位问的, 问的那一句 (卡上只画胶囊, 这句给无障碍与单测)。 */
data class CardWait(val id: String, val who: String, val ask: String)
/** 出错: 卡头下面一行 (人话, 一行, 带 再 @); relink 是接入失效且自动重接没成的那条投递, 有它就给 重接 不给 再 @ (#2415, 同 Web onecard CardError.relink)。 */
data class CardErr(val id: String, val name: String, val text: String, val retry: CardRetry, val relink: MentionDelivery? = null)
// 对话 (#2340 二版, 默认展开, 正文不折不截): Agent 的回复, Agent 在这一回合里 @ 别的 Agent 派活, 人的补充; 按时间穿插
enum class ConvKind(val text: String) { Reply("回复"), Dispatch("派活"), Add("补充") }
data class ConvEntry(val key: String, val seq: Long, val at: Long, val id: String, val who: String, val human: Boolean, val kind: ConvKind, val to: List<String>, val text: String)
// 系统 (默认收起): 投递 / 重试, 回执, 出错回执, 转发回显; 插件挂在锚下的 (自动分类这类) 也收在这里
enum class ProcKind(val text: String) { Delivery("送达"), Error("出错"), Receipt("回执"), Echo("转发") }
enum class ProcTone { Danger, Success, Muted }
data class ProcEntry(val key: String, val at: Long?, val who: String, val kind: ProcKind, val text: String, val seq: Long? = null, val tone: ProcTone? = null)
data class CardView(val lines: List<CardLine>, val conversation: List<ConvEntry>, val system: List<ProcEntry>, val wait: CardWait?, val error: CardErr?, val refs: String)

object OneCards {
    /** 外观里的值 (与 Web 外观 chatFlow 同名同值): card 一件事一张卡 / event 逐条。 */
    const val FLOW_EVENT = "event"
    const val FLOW_CARD = "card"
    val FLOWS = listOf(FLOW_EVENT, FLOW_CARD)
    val FLOW_TEXT = mapOf(FLOW_EVENT to "逐条", FLOW_CARD to "一件事一张卡")
    /** 外观里存的值 -> 生效值: 选过的照用; 没选过时 静 逐条 (一回合一行, 同 v5), QQ / Multica 一件事一张卡 (#2340)。 */
    fun flowOf(v: String?, look: ChatLook): String = v?.takeIf { it in FLOWS } ?: if (look == ChatLook.Still) FLOW_EVENT else FLOW_CARD
    // 定版时登记的切点 (预览期不挂, 见文件头)
    const val POINT = "ui.chat.flow.card"

    const val TOPIC_OPEN_WORD = "进行中"
    private const val ADD_MS = 5 * 60_000L
    private const val USER = "user"
    private const val CTX = "ctx"
    private const val NOTE = "note"
    private const val MD = "markdown"
    // Agent 派 Agent 并进同一回合: 派活的 (或被派的) 已在这张卡上, 且离卡上最后一条不超过 30 分钟 (#2340 二版)
    private const val ROUND_MS = 30 * 60_000L

    // ---- 解码 (协议 Envelope 的 JSON, 样例与服务端同形) ----

    /** 一条 Envelope JSON -> OneMsg; 只有 kind=event 的才读 data (同 Web dataOf)。 */
    fun parse(o: JSONObject): OneMsg {
        val src = o.optJSONObject("source") ?: JSONObject()
        val d = if (o.optString("kind") == "event") o.optJSONObject("data") ?: JSONObject() else JSONObject()
        val title = d.optString("title").takeIf { d.has("title") && !d.isNull("title") }
        val summary = d.optString("summary").takeIf { d.has("summary") && !d.isNull("summary") }
        val card = d.optJSONObject("card")
        val parts = card?.optJSONArray("parts")
        val ins = (0 until (parts?.length() ?: 0)).mapNotNull { i -> parts?.optJSONObject(i)?.takeIf { it.optString("type") == NOTE && it.has("ins") }?.optLong("ins") }
        val md = (0 until (parts?.length() ?: 0)).mapNotNull { i -> parts?.optJSONObject(i)?.takeIf { it.optString("type") == MD }?.optString("text")?.trim()?.ifEmpty { null } }
        val topic = d.optJSONObject("topic")?.let(Topics::parse)
        val ments = o.optJSONArray("mentions")
        return OneMsg(
            seq = o.optLong("seq"),
            ts = o.optLong("ts"),
            srcId = src.optString("id"),
            srcName = src.optString("name"),
            srcType = src.optString("type").ifEmpty { null },
            text = (summary ?: title ?: "").trim(),
            title = title,
            mentions = (0 until (ments?.length() ?: 0)).map { ments!!.optString(it) },
            replySeq = o.optJSONObject("reply")?.takeIf { it.has("seq") }?.optLong("seq"),
            rcptSeq = d.optJSONObject("rcpt")?.takeIf { it.has("seq") }?.optLong("seq"),
            cardState = card?.optString("state")?.ifEmpty { null },
            cardSrc = card?.optJSONObject("face")?.takeIf { it.has("src") }?.optLong("src"),
            cardIns = ins,
            topic = topic,
            topicEnd = topic != null && o.optString("dedupeKey") == "${Topics.KEY_PREFIX}${topic.id}${Topics.END_SUFFIX}",
            inTopic = if (o.has("topic") && !o.isNull("topic")) o.optLong("topic") else null,
            deleted = o.has("deleted") && !o.isNull("deleted"),
            by = o.optString("by").ifEmpty { null },
            body = bodyOf(md.joinToString("\n\n").ifEmpty { null } ?: summary ?: title ?: ""),
        )
    }

    // 回执段: "@派活的 它的名字 已停下 (安静 2 分钟) · 用时 2 分" 起到结尾 (回合卡把回执贴在 summary 尾巴上, 气泡里不重复; 落定写已停下带原因, #2422)
    private val RCPT_TAIL = Regex("(^|\\n)@\\S+\\s+\\S+\\s+(已完成|已停下|完成|出错|超时)(\\s*\\([^)]*\\))?\\s*·\\s*用时[\\s\\S]*$")
    fun bodyOf(s: String): String = s.trim().replace(RCPT_TAIL, "").trim()

    private val MENTION_HEAD = Regex("^(?:@\\S+\\s+)+")
    /** 正文开头的 @ 名字 (画成 @ 胶囊) 与去掉它们的正文。 */
    fun mentionHead(s: String): Pair<List<String>, String> {
        val h = MENTION_HEAD.find(s) ?: return emptyList<String>() to s
        return h.value.trim().split(Regex("\\s+")).map { it.removePrefix("@") } to s.substring(h.range.last + 1).trim()
    }

    // ---- 群流 (同 Web core/topic-model.ts topicStream): 议题内消息不出, 已结议题的结论消息不单出, 收进议题的折进卡 ----

    fun stream(items: List<OneMsg>): List<OneMsg> {
        val owner = HashMap<Long, Long>()
        val closed = HashSet<Long>()
        for (m in items) {
            val t = m.topic?.takeIf { !m.topicEnd } ?: continue
            t.collected.forEach { owner[it] = t.id }
            if (!t.open) closed += t.id
        }
        return items.filter { m ->
            when {
                m.inTopic != null -> false
                m.topic != null && m.topicEnd && m.topic.id in closed -> false
                m.topic == null && owner.containsKey(m.seq) -> false
                else -> true
            }
        }
    }

    // ---- 分组 ----

    fun agentMentionsOf(m: OneMsg): List<String> = m.mentions.filter { it.startsWith(CtxKeys.MENTION_PREFIX) || it.startsWith(Mentions.AGENT_PREFIX) }
    private fun isAgent(m: OneMsg) = m.srcType == CTX || m.srcId.startsWith(CtxKeys.MENTION_PREFIX)
    private fun isHuman(m: OneMsg) = m.srcType == USER
    private fun isTopicMsg(m: OneMsg) = m.topic != null
    // 这条接在哪一条后面: 引用, 回执, 回合卡的来源
    private fun linksOf(m: OneMsg): List<Long> = listOfNotNull(m.replySeq, m.rcptSeq, m.cardSrc)

    private class Building(val anchor: OneMsg, val agents: MutableList<CardAgent>, val folded: MutableList<OneMsg> = ArrayList(), var lastTs: Long = anchor.ts)

    /**
     * 分组: rows 是群流里要画的 (按 seq, 已去掉议题内消息), all 是本地读到的全部 (含议题里的回复, 有就收进卡, 没有不影响)。
     * 收进卡的: 引用 / 回执 / 回合卡来源指向卡里任一条的; 插进卡里回合卡的补充; 锚的作者 5 分钟内紧跟着、不 @ 别人的补充;
     * 这一回合里 Agent @ 别的 Agent 派活 (#2340 二版): 派活的或被派的已在某张卡上, 离那张卡最后一条不超过 ROUND_MS, 并进那张卡 (被派的回它时经引用跟进来)。
     * names: Agent id -> 名字 (在读名单); working: 此刻有 Agent 在干的议题 (presence 的 topic)。
     */
    fun rows(rows: List<OneMsg>, all: List<OneMsg> = rows, names: (String) -> String? = { null }, working: Set<Long> = emptySet()): List<OneRow> {
        val shown = rows.mapTo(HashSet()) { it.seq }
        // presence 的 "在干" 只给该议题在群流里最新的一张卡, 旧快照停在当时
        val newest = HashMap<Long, Long>()
        for (m in rows) m.topic?.let { newest[it.id] = m.seq }
        var at = 0L
        val state = { t: Topic -> topicState(t, if (newest[t.id] == at) working else emptySet()) }
        val pool = LinkedHashMap<Long, OneMsg>().apply { (all + rows).forEach { put(it.seq, it) } }.values.sortedBy { it.seq }
        val insBy = HashMap<Long, Long>()
        for (c in pool) for (s in c.cardIns) insBy[s] = c.seq
        val owner = HashMap<Long, Building>()
        val groups = ArrayList<Building>()
        var last: Pair<Building, Long>? = null
        for (m in pool) {
            if (m.deleted || isTopicMsg(m)) {
                if (m.seq in shown) last = null
                continue
            }
            val via = (linksOf(m) + (insBy[m.seq] ?: -1L)).firstNotNullOfOrNull { owner[it] }
            val near = last?.takeIf { (g, t) -> m.seq in shown && m.srcId == g.anchor.srcId && agentMentionsOf(m).isEmpty() && m.replySeq == null && m.ts - t <= ADD_MS }?.first
            val asked = agentMentionsOf(m)
            // Agent 派 Agent: 没有引用 / 来源指着卡里, 但派活的 (或被派的) 正在某张卡的这一回合里
            val chain = if (via == null && near == null && m.seq in shown && isAgent(m) && asked.isNotEmpty() && m.replySeq == null) {
                groups.lastOrNull { b -> m.ts >= b.anchor.ts && m.ts - b.lastTs <= ROUND_MS && (b.agents.any { it.id == m.srcId } || (b.anchor.srcId == m.srcId && isAgent(b.anchor)) || asked.any { id -> b.agents.any { it.id == id } }) }
            } else null
            val g = via ?: near ?: chain
            if (g != null) {
                g.folded += m
                g.lastTs = maxOf(g.lastTs, m.ts)
                owner[m.seq] = g
                if (chain != null) for (id in asked) if (g.agents.none { it.id == id } && id != g.anchor.srcId) g.agents += CardAgent(id, names(id) ?: id, true, m.srcName)
                if (m.seq in shown) last = g to m.ts
                continue
            }
            if (m.seq !in shown) continue
            if (asked.isEmpty()) {
                last = null
                continue
            }
            val ng = Building(m, asked.mapTo(ArrayList()) { CardAgent(it, names(it) ?: it, true) })
            groups += ng
            owner[m.seq] = ng
            last = ng to m.ts
        }
        // 卡上的 Agent: 被 @ 的名字从它的回复补全, 没被 @ 但回了锚的也算一行 (同一件事有人跟进)
        for (g in groups) for (f in g.folded) {
            if (!isAgent(f) || f.srcId == g.anchor.srcId) continue
            val i = g.agents.indexOfFirst { it.id == f.srcId }
            if (i >= 0) g.agents[i] = g.agents[i].copy(name = f.srcName) else g.agents += CardAgent(f.srcId, f.srcName, false)
        }
        val byAnchor = groups.associate { it.anchor.seq to OneCardGroup(it.anchor, it.agents.toList(), it.folded.toList()) }
        val out = ArrayList<OneRow>()
        val seen = HashMap<Long, Topic>()
        for (m in pool) {
            val t = m.topic
            if (t != null && m.seq !in shown) seen[t.id] = t
            if (m.seq !in shown) continue
            at = m.seq
            if (t != null) {
                val prev = out.lastOrNull() as? OneRow.TopicLine
                // 同一议题连着的几条 (结单的 "议题已结" 与改卡) 并成一行
                if (prev != null && prev.d.topic.id == t.id) {
                    out[out.size - 1] = OneRow.TopicLine(prev.d.copy(topic = t, m = m, to = state(t), seqs = prev.d.seqs + m.seq))
                } else {
                    // 上一次的样子: 本地读到的更早一张卡 (结单那条与改卡同状态, 不算); 没有时结了的写 进行中 -> 已结
                    val before = seen[t.id]
                    val was = before?.takeIf { it.open }?.let { topicState(it) }
                    val to = state(t)
                    val from = if (was != null && was != to) was else if (!t.open) TOPIC_OPEN_WORD else null
                    out += OneRow.TopicLine(TopicDelta(m, t, from, to, listOf(m.seq)))
                }
                seen[t.id] = t
                continue
            }
            if (owner.containsKey(m.seq) && !byAnchor.containsKey(m.seq)) continue
            out += byAnchor[m.seq]?.let { OneRow.Card(it) } ?: OneRow.Plain(m)
        }
        return out
    }

    // ---- 议题的一个词 (同 Web topicState; 进行中的按全局进展的分道, #2423 起只读 state, 不解析 "现在") ----

    // 协议 PROGRESS_LANE_LABEL.idle 的 " · " 前半
    private const val IDLE_WORD = "空闲"

    /** 已结 / 已放弃; 进行中: working 里的写 在干, 等主人写 等你确认, 等外部照 state 字, 待验收与已结写 待实测, 其余 空闲 (没有看板, 不算真在干)。 */
    fun topicState(t: Topic, working: Set<Long> = emptySet()): String {
        if (t.status == TopicStatus.Done) return "已结"
        if (t.status == TopicStatus.Dropped) return "已放弃"
        if (t.id in working) return "在干"
        return when (t.track.state) {
            TopicStage.WaitOwner -> "等你确认"
            TopicStage.WaitExternal -> TopicStage.WaitExternal.text
            TopicStage.Verify, TopicStage.Closed -> "待实测"
            else -> IDLE_WORD
        }
    }

    // ---- 卡上的状态 (单一来源) ----

    private val ERR_RCPT = Regex("""出错\s*·\s*用时""")
    // 要人出手的一句: 等你..., 请你 / 麻烦你..., 你来定 / 确认 / 点头, 或对人发问 (句末问号, 句里有 你 / 主人)
    private val WAIT_ME = Regex("""等\s*(你|主人|Heng_?Xin)|请你|麻烦你|你(来)?(定|确认|拍板|点头)|[？?]$""", RegexOption.IGNORE_CASE)
    private val TO_ME = Regex("你|Heng_?Xin|主人")
    private val OWNER = Regex("Heng_?Xin|主人")
    private val ASK_HEAD = Regex("^(另)?确认一句[:：]\\s*")
    private val REASON = Regex("原因[:：]\\s*(.+)")
    private fun firstLine(s: String): String = s.replace(Regex("^@\\S+\\s*"), "").split("\n")[0].trim()
    private fun sentences(s: String): List<String> = s.split(Regex("(?<=[。！？?!\\n])")).map { it.trim() }.filter { it.isNotEmpty() }
    private fun reasonOf(m: OneMsg): String? = REASON.find(m.text)?.groupValues?.get(1)

    // #2415: 接入失效且自动重接没成 (协议 relinkFailText), 写清是重接没成, 后面跟原因的人话
    private val RELINK_FAIL = Regex("自动重接没成[:：]\\s*(.*)$")
    private val MID_REPLY = Regex("mid-reply|did not recover|stream (closed|ended)", RegexOption.IGNORE_CASE)
    private val NO_GATEWAY = Regex("502|bad gateway|网关没送到|ECONN|fetch failed", RegexOption.IGNORE_CASE)
    private val TIMEOUT = Regex("timeout|timed out|超时|没开工", RegexOption.IGNORE_CASE)
    private val PATH_PAREN = Regex("[（(][^）)]*[/_][^）)]*[）)]")
    private val HAN = Regex("[\\u4e00-\\u9fff]")

    /** 上游原样英文 / 带路径的报错写成人话 (#2340): mid-reply 断开 -> "回到一半断了"; 括号里的接口路径与账号去掉。 */
    fun plainError(reason: String?): String {
        val r = (reason ?: "").trim()
        RELINK_FAIL.find(r)?.let { m -> val why = m.groupValues[1]; return "接入失效, 自动重接没成" + if (why.isNotEmpty()) ": ${plainError(why)}" else "" }
        if (MID_REPLY.containsMatchIn(r)) return "回到一半断了"
        if (NO_GATEWAY.containsMatchIn(r)) return "网关没送到"
        if (TIMEOUT.containsMatchIn(r)) return "一直没开工, 超时了"
        val head = r.replace(PATH_PAREN, "").replace(Regex("\\s+"), " ").trim()
        return if (HAN.containsMatchIn(head)) head.replace(Regex("[,，]\\s*$"), "") else "上游出错"
    }

    // 纯回执 (首行 "@谁 它 已完成 · 用时", 后面没有正文): 系统
    private val RCPT_HEAD = Regex("""^@\S+\s+\S+\s+(已完成|已停下|完成|超时)(\s*\([^)]*\))?\s*·\s*用时""")

    /**
     * 一张卡的显示模型 (#2340 二版): 卡头每个 Agent 一个名字 + 状态胶囊 (等你确认 / 出错 只在这里), 出错时卡头下一行人话;
     * 对话 (Agent 的回复, Agent 派 Agent, 人的补充, 按时间穿插, 正文整段); 系统 (投递 / 重试, 回执, 出错回执, 转发回显, 默认收起)。
     * deliveries: 锚的投递状态 (服务端 mention 状态); typing: 本群 presence; latest: 这张卡是不是该 Agent 在群流里最新的一张 (只有它跟 presence 走)。
     */
    fun view(g: OneCardGroup, deliveries: List<MentionDelivery>?, typing: List<OnePresence>, latest: (String) -> Boolean, now: Long): CardView {
        val human = g.anchor.srcId.takeIf { isHuman(g.anchor) }
        val system = ArrayList<ProcEntry>()
        val conv = ArrayList<ConvEntry>()
        for (d in deliveries.orEmpty()) {
            val back = g.folded.any { it.srcId == d.id && !ERR_RCPT.containsMatchIn(it.text) }
            system += if (d.state == MentionState.PAUSED) {
                ProcEntry("d:${d.id}", g.anchor.ts, d.name, ProcKind.Delivery, d.state.label, tone = ProcTone.Danger) // 急停拦下 (#2577), 同 Web onecard
            } else if (d.state == MentionState.FAILED) {
                ProcEntry("d:${d.id}", g.anchor.ts, d.name, ProcKind.Delivery, plainError(d.reason) + if (back) ", 已自动重试, 后来回复了" else if (d.relinkable) ", 可点重接" else ", 可再 @ 一次", tone = if (back) ProcTone.Muted else ProcTone.Danger)
            } else {
                val text = when (d.state) {
                    MentionState.FORWARDED -> "已转发给它"
                    MentionState.REPLIED -> "已回复"
                    MentionState.WAITING -> "等它来取"
                    else -> "已送达"
                }
                ProcEntry("d:${d.id}", g.anchor.ts, d.name, if (d.state == MentionState.FORWARDED) ProcKind.Echo else ProcKind.Delivery, text, tone = if (d.state == MentionState.REPLIED) ProcTone.Success else ProcTone.Muted)
            }
        }
        var wait: Pair<OneMsg, String>? = null
        var lastHuman = if (human != null) g.anchor.seq else 0L
        for (f in g.folded) {
            val t = f.text
            val (to, body) = mentionHead(f.body)
            when {
                ERR_RCPT.containsMatchIn(t) -> system += ProcEntry("m${f.seq}", f.ts, f.srcName, ProcKind.Error, plainError(reasonOf(f) ?: t), f.seq, ProcTone.Danger)
                body.isEmpty() || RCPT_HEAD.containsMatchIn(t) && bodyOf(t).isEmpty() -> system += ProcEntry("m${f.seq}", f.ts, f.srcName, ProcKind.Receipt, firstLine(t), f.seq, ProcTone.Muted)
                isHuman(f) -> {
                    conv += ConvEntry("m${f.seq}", f.seq, f.ts, f.srcId, f.srcName, true, ConvKind.Add, to, body)
                    if (f.srcId == human) lastHuman = f.seq
                }
                else -> {
                    conv += ConvEntry("m${f.seq}", f.seq, f.ts, f.srcId, f.srcName, false, if (agentMentionsOf(f).isNotEmpty() && f.replySeq == null) ConvKind.Dispatch else ConvKind.Reply, to, body)
                    val ask = if (human != null || OWNER.containsMatchIn(t)) sentences(f.title ?: t).firstOrNull { WAIT_ME.containsMatchIn(it) && TO_ME.containsMatchIn(it) } else null
                    if (ask != null) wait = f to ask.replace(ASK_HEAD, "")
                }
            }
        }
        if (wait != null && lastHuman > wait!!.first.seq) wait = null
        val waitNow = wait
        // 派活的 Agent (锚的作者) 本身问了人: 卡头也给它一个胶囊
        val heads = if (waitNow != null && g.agents.none { it.id == waitNow.first.srcId }) g.agents + CardAgent(waitNow.first.srcId, waitNow.first.srcName, false) else g.agents
        val lines = heads.map { a ->
            val mine = g.folded.filter { it.srcId == a.id }
            val replies = mine.filter { !ERR_RCPT.containsMatchIn(it.text) }
            val errs = mine.filter { ERR_RCPT.containsMatchIn(it.text) }
            val reply = replies.lastOrNull()
            val d = deliveries?.firstOrNull { it.id == a.id }
            val p = if (latest(a.id)) typing.firstOrNull { it.id == a.id } else null
            val w = p?.let { CtxWork.of(it.work, now) }
            val at = maxOf(g.anchor.ts, mine.maxOfOrNull { it.ts } ?: 0L, if (w != null) p?.at ?: 0L else 0L)
            val base = CardLine(a.id, reply?.srcName ?: a.name, a.asked, CardState.Run, at, "", SummaryKind.None, reply)
            when {
                // 在线状态 (服务端推的帧) 说在跑就是在跑 (#2403, 同 Web): Agent 明确声明等人 (turn blocked) 写 等你确认, 问不清忙闲写 确认中, 其余 进行中
                w?.state == CtxWork.WORKING && w.turn == TurnState.BLOCKED -> base.copy(state = CardState.Wait, summary = w.live.orEmpty(), summaryKind = if (w.live != null) SummaryKind.Doing else SummaryKind.None)
                w?.state == CtxWork.WORKING && w.unsure -> base.copy(state = CardState.Check, summary = w.live?.let { "$it · $CARD_CHECK_HINT" } ?: CARD_CHECK_HINT, summaryKind = SummaryKind.Doing)
                w?.state == CtxWork.WORKING -> base.copy(state = CardState.Run, summary = w.live ?: "已接手", summaryKind = SummaryKind.Doing)
                w != null -> base.copy(state = CardState.Error, summary = plainError(w.reason))
                waitNow?.first?.srcId == a.id -> base.copy(state = CardState.Wait)
                reply != null && (errs.isEmpty() || reply.seq > errs.last().seq) -> base.copy(state = if (reply.cardState == "going") CardState.Run else CardState.Done)
                errs.isNotEmpty() || d?.state == MentionState.FAILED -> base.copy(state = CardState.Error, summary = plainError(if (errs.isNotEmpty()) reasonOf(errs.last()) else d?.reason))
                d?.state == MentionState.PAUSED -> base.copy(state = CardState.Error, summary = d.state.label) // 急停拦下 (#2577), 同 Web: 不当进行中
                d?.state == MentionState.REPLIED -> base.copy(state = CardState.Done, summary = "回复落在议题或对话里, 群流没有这条")
                else -> base.copy(state = CardState.Run, summary = when { d?.state == MentionState.WAITING -> "等它来取"; d != null -> "已送达, 还没回"; else -> "已发出" })
            }
        }
        val err = lines.firstOrNull { it.state == CardState.Error }
        val relink = err?.let { e -> deliveries?.firstOrNull { it.id == e.id && it.relinkable } }
        val error = err?.let { CardErr(it.id, it.name, "${it.summary}${if (relink == null && "网关" in it.summary) ", 请接入它的人看下网关" else ""}", CardRetry(it.id, it.name), relink) }
        // 产出只看 Agent 回过来的 (锚里提到的号是人在问, 不算产出)
        val refs = g.folded.filter { !isHuman(it) }.joinToString("\n") { it.text }
        return CardView(lines, conv.sortedWith(compareBy({ it.at }, { it.seq })), system.sortedBy { it.at ?: 0L }, waitNow?.let { CardWait(it.first.srcId, it.first.srcName, it.second) }, error, refs)
    }

    /** 每个 Agent 在群流里最新的一张卡 (只有它跟 presence 的此刻状态走, 旧卡停在当时的结果)。 */
    fun latestCards(rows: List<OneRow>): Map<String, Long> {
        val out = HashMap<String, Long>()
        for (r in rows) if (r is OneRow.Card) for (a in r.g.agents) out[a.id] = r.g.anchor.seq
        return out
    }

    // ---- 产出胶囊 (同 Web OneCard.tsx Chips: PR / issue 与 议题#号, 去重, 至多 6 个) ----

    const val CHIPS_MAX = 6
    private val PR = Regex("""(?:PR\s*#?|/pull/)(\d+)""", RegexOption.IGNORE_CASE)
    private val ISSUE = Regex("""(?:issue\s*#?|/issues/)(\d+)""", RegexOption.IGNORE_CASE)
    private val TOPIC_NO = Regex("""议题\s*#\s*(\d{4,})""")

    /** 文字里的产出: "PR #2318" / "issue #2340" / "议题#34257"; skip 是这张议题卡自己的号。 */
    fun chips(text: String, skip: Long? = null): List<String> {
        val prs = PR.findAll(text).map { "PR #${it.groupValues[1]}" }
        val issues = ISSUE.findAll(text).map { "issue #${it.groupValues[1]}" }
        val topics = TOPIC_NO.findAll(text).map { it.groupValues[1].toLong() }.filter { it != skip }.map { "议题#$it" }
        return (prs + issues + topics).distinct().take(CHIPS_MAX).toList()
    }

    /** 产出胶囊 (#2340 二版画成 kit 链接胶囊): 种类, 号, 文字里同号的 GitHub 链接 (没有给 null, 只画不跳)。 */
    enum class RefKind { Pr, Issue, Topic }
    data class RefChip(val kind: RefKind, val num: Long, val url: String?)
    private val GH_URL = Regex("""https://github\.com/[^\s)\]]+/(pull|issues)/(\d+)""")

    fun refChips(text: String, skip: Long? = null): List<RefChip> {
        val urls = GH_URL.findAll(text).associate { (if (it.groupValues[1] == "pull") "PR" else "issue") + "#" + it.groupValues[2] to it.value }
        return chips(text, skip).map { l ->
            val n = Regex("\\d+").findAll(l).last().value.toLong()
            when {
                l.startsWith("PR") -> RefChip(RefKind.Pr, n, urls["PR#$n"])
                l.startsWith("issue") -> RefChip(RefKind.Issue, n, urls["issue#$n"])
                else -> RefChip(RefKind.Topic, n, null)
            }
        }
    }

    /** 议题变化一行的产出: 关联链接 (PR / issue) 加结论与现在里提到的号。 */
    fun topicChips(t: Topic): List<String> = chips((t.links.map { it.label } + listOf(t.card.conclusion ?: "", t.card.now ?: "")).joinToString("\n"), t.id)
}
