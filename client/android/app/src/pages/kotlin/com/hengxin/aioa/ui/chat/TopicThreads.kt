package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// 切点 ui.topic.threads (#2425, 登记 #2507, 同 Web TopicThreads.tsx): 议题卡里的 "协作" 分段, 每条协作线程一行, 点一行就地展开类型化时间线
// core 是协议 thread-view.ts topicThreadsView; 这里 title / escTitle / escSub / escRcpts / escClaim / summary 逐字移植它的 threadTitle / threadEscTitle / threadEscSub / threadEscRcpts / threadEscClaim / summary

data class ThreadRow(val id: String, val fromName: String, val toName: String, val mode: String, val state: String, val round: Int, val goal: String, val seq: Long)
// reads: 各收件人 (名字, 已读), claim: 接手人名字 (#2545); 旧的单收件人记录两者都空
data class ThreadEscRead(val name: String, val read: Boolean)
data class ThreadEsc(val id: Long, val why: String, val seq: Long, val hop: Int, val thread: String?, val shadow: Boolean, val at: Long, val reads: List<ThreadEscRead> = emptyList(), val claim: String? = null)
data class ThreadEntryRow(val seq: Long, val kind: String, val from: String, val text: String, val at: Long)
data class TopicThreadList(val threads: List<ThreadRow>, val escalations: List<ThreadEsc>) {
    val empty: Boolean get() = threads.isEmpty() && escalations.isEmpty()
}

object TopicThreads {
    const val POINT = "ui.topic.threads"
    // 同协议 thread.ts THREAD_MODE_LABEL / THREAD_STATE_LABEL / THREAD_KIND_LABEL / THREAD_ESCALATE_LABEL
    val MODE = mapOf("delegate" to "委派", "transfer" to "移交", "consult" to "会诊", "review" to "评审")
    val STATE = mapOf("requested" to "已请求", "acked" to "已复述", "working" to "进行中", "answered" to "已答", "resulted" to "交了结果", "accepted" to "已接受", "rejected" to "已驳回", "escalated" to "已升级", "closed" to "已关")
    val KIND = mapOf("request" to "请求", "ack" to "复述", "question" to "追问", "answer" to "回答", "progress" to "进展", "result" to "结果", "accept" to "接受", "reject" to "驳回", "escalate" to "升级")
    val WHY = mapOf("hop" to "接力超深", "rounds" to "超轮", "pingpong" to "乒乓", "wait_cycle" to "等待环", "timeout" to "超时", "lease" to "租约过期", "manual" to "手动")
    private val TONE = mapOf("accepted" to KitTone.Success, "rejected" to KitTone.Danger, "escalated" to KitTone.Warning, "resulted" to KitTone.Primary)

    private fun objs(a: JSONArray?): List<JSONObject> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

    fun list(o: JSONObject): TopicThreadList = TopicThreadList(
        objs(o.optJSONArray("threads")).map {
            ThreadRow(it.optString("id"), it.optString("fromName"), it.optString("toName"), it.optString("mode"), it.optString("state"), it.optInt("round", 1), it.optJSONObject("packet")?.optString("goal").orEmpty(), it.optLong("seq"))
        },
        objs(o.optJSONArray("escalations")).map {
            ThreadEsc(
                it.optLong("id"), it.optString("why"), it.optLong("seq"), it.optInt("hop"), it.optString("thread").ifBlank { null }, it.optBoolean("shadow"), it.optLong("at"),
                objs(it.optJSONArray("reads")).map { r -> ThreadEscRead(r.optString("name"), r.optBoolean("read")) }, it.optJSONObject("claim")?.optString("name")?.ifBlank { null },
            )
        },
    )

    /** 时间线一条的正文: 只陈述内容 (同 Web entryText)。 */
    fun entryText(e: JSONObject): String = when (e.optString("kind")) {
        "request" -> "目标: ${e.optJSONObject("packet")?.optString("goal").orEmpty()}"
        "ack" -> e.optString("restate")
        "answer" -> "回 #${e.optLong("re")}: ${e.optString("text")}"
        "result" -> "${e.optString("text")} · 证据: ${objs(e.optJSONArray("evidence")).joinToString(", ") { "${it.optString("kind")} ${it.optString("ref")}" }}"
        "accept" -> "接受 #${e.optLong("re")}"
        "reject" -> "驳回 #${e.optLong("re")}: ${e.optString("why")}"
        "escalate" -> "${WHY[e.optString("why")] ?: e.optString("why")} ${e.optString("text")}".trim()
        else -> e.optString("text")
    }

