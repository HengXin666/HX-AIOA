package com.hengxin.aioa.proto

// 切点 ui.chat.topic.rail (#1282, 同 Web ui/chat/topic/RailWorkers.tsx 与 shell/agent-glance.ts): 议题列表里进行中议题下 "N 个在干活";
// 来源只用已有的实时上报 (在读名单的进度卡与 hxoa 心跳, presence 的工作中与此刻动态, 已加载消息里的进度卡), 不加请求

/** 在读名单里的一个 Agent, 只取这里要的几项 (App 由 CtxChatBot 转来): topic 是它的议题范围 (#844)。 */
data class RailBot(val id: String, val name: String, val topic: Long? = null, val card: ProgressCard? = null, val progress: AgentProgress? = null)

/** 展开后的一行 (同 Web AgentGlance): state 是状态词与语义色, line 是 "第 n/m 步 · 步骤名 · 此刻动态或最近检查点", work 给进度条; live 是状态词呼吸。 */
data class RailWorker(val id: String, val name: String, val state: FaceTag, val line: String, val work: AgentWork?, val live: Boolean)

object RailWorkers {
    const val POINT = "ui.chat.topic.rail"
    /** 默认收起, 只露 "N 个在干活" 一行 (同 Web, #30230); 展开了哪些议题按人按群记在本机。 */
    const val OPEN = false
    private const val WORKING = "working"
    private const val BLOCKED = "blocked"
    private const val DONE = "done"
    private const val SEP = " · "

    fun label(n: Int): String = "$n 个在干活"

    /**
     * 同 Web workersOf: 议题参与者与范围在这个议题的 Agent 里, presence 说在工作中的, 或 hxoa 心跳此刻有进度的;
     * 进度先取心跳, 再取它最新的进度卡; 名字先取在读名单, 再取 presence, 再取参与者。
     */
    fun of(topic: Long, people: List<Pair<String, String>>, bots: List<RailBot>, typing: List<PresenceEntry>, cards: List<Pair<String, ProgressCard>>, now: Long): List<RailWorker> {
        val busy = TopicAgents.workersOf(typing, now).associate { it.id to it.name }
        val ids = LinkedHashSet(people.map { it.first } + bots.filter { it.topic == topic }.map { it.id })
        return ids.mapNotNull { id ->
            val bot = bots.firstOrNull { it.id == id }
            val fresh = bot?.progress?.takeIf { it.state != DONE }
            if (id !in busy && fresh == null) return@mapNotNull null
            val live = typing.firstOrNull { it.id == id }?.work?.live
            val w = if (fresh != null) AgentWorks.of(id, null, fresh, emptyList(), live) else AgentWorks.of(id, bot?.card, bot?.progress, cards, live)
            val name = bot?.name ?: busy[id] ?: people.firstOrNull { it.first == id }?.second ?: id
            glance(id, name, w, live)
        }
    }

    /** 同 Web agentGlance: 有进度时 "第 n/m 步 · 步骤名 · 此刻动态或最近检查点", 卡住时写卡点; 没进度时是此刻动态, 状态写工作中。 */
    fun glance(id: String, name: String, w: AgentWork?, live: String?): RailWorker {
        val now = live?.trim()?.ifEmpty { null }
        if (w == null) return RailWorker(id, name, ProgressCards.tag(WORKING), now.orEmpty(), null, true)
        val detail = if (w.key == BLOCKED) w.note else now ?: w.note
        val line = listOfNotNull(w.step, detail).joinToString(SEP).ifEmpty { if (w.issue == null) w.title else "" }
        return RailWorker(id, name, w.state, line, w, w.key == WORKING)
    }
}
