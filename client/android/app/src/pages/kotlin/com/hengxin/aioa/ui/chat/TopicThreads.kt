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
// core 是协议 thread-view.ts topicThreadsView; 这里 title / escTitle / escSub / summary 逐字移植它的 threadTitle / threadEscTitle / threadEscSub / summary

data class ThreadRow(val id: String, val fromName: String, val toName: String, val mode: String, val state: String, val round: Int, val goal: String, val seq: Long)
data class ThreadEsc(val id: Long, val why: String, val seq: Long, val hop: Int, val thread: String?, val shadow: Boolean, val at: Long)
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
            ThreadEsc(it.optLong("id"), it.optString("why"), it.optLong("seq"), it.optInt("hop"), it.optString("thread").ifBlank { null }, it.optBoolean("shadow"), it.optLong("at"))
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
    /** 一条线程标过的验收 (同协议 threadAccepts, #2548): 议题卡验收里 via.thread 是这条线程的, 按卡上顺序。 */
    fun accepts(acceptance: List<TopicAccept>, thread: String): List<TopicAccept> = acceptance.filter { it.via?.thread == thread }
    fun passTone(passes: String): KitTone = when (passes) { TopicTrack.PASS_YES -> KitTone.Success; "no" -> KitTone.Danger; else -> KitTone.Muted }
    fun summary(l: TopicThreadList): String = "${l.threads.size} 条线程${if (l.escalations.isNotEmpty()) " · ${l.escalations.size} 次升级" else ""}"
}

/** 议题卡里的协作分段; load 取一条线程的时间线, 点开时才取; acceptance 是议题卡的验收, 展开时先列这条线程标过的那几条 (状态 + 来源 + 何时)。 */
@Composable
fun TopicThreadsView(list: TopicThreadList, now: Long, acceptance: List<TopicAccept> = emptyList(), load: suspend (String) -> List<ThreadEntryRow>) = Point(TopicThreads.POINT) {
    val scope = rememberCoroutineScope()
    val opened = remember { mutableStateMapOf<String, List<ThreadEntryRow>>() }
    var failed by remember { mutableStateOf<String?>(null) }
    KitFold("协作", TopicThreads.summary(list)) {
        list.threads.forEach { t ->
            val entries = opened[t.id]
            KitRow(TopicThreads.title(t), t.goal, subLines = 2, tags = TopicThreads.tags(t), open = entries != null, onClick = {
                if (opened.remove(t.id) == null) scope.launch { runCatching { load(t.id) }.onSuccess { opened[t.id] = it; failed = null }.onFailure { failed = it.message } }
            }, detail = if (entries == null) null else ({
                TopicThreads.accepts(acceptance, t.id).forEach { a ->
                    KitRow("验收 · ${a.text}", listOfNotNull(TopicTrack.acceptSource(a).ifEmpty { null }, a.at.takeIf { it > 0 }?.let { Topics.ago(it, now) }).joinToString(" · "), tags = listOf(KitTag(a.passText, TopicThreads.passTone(a.passes))), subLines = 2)
                }
                entries.forEach { e -> KitRow("#${e.seq} ${TopicThreads.KIND[e.kind] ?: e.kind} · ${e.from}", e.text, status = Topics.ago(e.at, now), subLines = 3) }
            }))
        }
        list.escalations.forEach { e -> KitRow(TopicThreads.escTitle(e), TopicThreads.escSub(e), status = Topics.ago(e.at, now), subLines = 2) }
        failed?.let { KitRow("线程没取到", it, subLines = 2) }
    }
}
