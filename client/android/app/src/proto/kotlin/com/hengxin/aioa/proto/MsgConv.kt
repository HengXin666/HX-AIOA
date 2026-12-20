package com.hengxin.aioa.proto

// 内联对话 (#861): 照协议 msg-conv.ts 移植 (convFold, chainAgent, bridgeConvs), 与 Web 读同一份样例 protocol/fixtures/msg-card/convs.json (MsgConvTest)
data class ConvFold(val from: Int, val hidden: Int, val toggle: String?)

// from: 发送者 id (外接 Agent 是 ctx:<令牌>); replySeq: 引用的那条
open class ChainMsg(val from: String, val mentions: List<String> = emptyList(), val replySeq: Long? = null)

class ConvMsg(val seq: Long, val ts: Long, val mine: Boolean, from: String, mentions: List<String> = emptyList(), replySeq: Long? = null, val deleted: Boolean = false) : ChainMsg(from, mentions, replySeq)

// 根下的一串: root 是我 @ 它的那条 (留在原位), replies 是补充与它的回复, 按 seq
data class BridgeThread(val root: Long, val agent: String, val replies: List<Long>) { val key get() = "$root:$agent" }

data class BridgeConvs(val threads: Map<Long, List<BridgeThread>>, val hidden: Set<Long>)

object MsgConv {
    const val FOLD_POINT = "ui.message.card.fold"
    const val INTO_CARD_POINT = "ui.chat.message.fold-into-card"
    const val CHAIN_MAX = 20
    private const val CTX = "ctx:"
    private const val QUIET_MS = 30 * 60_000L
    private fun isCtx(id: String) = id.startsWith(CTX)

    /** 切点 ui.message.card.fold 的 core: 收起时只露最后一段, 展开露全部; 只有一段不给按钮。 */
    fun fold(n: Int, open: Boolean): ConvFold = when {
        n <= 1 -> ConvFold(0, 0, null)
        open -> ConvFold(0, 0, "收起")
        else -> ConvFold(n - 1, n - 1, "展开前面 ${n - 1} 条")
    }

    /** 从 seq 起沿引用链往上走 (含自己), 最多 max 层, 成环或断了就停。 */
    fun chainSeqs(seq: Long, get: (Long) -> ChainMsg?, max: Int = CHAIN_MAX): List<Long> {
        val out = ArrayList<Long>()
        var cur: Long? = seq
        while (cur != null && out.size < max && cur !in out) {
            val m = get(cur) ?: break
            out += cur
            cur = m.replySeq
        }
        return out
    }

    /** 引用即补充: 引用 seq 这条时该 @ 的外接 Agent (链里第一条是它发的或 @ 了它的); 没有为 null。 */
    fun chainAgent(seq: Long, get: (Long) -> ChainMsg?, max: Int = CHAIN_MAX): String? {
        for (s in chainSeqs(seq, get, max)) {
            val m = get(s)!!
            if (isCtx(m.from)) return m.from
            m.mentions.firstOrNull(::isCtx)?.let { return it }
        }
        return null
    }

    /** 根下一串的开合行, 同协议 threadFoldLine: 一条 @ 了几个 Agent 时前面带它的名字。 */
    fun threadFoldLine(toggle: String, name: String, multi: Boolean): String = if (multi) "$name · $toggle" else toggle

    private class Turn(val agent: String, val seqs: MutableList<Long>, var last: Long, var replied: Boolean = false)

    /** 切点 ui.chat.message.fold-into-card 的 core, 规则同协议 bridgeConvs: 根留原位, 补充与回复挂在根下各 Agent 一串。 */
    fun bridgeConvs(list: List<ConvMsg>): BridgeConvs {
        val sorted = list.filterNot { it.deleted }.sortedBy { it.seq }
        val bySeq = sorted.associateBy { it.seq }
        val get = { s: Long -> bySeq[s] }
        val turns = ArrayList<Turn>()
        val cur = HashMap<String, Turn>()
        fun inTurn(t: Turn, seq: Long?) = seq != null && chainSeqs(seq, get).any { it in t.seqs }
        fun find(agent: String, seq: Long?) = turns.lastOrNull { it.agent == agent && inTurn(it, seq) }
        for (m in sorted) {
            if (isCtx(m.from)) {
                val t = if (m.replySeq != null) find(m.from, m.replySeq) else cur[m.from]
                if (t != null && (m.replySeq != null || m.ts - t.last <= QUIET_MS)) {
                    t.seqs += m.seq; t.last = m.ts; t.replied = true
                    cur[m.from] = t
                } else if (m.replySeq != null) cur.remove(m.from)
                continue
            }
            for (id in m.mentions.filter(::isCtx).distinct()) {
                val t = find(id, m.replySeq)
                if (t != null) { t.seqs += m.seq; t.last = m.ts }
                else if (m.mine) { turns += Turn(id, mutableListOf(m.seq), m.ts); cur.remove(id) }
            }
        }
        val replied = turns.filter { it.replied }
        val roots = replied.map { it.seqs.first() }.toSet()
        val threads = LinkedHashMap<Long, List<BridgeThread>>()
        val hidden = HashSet<Long>()
        replied.forEach { t ->
            val root = t.seqs.first()
            val replies = t.seqs.distinct().filter { it !in roots && it !in hidden }.sorted()
            if (replies.isEmpty()) return@forEach
            hidden += replies
            threads[root] = threads[root].orEmpty() + BridgeThread(root, t.agent, replies)
        }
        return BridgeConvs(threads, hidden)
    }
}
