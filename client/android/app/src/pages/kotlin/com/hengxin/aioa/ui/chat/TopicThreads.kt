package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.HxBrief
import com.hengxin.hxui.HxChecklist
import com.hengxin.hxui.HxDialogue
import com.hengxin.hxui.HxEntry
import com.hengxin.hxui.HxPill
import com.hengxin.hxui.HxResult
import com.hengxin.hxui.HxResultList
import com.hengxin.hxui.HxSection
import com.hengxin.hxui.HxSheetHeader
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.kitToast
import com.hengxin.hxui.messageInk
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale

// 切点 ui.topic.threads (#2425, 登记 #2507, 同 Web TopicThreads.tsx): 议题页的 "协作" 分段, 每条协作线程一行, 点一行升起弹层看类型化时间线 (#2534)
// core 是协议 thread-view.ts topicThreadsView; 这里 title / escTitle / escSub / escRcpts / escClaim / summary 逐字移植它的 threadTitle / threadEscTitle / threadEscSub / threadEscRcpts / threadEscClaim / summary

/** 线程一行; accept / constraints / turns / until 读自交接包 (acceptance 条数, 约束, budget.turns 轮数上限, budget.until 或 reply_by 截止), 没写的为空。 */
data class ThreadRow(
    val id: String, val fromName: String, val toName: String, val mode: String, val state: String, val round: Int, val goal: String, val seq: Long,
    val accept: Int = 0, val constraints: List<String> = emptyList(), val turns: Int? = null, val until: Long? = null,
)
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
    private fun strs(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optString(it)?.trim()?.ifEmpty { null } }

    fun list(o: JSONObject): TopicThreadList = TopicThreadList(
        objs(o.optJSONArray("threads")).map {
            val p = it.optJSONObject("packet")
            val budget = p?.optJSONObject("budget")
            ThreadRow(
                it.optString("id"), it.optString("fromName"), it.optString("toName"), it.optString("mode"), it.optString("state"), it.optInt("round", 1), p?.optString("goal").orEmpty(), it.optLong("seq"),
                accept = p?.optJSONArray("acceptance")?.length() ?: 0,
                constraints = strs(p?.optJSONArray("constraints")),
                turns = budget?.optInt("turns")?.takeIf { n -> n > 0 },
                until = budget?.optLong("until")?.takeIf { n -> n > 0 } ?: p?.optLong("reply_by")?.takeIf { n -> n > 0 },
            )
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
    /** 一条线程标过的验收 (同协议 threadAccepts, #2548): 议题卡验收里 via.thread 是这条线程的, 按卡上顺序。 */
    fun accepts(acceptance: List<TopicAccept>, thread: String): List<TopicAccept> = acceptance.filter { it.via?.thread == thread }
    fun escRcpts(e: ThreadEsc): String = if (e.reads.isEmpty()) "" else "收件人: " + e.reads.joinToString(" · ") { "${it.name} ${if (it.read) "已读" else "未读"}" }
    fun escClaim(e: ThreadEsc): String = e.claim?.let { "$it 接手" } ?: if (e.reads.isNotEmpty() && !e.shadow) "待接手" else ""
    /** 升级行第二行 (#2582): 收件人与已读, 再接手; 没有收件人 (影子期, 旧的单收件人记录) 为空, 不出第二行。 */
    fun escWho(e: ThreadEsc): String = listOf(escRcpts(e), escClaim(e)).filter { it.isNotBlank() }.joinToString(" · ")
    const val ESC = "升级"
    const val FAILED = "线程没取到"
    fun summary(l: TopicThreadList): String = "${l.threads.size} 条线程${if (l.escalations.isNotEmpty()) " · ${l.escalations.size} 次升级" else ""}"

    // 弹层 (新稿 v5 线程): 副行 "委派 · #2423 · 第 2 轮，上限 6 轮"; 要做下的约束标签最多这么多条约束, 每条这么多字
    private const val CHIP_RULES = 3
    private const val CHIP_CHARS = 18
    const val OPEN_TOPIC = "打开议题"
    const val ESCALATE_ME = "升级给我"
    const val ESCALATE_FAILED = "没升级成"
    // 已结束 (同协议 threadOpen) 或已升级的线程不再出 升级给我
    private val NO_ESCALATE = setOf("accepted", "closed", "escalated")

    /** 线程弹层出不出 "升级给我" (#2567): 还开着 (评审驳回算结束) 且还没升级。 */
    fun canEscalate(t: ThreadRow): Boolean = t.state !in NO_ESCALATE && !(t.mode == "review" && t.state == "rejected")

    fun sheetSub(t: ThreadRow, topic: Long): String = "${MODE[t.mode] ?: t.mode} · #$topic · 第 ${t.round} 轮${t.turns?.let { "，上限 $it 轮" }.orEmpty()}"

    /** 约束标签: 验收 n 条, 前几条约束 (太长截断), 截止 "今天 03:00 前" / "明天 …" / "1月3日 …"。 */
    fun chips(t: ThreadRow, now: Long, zone: ZoneId = ZoneId.systemDefault()): List<String> =
        listOfNotNull("验收 ${t.accept} 条".takeIf { t.accept > 0 }) +
            t.constraints.take(CHIP_RULES).map { if (it.length > CHIP_CHARS) it.take(CHIP_CHARS) + "…" else it } +
            listOfNotNull(t.until?.let { deadline(it, now, zone) })

    fun deadline(at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val d = Instant.ofEpochMilli(at).atZone(zone)
        val days = ChronoUnit.DAYS.between(Instant.ofEpochMilli(now).atZone(zone).toLocalDate(), d.toLocalDate())
        val hm = "%02d:%02d".format(Locale.ROOT, d.hour, d.minute)
        val day = when (days) { 0L -> "今天"; 1L -> "明天"; else -> "${d.monthValue}月${d.dayOfMonth}日" }
        return "$day $hm 前"
    }
}

/**
 * 议题页的协作分段 (新稿 v5): 每条线程一行 (模式小标, 对方, 目标, 状态), 升级也各一行;
 * 点一行从下升起弹层: 标题 "甲 → 乙", 副行 模式 · #议题 · 第 n 轮, 要做包裹块, 类型化对话; load 点开时才取时间线。
 */
@Composable
fun TopicThreadsView(list: TopicThreadList, topic: Long, now: Long, load: suspend (String) -> List<ThreadEntryRow>, escalate: (suspend (String) -> Unit)? = null, acceptance: List<TopicAccept> = emptyList(), rounds: String? = null) = Point(TopicThreads.POINT) {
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
    }
    HxSection("协作", meta = listOfNotNull(TopicThreads.summary(list), rounds).joinToString(" · "), last = true) {
        Column {
            if (rows.isNotEmpty()) HxResultList(rows, framed = false)
            list.escalations.forEachIndexed { i, e -> TopicEscRow(e, now, divider = i > 0 || rows.isNotEmpty()) }
        }
    }
    pick?.let { t ->
        // 弹层就开在议题页上: 打开议题即收起弹层回到议题; 升级给我 (#2567) 升给自己, 成了就重取时间线
        val up = escalate?.takeIf { TopicThreads.canEscalate(t) }?.let { e ->
            {
                scope.launch {
                    runCatching { e(t.id) }.onSuccess { pick = t.copy(state = "escalated"); fetch(t) }.onFailure { kitToast(it.message ?: TopicThreads.ESCALATE_FAILED) }
                }
                Unit
            }
        }
        StillSheet(open, { open = false }) { TopicThreadSheet(t, topic, entries, failed, now, accepts = TopicThreads.accepts(acceptance, t.id), onOpenTopic = { open = false }, onEscalate = up) { fetch(t) } }
    }
}

