package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.StillChat
import com.hengxin.hxui.HxBrief
import com.hengxin.hxui.HxDialogue
import com.hengxin.hxui.HxEntry
import com.hengxin.hxui.HxResult
import com.hengxin.hxui.HxResultList
import com.hengxin.hxui.HxRiseSheet
import com.hengxin.hxui.HxSection
import com.hengxin.hxui.HxSheetHeader
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// 切点 ui.topic.threads (#2425, 登记 #2507, 同 Web TopicThreads.tsx): 议题页的 "协作" 分段, 每条协作线程一行, 点一行升起弹层看类型化时间线 (#2534)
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
    const val ESC = "升级"
    const val FAILED = "线程没取到"
    fun summary(l: TopicThreadList): String = "${l.threads.size} 条线程${if (l.escalations.isNotEmpty()) " · ${l.escalations.size} 次升级" else ""}"
}

/**
 * 议题页的协作分段 (新稿 v5): 每条线程一行 (模式小标, 对方, 目标, 状态), 升级也各一行;
 * 点一行从下升起弹层: 标题 "甲 → 乙", 副行 模式 · #议题 · 第 n 轮, 要做包裹块, 类型化对话; load 点开时才取时间线。
 */
@Composable
fun TopicThreadsView(list: TopicThreadList, topic: Long, now: Long, load: suspend (String) -> List<ThreadEntryRow>) = Point(TopicThreads.POINT) {
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var pick by remember { mutableStateOf<ThreadRow?>(null) }
    var entries by remember { mutableStateOf<List<ThreadEntryRow>?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    fun fetch(t: ThreadRow) = scope.launch {
        failed = null
        runCatching { load(t.id) }.onSuccess { entries = it }.onFailure { failed = it.message ?: TopicThreads.FAILED }
    }
    val rows = list.threads.map { t ->
        HxResult(TopicThreads.MODE[t.mode] ?: t.mode, t.toName, TopicThreads.STATE[t.state] ?: t.state, detail = t.goal.ifEmpty { null }, onClick = {
            pick = t; entries = null; open = true; fetch(t)
        })
    } + list.escalations.map { e -> HxResult(TopicThreads.ESC, TopicThreads.WHY[e.why] ?: e.why, Topics.ago(e.at, now), detail = TopicThreads.escSub(e)) }
    HxSection("协作", meta = TopicThreads.summary(list), last = true) { HxResultList(rows, framed = false) }
    val inset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    pick?.let { t ->
        RiseLayer(open, { open = false }) {
            StillChat {
                HxRiseSheet(open, { open = false }, top = inset + SHEET_TOP) { TopicThreadSheet(t, topic, entries, failed) { fetch(t) } }
            }
        }
    }
}

// 新稿的线程弹层顶边在状态栏之下 68
private val SHEET_TOP = 68.dp

@Composable
fun ColumnScope.TopicThreadSheet(t: ThreadRow, topic: Long, entries: List<ThreadEntryRow>?, failed: String?, onRetry: () -> Unit) {
    HxSheetHeader("${t.fromName} → ${t.toName}", sub = "${TopicThreads.MODE[t.mode] ?: t.mode} · #$topic · 第 ${t.round} 轮")
    if (t.goal.isNotEmpty()) HxBrief(t.goal)
    when {
        failed != null -> KitError(failed, title = TopicThreads.FAILED, onRetry = onRetry)
        entries == null -> KitLoading(rows = 3)
        else -> HxDialogue(entries.map { HxEntry(TopicThreads.KIND[it.kind] ?: it.kind, it.from, it.text) })
    }
}
