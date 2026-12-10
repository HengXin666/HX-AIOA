package com.hengxin.aioa.ui.agents

import androidx.compose.runtime.mutableStateMapOf
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.Onboard

/**
 * 接入流程与中间态 (#201 #585), 与 protocol/src/v1/agent-lifecycle.ts (状态) 和 agent-access.ts (步骤与中间态) 同一套规则 (改一边要改另一边,
 * protocol/src/v1/agent-lifecycle.cases.json 是两端共用的准绳)。
 * 步骤: 生成密钥 -> 发给 Agent (新密钥被用过) -> 报到 -> 开始运行。ERROR 表示它现在根本跑不起来, WARNING 能跑但不可靠, INFO 只作提示。
 */
enum class StepState { DONE, CURRENT, TODO, ERROR }
enum class AccessLevel { ERROR, WARNING, INFO }
enum class AccessFix { PROMPT, ROTATE, SETTINGS, WAIT }

data class AccessStep(val key: String, val label: String, val state: StepState, val at: Long?, val hint: String)
data class AccessIssue(val key: String, val level: AccessLevel, val title: String, val detail: String, val fix: AccessFix? = null)
data class AgentAccess(val steps: List<AccessStep>, val issues: List<AccessIssue>, val issued: Long, val used: Boolean) {
    val worst: AccessLevel? get() = issues.firstOrNull()?.level
}

/** 哪种请求能让这个 Agent 算报到, 与协议 CheckInVia 一致。 */
enum class CheckInVia { ACK, PUSH, SKILL }

/** 状态只算一次: 密钥已发 -> 连上 -> 已接入 -> 运行中。 */
enum class PatrolPhase { ISSUED, CONNECTED, JOINED, RUNNING }

data class PatrolState(
    val issued: Long,
    val seen: Long,
    val used: Boolean,
    val reported: Boolean,
    val ran: Boolean,
    val idle: Boolean,
    val phase: PatrolPhase,
)

private const val DAY_MS = 86_400_000L
// 超过这么久没动静算掉线 (云 Agent 定时从几分钟到几小时)
private const val ACCESS_IDLE_MS = 2 * DAY_MS
private const val STEP_KEY = "key"
private const val STEP_DELIVER = "deliver"
private const val STEP_REPORT = "report"
private const val STEP_RUN = "run"
const val ISSUE_REVOKED = "revoked"

/** 当前这把 key 的签发时间: 重新接入过就是那一刻, 否则是接入时间。 */
fun keyIssued(a: ChatAgent): Long = maxOf(a.created, a.rotated ?: 0L)

/** 报到过, 且报到在新密钥之后才算已接入。 */
fun joinedNow(a: ChatAgent): Boolean = a.joined != null && (a.joined ?: 0L) >= keyIssued(a)

/** 旧的 guide --ack 一律算; 仅推送只认推送; 完整接入只认带 skill 的请求。 */
fun checksIn(a: ChatAgent, via: CheckInVia): Boolean = when (via) {
    CheckInVia.ACK -> true
    CheckInVia.PUSH -> a.mode == MODE_PUSH
    CheckInVia.SKILL -> a.mode != MODE_PUSH
}

/** 还没接入, 或者指令变了等它下次请求时确认, 都要再写一次。 */
fun needsCheckIn(a: ChatAgent): Boolean = !joinedNow(a) || a.pending

/** 完整接入但没上报过 skill 的旧 Agent, 仍靠专属指令与 guide --ack。 */
fun isLegacy(a: ChatAgent): Boolean = a.mode != MODE_PUSH && a.skills == null

fun patrolState(a: ChatAgent, now: Long, listening: Boolean = false): PatrolState {
    val issued = keyIssued(a)
    val seen = maxOf(a.active ?: 0L, a.joined ?: 0L)
    val used = listening || seen >= issued
    val reported = joinedNow(a)
    val push = a.mode == MODE_PUSH
    val ran = if (push) used && (a.active ?: 0L) >= issued else a.lastRun != null && (a.lastRun ?: 0L) >= issued
    val idle = used && !listening && seen > 0 && now - seen > ACCESS_IDLE_MS
    val phase = when {
        !used -> PatrolPhase.ISSUED
        !reported -> PatrolPhase.CONNECTED
        !ran -> PatrolPhase.JOINED
        else -> PatrolPhase.RUNNING
    }
    return PatrolState(issued, seen, used, reported, ran, idle, phase)
}