/**
 * 升级一行 (#2582): 首行同线程行 (升级 · 原因 · #seq 接力第 n 层 · 线程 x · 多久前, 库 HxResult 固定单行),
 * 有收件人时下面单独一行 "收件人: 甲 已读 · 乙 未读 · 乙 接手", 与原因左对齐, 长了折行不截断 (同 Web 升级行的第二行)。
 */
@Composable
private fun TopicEscRow(e: ThreadEsc, now: Long, divider: Boolean) {
    val k = messageInk()
    val who = TopicThreads.escWho(e)
    Column(Modifier.fillMaxWidth().then(if (divider) Modifier.drawBehind { drawLine(k.line, Offset(0f, 0.5f), Offset(size.width, 0.5f), 1.dp.toPx()) } else Modifier)) {
        HxResultList(listOf(HxResult(TopicThreads.ESC, TopicThreads.WHY[e.why] ?: e.why, Topics.ago(e.at, now), detail = TopicThreads.escSub(e))), framed = false)
        if (who.isNotEmpty()) {
            Text(who, k.ink3, ESC_WHO_SP, Modifier.padding(start = ESC_INDENT, bottom = ESC_BOTTOM), maxLines = ESC_WHO_LINES)
        }
    }
}

// 升级行第二行: 缩进 = 库结果行的类型标签宽 30 + 间距 10 (对齐原因), 字取 12 档, 最多三行 (同 Web lines=3)
private val ESC_INDENT = 40.dp
private val ESC_BOTTOM = 8.dp
private const val ESC_WHO_SP = 12
private const val ESC_WHO_LINES = 3

/**
 * 线程弹层 (新稿 v5): 标题 "甲 → 乙", 副行 模式 · #议题 · 第 n 轮 (有上限写上限), 要做块 (目标 + 约束标签), 类型化对话;
 * 底部两个按钮 升级给我 / 打开议题, 各自给了去处才出。
 */
@Composable
fun ColumnScope.TopicThreadSheet(
    t: ThreadRow, topic: Long, entries: List<ThreadEntryRow>?, failed: String?, now: Long,
    accepts: List<TopicAccept> = emptyList(), onOpenTopic: (() -> Unit)? = null, onEscalate: (() -> Unit)? = null, onRetry: () -> Unit,
) {
    HxSheetHeader("${t.fromName} → ${t.toName}", sub = TopicThreads.sheetSub(t, topic))
    if (t.goal.isNotEmpty()) HxBrief(t.goal, chips = TopicThreads.chips(t, now))
    // 这条线程标过的验收 (#2548): 状态 + 来源 + 何时
    if (accepts.isNotEmpty()) HxChecklist(accepts.map { TopicStill.check(it, now, "验收 · ${it.text}") })
    when {
        failed != null -> KitError(failed, title = TopicThreads.FAILED, onRetry = onRetry)
        entries == null -> KitLoading(rows = 3)
        else -> HxDialogue(entries.map { HxEntry(TopicThreads.KIND[it.kind] ?: it.kind, it.from, it.text) })
    }
    val actions = listOfNotNull(onEscalate?.let { TopicThreads.ESCALATE_ME to it }, onOpenTopic?.let { TopicThreads.OPEN_TOPIC to it })
    if (actions.isNotEmpty()) {
        Spacer(Modifier.weight(1f))
        Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(SHEET_GAP)) {
            actions.forEach { (label, go) -> HxPill(label, Modifier.weight(1f), height = SHEET_PILL, textSp = SHEET_PILL_SP, onClick = go) }
        }
    }
}

// 弹层底部的按钮 (同库 HxPill 的弹层档): 高 46, 字 15, 两个之间 14
private val SHEET_PILL = 46.dp
private const val SHEET_PILL_SP = 15f
private val SHEET_GAP = 14.dp