    /** 时间线, 发送方换成名字 (线程的两方取 fromName / toName)。 */
    fun entries(o: JSONObject): List<ThreadEntryRow> {
        val t = o.optJSONObject("thread")
        val names = mapOf(t?.optString("from").orEmpty() to t?.optString("fromName").orEmpty(), t?.optString("to").orEmpty() to t?.optString("toName").orEmpty())
        return objs(o.optJSONArray("entries")).map { val from = it.optString("from"); ThreadEntryRow(it.optLong("seq"), it.optString("kind"), names[from]?.ifBlank { null } ?: from, entryText(it), it.optLong("at")) }
    }

    fun title(t: ThreadRow): String = "${t.fromName} → ${t.toName} · ${MODE[t.mode] ?: t.mode} · ${STATE[t.state] ?: t.state} · 第 ${t.round} 轮"
    fun tags(t: ThreadRow): List<KitTag> = TONE[t.state]?.let { listOf(KitTag(STATE[t.state] ?: t.state, it)) } ?: emptyList()
    fun escTitle(e: ThreadEsc): String = "升级 · ${WHY[e.why] ?: e.why}${if (e.shadow) " (影子期, 只记不拦)" else ""}"
    fun escSub(e: ThreadEsc): String = "#${e.seq} 接力第 ${e.hop} 层${e.thread?.let { " · 线程 $it" }.orEmpty()}"
    fun escRcpts(e: ThreadEsc): String = if (e.reads.isEmpty()) "" else "收件人: " + e.reads.joinToString(" · ") { "${it.name} ${if (it.read) "已读" else "未读"}" }
    fun escClaim(e: ThreadEsc): String = e.claim?.let { "$it 接手" } ?: if (e.reads.isNotEmpty() && !e.shadow) "待接手" else ""
    fun escTags(e: ThreadEsc): List<KitTag> = escClaim(e).ifBlank { null }?.let { listOf(KitTag(it, if (e.claim != null) KitTone.Success else KitTone.Warning)) } ?: emptyList()
    fun escSubFull(e: ThreadEsc): String = listOf(escSub(e), escRcpts(e)).filter { it.isNotBlank() }.joinToString(" · ")
    fun summary(l: TopicThreadList): String = "${l.threads.size} 条线程${if (l.escalations.isNotEmpty()) " · ${l.escalations.size} 次升级" else ""}"
}

/** 议题卡里的协作分段; load 取一条线程的时间线, 点开时才取。 */
@Composable
fun TopicThreadsView(list: TopicThreadList, now: Long, load: suspend (String) -> List<ThreadEntryRow>) = Point(TopicThreads.POINT) {
    val scope = rememberCoroutineScope()
    val opened = remember { mutableStateMapOf<String, List<ThreadEntryRow>>() }
    var failed by remember { mutableStateOf<String?>(null) }
    KitFold("协作", TopicThreads.summary(list)) {
        list.threads.forEach { t ->
            val entries = opened[t.id]
            KitRow(TopicThreads.title(t), t.goal, subLines = 2, tags = TopicThreads.tags(t), open = entries != null, onClick = {
                if (opened.remove(t.id) == null) scope.launch { runCatching { load(t.id) }.onSuccess { opened[t.id] = it; failed = null }.onFailure { failed = it.message } }
            }, detail = if (entries == null) null else ({
                entries.forEach { e -> KitRow("#${e.seq} ${TopicThreads.KIND[e.kind] ?: e.kind} · ${e.from}", e.text, status = Topics.ago(e.at, now), subLines = 3) }
            }))
        }
        list.escalations.forEach { e -> KitRow(TopicThreads.escTitle(e), TopicThreads.escSubFull(e), status = Topics.ago(e.at, now), subLines = 3, tags = TopicThreads.escTags(e)) }
        failed?.let { KitRow("线程没取到", it, subLines = 2) }
    }
}
