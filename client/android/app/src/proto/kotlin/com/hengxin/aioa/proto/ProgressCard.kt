package com.hengxin.aioa.proto

import org.json.JSONObject

// 派活进度卡 (#636, 切点 ui.chat.card.progress): 消息 data.progress 的解码与显示模型, 照协议 progress-card.ts 的 parseProgressCard / progressFace 移植,
// 与 Web 读同一份样例 protocol/fixtures/progress-card/faces.json (ProgressCardTest)
// items: 计划的各项标题 (#827, 同协议 ProgressStep.items), 画成 To Do 清单; 解码时经 ProgressCards.items 去空, 截长, 限条数
data class ProgressStep(val done: Int, val total: Int, val title: String? = null, val items: List<String>? = null)
data class ProgressPr(val number: Int, val url: String)
data class ProgressCkpt(val phase: String, val text: String, val at: Long)
// 上一个计划项做完了什么, 最近一个动作的人话 (#861, 协议 progress-digest.ts)
data class ProgressPrev(val title: String, val note: String? = null)
data class ProgressAct(val text: String, val note: String? = null, val ok: Boolean? = null, val at: Long = 0)
data class ProgressCard(
    val issue: Int,
    val agent: String,
    val state: String,
    val origin: String = ProgressCards.ORIGIN_GROUP,
    val title: String? = null,
    val url: String? = null,
    val step: ProgressStep? = null,
    val branch: String? = null,
    val pr: ProgressPr? = null,
    val ckpt: ProgressCkpt? = null,
    val blocker: String? = null,
    val prev: ProgressPrev? = null,
    val act: ProgressAct? = null,
    val at: Long = 0,
)

// 显示模型: 语气 (tone) 用协议 ViewTone 的名字, 时刻 at 由页面画成 "多久前"
data class FaceTag(val text: String, val tone: String)
data class FaceLine(val text: String, val label: String? = null, val tone: String? = null, val at: Long? = null, val note: String? = null)
data class FacePlan(val i: Int, val n: Int, val step: String)
data class FaceCell(val label: String, val value: String)
data class FaceLink(val label: String, val url: String)
data class ProgressFace(
    val title: String,
    val state: FaceTag,
    val series: Int,
    val prefix: String? = null,
    val plan: FacePlan? = null,
    val ckpt: FaceLine? = null,
    val now: FaceLine? = null,
    val err: FaceLine? = null,
    val facts: List<FaceCell> = emptyList(),
    val links: List<FaceLink> = emptyList(),
)

object ProgressCards {
    const val ORIGIN_GROUP = "group"
    const val ORIGIN_HARK = "hark"
    const val HARK_LABEL = "Hark"
    const val HARK_ONLY = "在 Hark 对话里发需求, 它在那里回复"
    private const val DONE = "done"
    private const val BLOCKER_LABEL = "卡点"
    private const val PLAN_DONE = "计划做完"
    private const val PREV_LABEL = "上一步"
    private const val ACT_LABEL = "最近"
    // 同协议 ckptPhaseLabel (progress-digest.ts): 检查点常见阶段写中文, 认不出的原样
    private val PHASE = mapOf("mode" to "选流程", "plan" to "计划", "research" to "调研", "investigate" to "调研", "design" to "设计", "impl" to "实现", "implement" to "实现", "code" to "实现", "fix" to "修复", "test" to "测试", "verify" to "验证", "review" to "评审", "ship" to "提交", "pr" to "提交", "done" to "完成", "block" to "卡住", "blocked" to "卡住", "stuck" to "卡住", "step" to "进展", "input" to "新要求", "start" to "开工", "entry" to "开工", "playbook" to "选流程")
    // 同协议 CKPT_NOISE 与记账阶段: hxoa step a5 start 这类只有状态词的检查点不显示
    private val NOISE = setOf("start", "done", "blocked", "step", "input")
    private val BOOKKEEPING = setOf("step", "input", "plan", "mode", "entry", "playbook")

