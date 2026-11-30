package com.hengxin.aioa.ui.agents

import androidx.compose.runtime.mutableStateMapOf
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.Onboard

/**
 * 接入流程与中间态 (#201), 与 protocol/src/v1/agent-access.ts 同一套规则 (改一边要改另一边, server/test/agent-access.test.ts 是准绳)。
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

private const val DAY_MS = 86_400_000L
private const val IDLE_MS = 2 * DAY_MS
private const val STEP_KEY = "key"
private const val STEP_DELIVER = "deliver"
private const val STEP_REPORT = "report"
private const val STEP_RUN = "run"
const val ISSUE_REVOKED = "revoked"

fun keyIssued(a: ChatAgent): Long = maxOf(a.created, a.rotated ?: 0L)

fun agentAccess(a: ChatAgent, now: Long, listening: Boolean = false, channel: String? = null): AgentAccess {
    val issued = keyIssued(a)
    val seen = maxOf(a.active ?: 0L, a.joined ?: 0L)
    val used = listening || seen >= issued
    val reported = (a.joined ?: 0L) >= issued && a.joined != null
    val push = a.mode == MODE_PUSH
    val run = a.trigger?.let { triggerView(it, a.lastRun, now) }
    val ran = if (push) used && (a.active ?: 0L) >= issued else (a.lastRun ?: 0L) >= issued && a.lastRun != null
    val out = mutableListOf<AccessIssue>()
    val w = AccessLevel.WARNING
    val p = AccessFix.PROMPT

    if (!used && a.rotated != null) out += AccessIssue(ISSUE_REVOKED, AccessLevel.ERROR, "旧密钥已作废, 新密钥还没被用过", "Agent 手里如果还是旧密钥, 每次请求都会被拒绝, 群里收不到它的消息。把新接入语发给它; 新接入语找不到了就再重新接入一次。", p)
    else if (!used) out += AccessIssue("unused", w, "还没报到", "密钥已生成, 但 Agent 还没用它连过来。把接入语原样发给它, 它照做后这里会自动变绿。", p)
    if (used && !reported && !push) out += AccessIssue("noReport", w, "连上了, 但还没报到", "它用新密钥动过, 却还没拉专属指令报到, 可能还按旧规则干活。让它重新执行接入语里的 hxaioa guide --ack。", p)
    if (!push && channel != null && channel !in a.reads) out += AccessIssue("noRead", w, "读不到本群", "可读的群里没开本群, 它只能发不能读, 看不到你在群里说的话。在设置里打开本群。", AccessFix.SETTINGS)
    val skills = a.skills
    if (reported && skills != null && a.setup != null && skills.setup != a.setup) out += AccessIssue("setup", AccessLevel.ERROR, "接入版本落后, 需要重发接入语", "它装的是接入版本 ${skills.setup}, 当前是 ${a.setup}。大更新要你亲手把新接入语发给它, 否则它会停在旧版本。", p)
    if (reported && skills == null && !push) out += AccessIssue("legacy", AccessLevel.INFO, "还在用旧的专属指令", "它没装 skill, 小更新不会自动生效。重新接入一次就改用 skill。", AccessFix.ROTATE)
    if (reported && a.pending) out += AccessIssue("pending", AccessLevel.INFO, "指令有更新", "改了名字, 可读的群或插件后指令会变, 它下次拉取时自动换上, 不用你做什么。", AccessFix.WAIT)
    if (reported && skills != null && a.trigger == null && !push) out += AccessIssue("noTrigger", w, "还没上报触发方式", "不知道它多久跑一次, 也就没法判断它有没有按时运行。确认它那边建了定时任务。", p)
    if (run?.late == true) out += AccessIssue("late", w, "没有按时运行", "按它上报的触发方式早该跑了, 却没有新的运行记录。看看它那边的定时任务是否还在。", AccessFix.WAIT)
    if (used && !listening && seen > 0 && now - seen > IDLE_MS) out += AccessIssue("idle", w, "很久没有动静", "两天多没用过密钥了。它可能停了, 或者定时任务被删了。", p)
    val issues = out.sortedBy { it.level.ordinal }

    fun step(key: String, label: String, done: Boolean, at: Long?, hint: String) = AccessStep(key, label, if (done) StepState.DONE else StepState.TODO, if (done) at else null, hint)
    val steps = mutableListOf(
        step(STEP_KEY, "生成密钥", true, issued, if (a.rotated != null) "重新接入时换了新密钥, 旧密钥同时作废" else "接入时生成, 只显示一次"),
        step(STEP_DELIVER, "发给 Agent", used, seen.takeIf { it >= issued }, "把接入语整段发给 Agent"),
        step(STEP_REPORT, "报到", if (push) used else reported, if (push) a.joined ?: seen else a.joined, if (push) "仅推送: 第一次推消息就算报到" else "Agent 拉专属指令并确认"),
        step(STEP_RUN, "开始运行", ran, if (push) a.active else a.lastRun, if (push) "按它自己的定时往群里推结果" else "按上报的触发方式跑过一轮"),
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
