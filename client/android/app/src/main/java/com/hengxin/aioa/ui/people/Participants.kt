package com.hengxin.aioa.ui.people

import android.text.format.DateUtils
import com.hengxin.aioa.ui.SourceItem
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.ChatMeta

/** 参与者站的三段 (layouts-v2 S13): 人, Agent, 来源; 一个名录, 底部分段切换。 */
enum class Segment(val label: String) { PEOPLE("人"), AGENTS("Agent"), SOURCES("来源") }

/** 一个真人: 来自单聊会话 (#133), channel 是那条单聊, peer 是对方 uid。 */
data class PersonEntry(val channel: String, val name: String, val avatar: String?, val peer: String?, val updated: Long)

/** 一个云 Agent 与它所在的群; 同一把 key 只挂在一个群上。 */
data class AgentEntry(val agent: ChatAgent, val group: String, val groupTitle: String)

/** "活跃" 的窗口: 服务端最多每 10 分钟记一次 active, 留一点余量。 */
private const val ACTIVE_MS = 15 * 60_000L
const val UNKNOWN = "-"

fun peopleOf(metas: Map<String, ChatMeta>): List<PersonEntry> =
    metas.values.filter { it.isDm && it.deleted == 0L }
        .map { PersonEntry(it.channel, it.title ?: it.peer ?: it.channel, it.avatar, it.peer, it.updated) }
        .sortedByDescending { it.updated }

fun agentsOf(metas: Map<String, ChatMeta>): List<AgentEntry> =
    metas.values.filter { it.deleted == 0L }
        .flatMap { m -> m.agents.map { AgentEntry(it, m.channel, m.title ?: m.channel) } }
        .distinctBy { it.agent.keyId }
        .sortedByDescending { it.agent.active ?: it.agent.joined ?: it.agent.created }

fun groupTitle(metas: Map<String, ChatMeta>, channel: String): String = metas[channel]?.title ?: channel

/** 多久以前, 如 "2 分钟前"; 0 或空给 "-"。 */
fun ago(ts: Long?, now: Long = System.currentTimeMillis()): String =
    ts?.takeIf { it > 0 }?.let { DateUtils.getRelativeTimeSpanString(it, now, DateUtils.MINUTE_IN_MILLIS).toString() } ?: UNKNOWN

/** Agent 的状态字: 指令待更新 > 仅推送 > 活跃 > 空闲; tone 交给页面取色。 */
enum class AgentTone { OK, WARN, IDLE }

fun agentState(a: ChatAgent, now: Long = System.currentTimeMillis()): Pair<String, AgentTone> = when {
    a.pending -> "指令待更新" to AgentTone.WARN
    a.joined == null -> "未报到" to AgentTone.WARN
    a.active?.let { now - it < ACTIVE_MS } == true -> "活跃" to AgentTone.OK
    a.mode == MODE_PUSH -> "仅推送" to AgentTone.IDLE
    else -> "空闲" to AgentTone.IDLE
}

/** Agent 行的第二行: 读几个群 · 指令版本 · 最近活跃。 */
fun agentMeta(a: ChatAgent): String = listOfNotNull(
    "读 ${a.reads.size.coerceAtLeast(1)} 个群",
    a.setup?.let { "指令 v$it" },
    "最近活跃 ${ago(a.active ?: a.joined)}",
).joinToString(SEP)

/** 来源行的第二行: 写到哪 (subject) 与类型。 */
fun sourceMeta(s: SourceItem, typeName: String?): String =
    listOfNotNull(typeName ?: s.type, s.subject?.let { "主体 $it" }).joinToString(SEP)

fun <T> matches(q: String, item: T, text: (T) -> String): Boolean = q.isBlank() || text(item).contains(q.trim(), ignoreCase = true)

const val SEP = " · "
const val MODE_PUSH = "push"