    fun phaseText(p: String): String = PHASE[p.lowercase()] ?: p
    private fun noise(s: String?) = s.isNullOrBlank() || s.trim().lowercase() in NOISE

    /** 同协议 ckptHuman: 阶段中文 + 决定; 只有状态词没有说明的返回 null 不显示。 */
    fun ckptHuman(phase: String, decision: String): Pair<String, String>? {
        if (noise(decision) && (phase.lowercase() in BOOKKEEPING || noise(phase))) return null
        return phaseText(phase) to (if (noise(decision)) phaseText(phase) else decision)
    }
    private const val WARNING = "warning"
    private val STATES = mapOf("queued" to FaceTag("待开工", "muted"), "working" to FaceTag("工作中", "primary"), "blocked" to FaceTag("需要你看", WARNING), DONE to FaceTag("已完成", "success"))
    private val ORIGINS = setOf(ORIGIN_GROUP, ORIGIN_HARK)
    private val BLOCK_PHASES = setOf("block", "blocked", "stuck", "卡住")
    // 协议 THEME_SERIES 的个数, viewSeriesOf 取模用 (ProgressCardTest 核对 kit THEME_SERIES)
    const val SERIES_COUNT = 5
    private const val FNV_OFFSET = 0x811C9DC5.toInt()
    private const val FNV_PRIME = 0x01000193

    private fun count(o: JSONObject, k: String): Long? = (o.opt(k) as? Number)?.takeIf { it.toDouble() == Math.floor(it.toDouble()) && it.toDouble() >= 0 }?.toLong()
    private fun str(o: JSONObject, k: String): String? = (o.opt(k) as? String)?.ifEmpty { null }
    // 同协议 PROGRESS_STEP_ITEMS / PROGRESS_STEP_ITEM_MAX
    const val STEP_ITEMS = 20
    const val STEP_ITEM_MAX = 60

    /** 同协议 progressItems: 计划项去空, 截长, 限条数; 一项都没有给 null。 */
    fun items(a: org.json.JSONArray?): List<String>? {
        a ?: return null
        val out = (0 until a.length()).mapNotNull { a.opt(it) as? String }.filter { it.isNotBlank() }.take(STEP_ITEMS).map { it.trim().take(STEP_ITEM_MAX) }
        return out.ifEmpty { null }
    }

    private fun stepOf(o: JSONObject?): ProgressStep? {
        o ?: return null
        val done = count(o, "done") ?: return null
        val total = count(o, "total")?.takeIf { it > 0 } ?: return null
        return ProgressStep(minOf(done, total).toInt(), total.toInt(), str(o, "title"), items(o.optJSONArray("items")))
    }

    /** 读 data.progress: 认不出的字段丢掉, 缺 issue / agent / 状态的整张当没有 (退回普通消息)。 */
    fun parse(o: JSONObject?): ProgressCard? {
        val p = progress(o) ?: return null
        val issue = p.issue ?: return null
        val agent = str(o!!, "agent") ?: return null
        val origin = (o.opt("origin") as? String)?.takeIf { it in ORIGINS } ?: ORIGIN_GROUP
        // 上一步与最近动作 (#861, 协议 progress-digest.ts) 只在卡上有
        val prev = o.optJSONObject("prev")?.let { q -> str(q, "title")?.let { ProgressPrev(it, str(q, "note")) } }
        val act = o.optJSONObject("act")?.let { a -> str(a, "text")?.let { ProgressAct(it, str(a, "note"), a.opt("ok") as? Boolean, count(a, "at") ?: 0) } }
        return ProgressCard(issue, agent, p.state, origin, p.title, p.url, p.step, p.branch, p.pr, p.ckpt, p.blocker, prev, act, p.at)
    }

