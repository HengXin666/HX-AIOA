package com.hengxin.aioa.proto

// 切点 ui.chat.agent.work (#779 #789): 群里一个 Agent 此刻在做的活, 照协议 progress-card.ts 的 agentWorkOf 移植;
// 样例 protocol/fixtures/progress-card/work.json 由 tools/gen-agent-work.mjs 跑协议实现生成 (AgentWorkTest 逐例核对)

/** 没有进度卡时它在 hxoa 里此刻的进度 (#807, 同协议 AgentProgress): 进度卡去掉 agent 与 origin, issue 认得出才有。 */
data class AgentProgress(
    val state: String,
    val issue: Int? = null,
    val title: String? = null,
    val url: String? = null,
    val step: ProgressStep? = null,
    val branch: String? = null,
    val pr: ProgressPr? = null,
    val ckpt: ProgressCkpt? = null,
    val blocker: String? = null,
    val at: Long = 0,
)

/** To Do 清单一项 (#827, 同协议 AgentWork.todo): state 是 done 已做, now 正在做, todo 待做。 */
data class AgentTodo(val text: String, val state: String)

/** 清单露出的一段 (同 Web AgentTodo): before 是上面收起的项数, after 是下面收起的项数。 */
data class TodoWindow(val items: List<AgentTodo>, val before: Int, val after: Int)

/**
 * 一行的显示模型 (同协议 AgentWork): title 是 "#12 标题", 没有 issue 时是当前那步, 检查点或分支; state 的 key 是进度卡状态;
 * step 是 "第 2/5 步 · 步骤名" (#879, 没上报名字写未上报步骤名), ratio 是协议的已完成比例 (done/total, 与样例逐例核对); fill 是安卓进度条填到哪 (正在做的第 n 步 n/m, 与 step 文字一致, #823 评审); note 是卡点, 最近检查点或此刻动态; line 是 "#12 · 第 2/5 步 · 工作中"; todo 是计划各项 (#827, 没上报计划项时为空); fresh 是服务端此刻的 hxoa 心跳 (不是卡)。
 */
data class AgentWork(
    val title: String,
    val key: String,
    val state: FaceTag,
    val line: String,
    val at: Long,
    val issue: Int? = null,
    val url: String? = null,
    val step: String? = null,
    val ratio: Float? = null,
    val fill: Float? = null,
    val note: String? = null,
    val pr: ProgressPr? = null,
    val fresh: Boolean = false,
    val todo: List<AgentTodo> = emptyList(),
)

object AgentWorks {
    const val POINT = "ui.chat.agent.work"
    private const val DONE = "done"
    private const val WORKING = "working"
    private const val BLOCKED = "blocked"
    private const val SEP = " · "
    // To Do 清单各项状态 (同协议 AgentTodoState)
    const val TODO_DONE = DONE
    const val TODO_NOW = "now"
    const val TODO_TODO = "todo"
    // 项多时只露正在做的前后几项 (同 Web TODO_AROUND)
    const val TODO_AROUND = 3

    fun of(c: ProgressCard): AgentProgress = AgentProgress(c.state, c.issue, c.title, c.url, c.step, c.branch, c.pr, c.ckpt, c.blocker, c.at)

    // 同协议 PROGRESS_EMPTY_WORDS / PROGRESS_STEP_UNNAMED (#879): 只说状态的空词不当步骤名, 标题或动态; 没名字时明说
    private val EMPTY_WORDS = setOf("start", "started", "step", "doing", "working", "running", "done", "开工", "开始", "工作中", "进行中", "在做", "上游已开始", "首条回复到")
    const val UNNAMED = "未上报步骤名"

    /** 同协议 isEmptyWord。 */
    fun isEmptyWord(s: String?): Boolean = s.isNullOrBlank() || s.trim().lowercase() in EMPTY_WORDS

    /** 同协议 stepNameOf: 上报的步骤名, 没有就取计划项里正在做的那项; 空词不算。 */
    fun stepName(s: ProgressStep?): String? {
        if (s == null) return null
        val item = s.items?.takeIf { it.isNotEmpty() }?.let { it[minOf(s.done, it.size - 1)] }
        return listOf(s.title, item).map { it?.trim() }.firstOrNull { !isEmptyWord(it) }
    }

    /** 同协议 progressStepText (不带步骤标题): "第 n/m 步", n 是正在做的那步; 没有计划为空串。 */
    fun stepText(s: ProgressStep?): String = if (s == null || s.total <= 0) "" else "第 ${minOf(s.done + 1, s.total)}/${s.total} 步"

    /** 同协议 progressStepLine: "第 n/m 步 · 步骤名", 没名字写未上报步骤名; 没有计划为空串。 */
    fun stepLine(s: ProgressStep?): String = stepText(s).let { if (it.isEmpty()) it else "$it$SEP${stepName(s) ?: UNNAMED}" }

    /** 同协议 agentWorkBusy: 在做与需要你看算在干活, 胶囊里没在线动态也列出它。 */
    fun busy(w: AgentWork): Boolean = w.key == WORKING || w.key == BLOCKED