fun agentAccess(a: ChatAgent, now: Long, listening: Boolean = false, channel: String? = null): AgentAccess {
    val state = patrolState(a, now, listening)
    val issued = state.issued
    val seen = state.seen
    val used = state.used
    val reported = state.reported
    val push = a.mode == MODE_PUSH
    val run = a.trigger?.let { triggerView(it, a.lastRun, now) }
    val out = mutableListOf<AccessIssue>()
    val w = AccessLevel.WARNING
    val p = AccessFix.PROMPT

    if (!used && a.rotated != null) out += AccessIssue(ISSUE_REVOKED, AccessLevel.ERROR, "旧密钥已作废, 新密钥还没被用过", "Agent 手里如果还是旧密钥, 每次请求都会被拒绝, 群里收不到它的消息。把新的一句话接入发给它; 找不到了就再重新接入一次。", p)
    else if (!used) out += AccessIssue("unused", w, "还没报到", "密钥已生成, 但 Agent 还没用它连过来。把一句话接入发给它, 它照网页指引做完后这里会自动变绿。", p)
    if (used && !reported && !push) out += AccessIssue("noReport", w, "连上了, 但还没报到", "它用新密钥动过, 却还没报到, 可能还按旧规则干活。让它照网页指引装好 skill, 装好后第一个请求就算报到; 还在用专属指令的旧 Agent 重新执行 hxaioa guide --ack。", p)
    if (channel != null && channel !in a.reads) out += AccessIssue("noRead", w, "读不到本群", "可读的群里没开本群, 它只能发不能读, 看不到你在群里说的话。在设置里打开本群。", AccessFix.SETTINGS)
    val skills = a.skills
    if (reported && skills != null && a.setup != null && skills.setup != a.setup) out += AccessIssue("setup", AccessLevel.ERROR, "接入版本落后, 需要重新发给它", "它装的是接入版本 ${skills.setup}, 当前是 ${a.setup}。大更新要你亲手把新的接入说明发给它, 否则它会停在旧版本。", p)
    if (reported && isLegacy(a)) out += AccessIssue("legacy", AccessLevel.INFO, "还在用旧的专属指令", "它没装 skill, 小更新不会自动生效。重新接入一次就改用 skill。", AccessFix.ROTATE)
    if (reported && a.pending) out += AccessIssue("pending", AccessLevel.INFO, "指令有更新", "改了名字, 可读的群或插件后指令会变, 它下次拉取时自动换上, 不用你做什么。", AccessFix.WAIT)
    if (reported && skills != null && a.trigger == null && !push) out += AccessIssue("noTrigger", w, "还没上报触发方式", "不知道它多久跑一次, 也就没法判断它有没有按时运行。确认它那边建了定时任务。", p)
    if (run?.late == true) out += AccessIssue("late", w, "没有按时运行", "按它上报的触发方式早该跑了, 却没有新的运行记录。看看它那边的定时任务是否还在。", AccessFix.WAIT)
    if (state.idle) out += AccessIssue("idle", w, "很久没有动静", "两天多没用过密钥了。它可能停了, 或者定时任务被删了。", p)
    val issues = out.sortedBy { it.level.ordinal }

    fun step(key: String, label: String, done: Boolean, at: Long?, hint: String) = AccessStep(key, label, if (done) StepState.DONE else StepState.TODO, if (done) at else null, hint)
    val steps = mutableListOf(
        step(STEP_KEY, "生成密钥", true, issued, if (a.rotated != null) "重新接入时换了新密钥, 旧密钥同时作废" else "接入时生成, 只显示一次"),
        step(STEP_DELIVER, "发给 Agent", used, seen.takeIf { it >= issued }, "把一句话接入发给 Agent"),
        step(STEP_REPORT, "报到", if (push) used else reported, if (push) a.joined ?: seen else a.joined, if (push) "仅推送: 第一次推消息就算报到" else "Agent 装 skill 后第一个请求就算报到"),
        step(STEP_RUN, "开始运行", state.ran, if (push) a.active else a.lastRun, if (push) "按它自己的定时往群里推结果" else "按上报的触发方式跑过一轮"),
    )
    val first = steps.indexOfFirst { it.state != StepState.DONE }
    if (first >= 0) steps[first] = steps[first].copy(state = if (first == 1 && issues.any { it.key == ISSUE_REVOKED }) StepState.ERROR else StepState.CURRENT)
    return AgentAccess(steps, issues, issued, used)
}

/**
 * 只显示一次的接入语与密钥 (#201): 接入 / 重新接入的结果按来源 (重新接入后不变) 留在内存里, 关掉弹窗, 群资料同步换了 keyId 都不丢;
 * 用新密钥报到, 主人点 "已发给它", 移出或进程结束后就没了。密钥不落盘。
 */
object OneTimePrompts {
    private val map = mutableStateMapOf<String, Onboard>()

    fun get(sourceId: String?, keyId: String): Onboard? = sourceId?.let { map[it] }?.takeIf { it.agent.keyId == keyId }

    fun put(ob: Onboard) {
        ob.agent.sourceId?.let { map[it] = ob }
    }

    fun drop(sourceId: String?) {
        sourceId?.let { map.remove(it) }
    }
}