    /** 读没有卡时的此刻进度 (#807, 同协议 AgentProgress): 进度卡去掉 agent 与 origin, issue 可缺; 状态认不出当没有。 */
    fun progress(o: JSONObject?): AgentProgress? {
        o ?: return null
        val state = (o.opt("state") as? String)?.takeIf { it in STATES } ?: return null
        val pr = o.optJSONObject("pr")?.let { p -> count(p, "number")?.let { n -> (p.opt("url") as? String)?.let { ProgressPr(n.toInt(), it) } } }
        val ck = o.optJSONObject("ckpt")?.let { c ->
            val phase = c.opt("phase") as? String
            val text = c.opt("text") as? String
            val at = count(c, "at")
            if (phase != null && text != null && at != null) ProgressCkpt(phase, text, at) else null
        }
        return AgentProgress(state, count(o, "issue")?.toInt(), str(o, "title"), str(o, "url"), stepOf(o.optJSONObject("step")), str(o, "branch"), pr, ck, str(o, "blocker"), count(o, "at") ?: 0)
    }

    /** 状态词与语气 (同协议 PROGRESS_STATE_LABEL / PROGRESS_STATE_TONE)。 */
    fun tag(state: String): FaceTag = STATES.getValue(state)

    /** 同协议 viewSeriesOf: 同一个名字永远同一号系列色 (FNV-1a 取模)。 */
    fun seriesOf(id: String): Int {
        var h = FNV_OFFSET
        for (ch in id) h = (h xor ch.code) * FNV_PRIME
        return (h.toLong() and 0xFFFFFFFFL).mod(SERIES_COUNT.toLong()).toInt()
    }

    private fun planOf(c: ProgressCard): FacePlan? {
        val s = c.step ?: return null
        val i = if (c.state == DONE) s.total else s.done
        return FacePlan(i, s.total, AgentWorks.stepName(s) ?: if (i >= s.total) PLAN_DONE else AgentWorks.UNNAMED)
    }

    /** 同协议 ckptLineOf: 卡住的警示色排第一, 否则上一步, 再否则翻成人话的检查点。 */
    private fun ckptLine(c: ProgressCard): FaceLine? {
        val ck = c.ckpt
        if (ck != null && ck.phase.lowercase() in BLOCK_PHASES) return FaceLine(ck.text.ifEmpty { phaseText(ck.phase) }, phaseText(ck.phase), WARNING, ck.at)
        c.prev?.let { return FaceLine(it.title, PREV_LABEL, note = it.note) }
        if (ck == null) return null
        val h = ckptHuman(ck.phase, ck.text) ?: return null
        return FaceLine(h.second, h.first, at = ck.at)
    }

    private fun actLine(a: ProgressAct?): FaceLine? = a?.let { FaceLine(it.text, ACT_LABEL, if (it.ok == false) WARNING else null, it.at.takeIf { at -> at > 0 }, it.note) }

    /** 同协议 progressFace: 标题 "#12 标题", 状态词与语气, 计划 (正在做的计划项), 上一步或检查点 (block 阶段警示色), 最近动作, 卡点 (与检查点同文不重复), 小事实 (Hark 卡多一格说明), issue 与 PR 外链。 */
    fun face(c: ProgressCard): ProgressFace {
        val ck = c.ckpt
        val pr = c.pr
        return ProgressFace(
            title = c.title ?: "#${c.issue}",
            prefix = c.title?.let { "#${c.issue} " },
            state = STATES.getValue(c.state),
            series = seriesOf(c.agent),
            plan = planOf(c),
            ckpt = ckptLine(c),
            now = if (c.state == DONE) null else actLine(c.act),
            err = c.blocker?.takeIf { it != ck?.text }?.let { FaceLine(it, BLOCKER_LABEL, WARNING) },
            facts = listOfNotNull(if (c.origin == ORIGIN_HARK) FaceCell(HARK_LABEL, HARK_ONLY) else null, c.branch?.let { FaceCell("分支", it) }, pr?.let { FaceCell("PR", "#${it.number}") }),
            links = listOfNotNull(c.url?.let { FaceLink("Issue #${c.issue}", it) }, pr?.let { FaceLink("PR #${it.number}", it.url) }),
        )
    }
}