    private fun line(c: AgentProgress, live: String?): AgentWork {
        val s = c.step
        val step = stepLine(s)
        val name = stepName(s)
        val ckh = c.ckpt?.let { ProgressCards.ckptHuman(it.phase, it.text) }?.takeUnless { isEmptyWord(it.second) }
        val ckText = ckh?.let { "${it.first}: ${it.second}" }
        val liveText = live?.takeUnless { isEmptyWord(it) }?.trim()
        val tag = ProgressCards.tag(c.state)
        val n = c.issue
        val title = if (n != null) c.title?.let { "#$n $it" } ?: "#$n" else name ?: ckh?.second ?: c.branch ?: liveText ?: UNNAMED
        val raw = c.blocker ?: ckText ?: liveText
        fun same(x: String, y: String?) = y != null && (x == y || x.endsWith(": $y"))
        val note = raw?.takeUnless { same(it, name) || (n == null && same(it, title)) }
        return AgentWork(
            title, c.state, tag, listOf(n?.let { "#$it" }.orEmpty(), step, tag.text).filter { it.isNotEmpty() }.joinToString(SEP), c.at,
            issue = n, url = c.url,
            step = step.ifEmpty { null },
            ratio = s?.takeIf { step.isNotEmpty() }?.let { minOf(it.done, it.total).toFloat() / it.total },
            fill = s?.takeIf { step.isNotEmpty() }?.let { minOf(it.done + 1, it.total).toFloat() / it.total },
            note = note, pr = c.pr,
            todo = s?.let { st -> st.items.orEmpty().mapIndexed { i, t -> AgentTodo(t, todoState(i, st.done, c.state)) } }.orEmpty(),
        )
    }

    // 同协议 workLine: 前 done 项与收了的卡算已做, 第 done 项正在做, 其余待做
    private fun todoState(i: Int, done: Int, state: String): String = when {
        i < done || state == DONE -> TODO_DONE
        i == done -> TODO_NOW
        else -> TODO_TODO
    }

    /** 同 Web AgentTodo: 只露正在做的前后 around 项, 没有正在做的从头露; 上下收起的项数另给。 */
    fun window(todo: List<AgentTodo>, around: Int = TODO_AROUND): TodoWindow {
        val at = todo.indexOfFirst { it.state == TODO_NOW }.coerceAtLeast(0)
        val from = maxOf(0, at - around)
        val to = minOf(todo.size, at + around + 1)
        return TodoWindow(todo.subList(from, to), from, todo.size - to)
    }

    /**
     * 切点 ui.chat.agent.work 的 core (同协议 agentWorkOf): 服务端的卡 (card) 与已加载消息里同一发送者的卡 (cards: 发送者 id 与卡) 按 issue 合并, at 新的赢,
     * 去掉已完成的, 取最新的一张; 没有卡时画服务端给的此刻进度 (progress); 都没有返回 null。live 是在线状态里它此刻在做什么。
     */
    fun of(id: String, card: ProgressCard?, progress: AgentProgress?, cards: List<Pair<String, ProgressCard>>, live: String? = null): AgentWork? {
        val by = LinkedHashMap<Int, ProgressCard>()
        (listOfNotNull(card) + cards.filter { it.first == id }.map { it.second }).forEach { c ->
            val had = by[c.issue]
            if (had == null || c.at >= had.at) by[c.issue] = c
        }
        val c = by.values.filter { it.state != DONE }.sortedByDescending { it.at }.firstOrNull()
        if (c != null) return line(of(c), live)
        return progress?.takeIf { it.state != DONE }?.let { line(it, live).copy(fresh = true) }
    }

    /** 成员行次行 (同 Web AgentWorkSub): "#12 · 第 3/4 步 · 步骤名" (#879); 没有计划时补上标题; 状态只在行尾标签说一次。 */
    fun sub(w: AgentWork): String {
        val head = w.line.removeSuffix(w.state.text).trimEnd().removeSuffix("·").trimEnd()
        return if (w.issue != null || head.contains(w.title)) head else listOf(head, w.title).filter { it.isNotEmpty() }.joinToString(SEP)
    }

    /** 弹层行要不要单写标题 (同 Web AgentWorkDetail): 没 issue 且标题就是步骤名时不重复。 */
    fun showTitle(w: AgentWork): Boolean = w.issue != null || w.step?.endsWith(w.title) != true

    /** 没进度的行 (同 Web railSub): 此刻动态; 只有空词时写未上报步骤名 (#879)。 */
    fun railSub(live: String): String = if (isEmptyWord(live)) UNNAMED else live

    /** 成员行尾标签 (同 Web agentWorkBadge): 需要你看与此刻进度一直显示, 其余在线时显示状态词; 离线返回 null, 由调用方写离线 (卡已经旧了)。 */
    fun badge(w: AgentWork, online: Boolean): FaceTag? = w.state.takeIf { w.key == BLOCKED || online || w.fresh }

    /** 状态词要不要呼吸 (同 Web: 工作中的标签 live)。 */
    fun live(w: AgentWork): Boolean = w.key == WORKING
}
