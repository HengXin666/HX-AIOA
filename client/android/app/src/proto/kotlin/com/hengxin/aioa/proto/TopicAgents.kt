package com.hengxin.aioa.proto

import org.json.JSONObject

// 切点 ui.chat.topic.agents (#861): 群行下的议题树, 照协议 topic-agents.ts 的 topicAgents / topicWorkersOf 移植,
// 与 Web topic-agents.check.ts 读同一份样例 protocol/fixtures/topic-agents/cases.json (TopicAgentsTest)
data class TopicCardMsg(val id: String, val seq: Long, val source: String, val card: ProgressCard)
data class TopicWorker(val id: String, val name: String)
// seq: 进度卡那条消息 (议题取最新一张, Agent 取它这张), 同协议; 回复群里的 @ 那组没有
data class TopicAgent(val id: String, val name: String, val line: String, val tone: String, val seq: Long? = null)
data class TopicNode(val key: String, val title: String, val agents: List<TopicAgent>, val issue: Int? = null, val url: String? = null, val seq: Long? = null)

object TopicAgents {
    const val CHAT_KEY = "chat"
    const val CHAT_TITLE = "回复群里的 @"
    const val WORKING_LINE = "正在回复"
    const val STALE_MS = 2 * 60 * 60_000L
    private const val CTX_PREFIX = "ctx:"
    private val RUNNING = setOf("working", "blocked")
    private const val BLOCKED = "blocked"
    private const val BLOCKED_LABEL = "需要你看"
    private val STATE_LABEL = mapOf("queued" to "待开工", "working" to "在做", BLOCKED to BLOCKED_LABEL, "done" to "已完成")

    /** 同协议 progressStepText: "第 n/m 步 · 标题"。 */
    private fun stepText(s: ProgressStep?): String {
        if (s == null || s.total <= 0) return ""
        return "第 ${minOf(s.done + 1, s.total)}/${s.total} 步" + (s.title?.let { " · $it" } ?: "")
    }

    private fun lineOf(c: ProgressCard): String =
        if (c.state == BLOCKED) listOfNotNull(BLOCKED_LABEL, c.blocker).joinToString(" · ")
        else stepText(c.step).ifEmpty { c.act?.text ?: STATE_LABEL[c.state] ?: c.state }

    /** 同协议 topicWorkersOf: typing 里工作中的外接 Agent; 真人, 过期, 出错与超时的不算。 */
    fun workersOf(typing: List<PresenceEntry>, now: Long): List<TopicWorker> =
        typing.filter { it.id.startsWith(CTX_PREFIX) && (it.until == 0L || it.until > now) && CtxWork.of(it.work, now).state == CtxWork.WORKING }.map { TopicWorker(it.id, it.name) }

    /** 同协议 topicAgents: 每张卡取最新一版, 留在跑且不太旧的按议题分组, 新动静在前; 不在议题里的工作中桥接 Agent 单列一组放最后。 */
    fun of(msgs: List<TopicCardMsg>, working: List<TopicWorker>, now: Long): List<TopicNode> {
        val latest = LinkedHashMap<String, TopicCardMsg>()
        for (m in msgs) if ((latest[m.id]?.seq ?: -1L) < m.seq) latest[m.id] = m
        val topics = LinkedHashMap<Int, Pair<TopicNode, Long>>()
        val seen = HashSet<String>()
        for (m in latest.values.sortedByDescending { it.seq }) {
            val c = m.card
            val key = "${c.issue}|${m.source}"
            if (c.state !in RUNNING || (c.at > 0 && now - c.at > STALE_MS) || key in seen) continue
            seen += key
            val (t, at) = topics[c.issue] ?: (TopicNode("#${c.issue}", c.title?.let { "#${c.issue} $it" } ?: "#${c.issue}", emptyList(), c.issue, c.url, m.seq) to 0L)
            val a = TopicAgent(m.source, c.agent, lineOf(c), if (c.state == BLOCKED) "warning" else "primary", m.seq)
            topics[c.issue] = t.copy(agents = t.agents + a) to maxOf(at, c.at)
        }
        val out = topics.values.sortedByDescending { it.second }.map { it.first }.toMutableList()
        val inTopic = out.flatMap { t -> t.agents.map { it.id } }.toSet()
        val chat = working.filter { it.id !in inTopic }.map { TopicAgent(it.id, it.name, WORKING_LINE, "primary") }
        if (chat.isNotEmpty()) out += TopicNode(CHAT_KEY, CHAT_TITLE, chat)
        return out
    }

    /** 群行收起时标的数: 树里有几个不同的 Agent 在跑。 */
    fun count(nodes: List<TopicNode>): Int = nodes.flatMap { t -> t.agents.map { it.id } }.toSet().size

    /** 一条消息若是进度卡, 读成树的输入。 */
    fun cardOf(id: String, seq: Long, source: String, progress: String?): TopicCardMsg? =
        progress?.let { runCatching { ProgressCards.parse(JSONObject(it)) }.getOrNull() }?.let { TopicCardMsg(id, seq, source, it) }
}
