package com.hengxin.aioa.proto

// 同一 Agent 已结束的回合卡只留最新一张 (#827, 切点 ui.chat.turn.fold), 照协议 chat-ext.ts 的 turnFolds / turnFoldLine 移植, 两端同规则 (单测 TurnFoldsTest)
/** 收起的一回合的摘要。 */
data class TurnFoldBrief(val title: String, val state: String, val result: String? = null)

data class TurnFoldItem(val seq: Long, val from: String, val card: MsgCard?)

/** hidden: 收起的卡; under: 最新那张卡的 seq -> 收在它上面的旧卡 (旧到新)。 */
data class TurnFolds(val hidden: Set<Long>, val under: Map<Long, List<Long>>) {
    /** 旧卡 seq -> 它收在哪张最新卡上面。 */
    val owner: Map<Long, Long> get() = under.flatMap { (last, olds) -> olds.map { it to last } }.toMap()
}

object TurnFold {
    const val POINT = "ui.chat.turn.fold"
    const val EARLIER = "更早"
    // 展开后那一行, 同 Web TURN_FOLD_CLOSE_ALL
    const val CLOSE_ALL = "收起更早的回合"
    private const val RESULT = 28
    private const val DONE = "done"
    private const val ERROR = "error"
    const val STATE_DONE = "完成"
    const val STATE_ERROR = "出错"
    const val LAST = "最近"
    private const val GOING = "going"

    /** 每个 Agent 最新一张回合卡之前已结束 (完成或出错) 的回合卡收起来; 还在跑的旧卡照常显示。 */
    fun of(items: List<TurnFoldItem>): TurnFolds {
        val by = LinkedHashMap<String, MutableList<TurnFoldItem>>()
        for (x in items) if (x.card?.face != null) by.getOrPut(x.from) { mutableListOf() }.add(x)
        val hidden = LinkedHashSet<Long>()
        val under = LinkedHashMap<Long, List<Long>>()
        for (list in by.values) {
            val done = list.dropLast(1).filter { it.card!!.state != GOING }.map { it.seq }
            if (done.isEmpty()) continue
            hidden += done
            under[list.last().seq] = done
        }
        return TurnFolds(hidden, under)
    }

    /** 收起那一行的摘要: "更早 3 个回合 · 标题甲, 标题乙 …" (最近的在前, 至多两个标题)。 */
    /** 收起的一回合: 标题, 结局, 结果一句 (最后一段文字或提示的首行, 截短; 主人插的补充不算), 同协议 turnFoldBrief。 */
    fun brief(c: MsgCard): TurnFoldBrief {
        val last = c.parts.lastOrNull { it is MsgCardPart.Md || (it is MsgCardPart.Note && it.ins == null) }
        val text = when (last) { is MsgCardPart.Md -> last.text; is MsgCardPart.Note -> last.text; else -> null }
        val line = text?.lineSequence()?.map { it.trim() }?.firstOrNull { it.isNotEmpty() }
        val result = line?.let { if (it.length > RESULT) it.take(RESULT) + "…" else it }
        return TurnFoldBrief(c.face?.title ?: "", c.state, result)
    }

    /** 收起那一行: 个数, 完成几个出错几个, 最近一回合的结果 (没有就写标题), 同协议 turnFoldLine。 */
    fun line(briefs: List<TurnFoldBrief>, who: String? = null): String {
        val count = listOf(DONE to STATE_DONE, ERROR to STATE_ERROR).mapNotNull { (k, t) -> briefs.count { it.state == k }.takeIf { it > 0 }?.let { "$t $it" } }
        val last = briefs.lastOrNull()
        val tail = last?.let { "$LAST${if (it.state == ERROR) STATE_ERROR else ""}: ${it.result ?: it.title}" } ?: ""
        return listOf("${who?.let { "$it " } ?: ""}$EARLIER ${briefs.size} 个回合", count.joinToString(", "), tail).filter { it.isNotEmpty() }.joinToString(" · ")
    }
}
