package com.hengxin.aioa.proto

// 内联对话 (#861): 照协议 msg-conv.ts 移植 (convFold, chainAgent, bridgeConvs, #904 的 chatConvs); chatConvs 与 Web 读同一份样例 order.json (MsgConvTest), 与 Web 读同一份样例 protocol/fixtures/msg-card/convs.json (MsgConvTest)
data class ConvFold(val from: Int, val hidden: Int, val toggle: String?)

// from: 发送者 id (外接 Agent 是 ctx:<令牌>); replySeq: 引用的那条
open class ChainMsg(val from: String, val mentions: List<String> = emptyList(), val replySeq: Long? = null)

class ConvMsg(val seq: Long, val ts: Long, val mine: Boolean, from: String, mentions: List<String> = emptyList(), replySeq: Long? = null, val deleted: Boolean = false) : ChainMsg(from, mentions, replySeq)

// 根下的一串: root 是我 @ 它的那条 (留在原位), replies 是补充与它的回复, 按 seq
data class BridgeThread(val root: Long, val agent: String, val replies: List<Long>) { val key get() = "$root:$agent" }

data class BridgeConvs(val threads: Map<Long, List<BridgeThread>>, val hidden: Set<Long>)

// 群流顺序 (#904): roots 是我 @ 桥接 Agent 的那条 -> 各 Agent 回了几条与框的位置
data class RootReply(val agent: String, val anchor: Long, val n: Int)
data class ChatConvs(val threads: Map<Long, List<BridgeThread>>, val hidden: Set<Long>, val roots: Map<Long, List<RootReply>>)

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

    private class Turns(val sorted: List<ConvMsg>, val get: (Long) -> ConvMsg?, val turns: List<Turn>)

    /** 认回合 (同协议 turnsOf): 我 @ 某个 Agent 开一回合, 引用链落在回合里的补充与它的回复并进来; 只认 isAgent 判为 Agent 的发送者。 */
    private fun turnsOf(list: List<ConvMsg>, isAgent: (String) -> Boolean): Turns {
        val sorted = list.filterNot { it.deleted }.sortedBy { it.seq }
        val bySeq = sorted.associateBy { it.seq }
        val get = { s: Long -> bySeq[s] }
        val turns = ArrayList<Turn>()
        val cur = HashMap<String, Turn>()
        fun inTurn(t: Turn, seq: Long?) = seq != null && chainSeqs(seq, get).any { it in t.seqs }
        fun find(agent: String, seq: Long?) = turns.lastOrNull { it.agent == agent && inTurn(it, seq) }
        for (m in sorted) {
            if (isAgent(m.from)) {
                val t = if (m.replySeq != null) find(m.from, m.replySeq) else cur[m.from]
                if (t != null && (m.replySeq != null || m.ts - t.last <= QUIET_MS)) {
                    t.seqs += m.seq; t.last = m.ts; t.replied = true
                    cur[m.from] = t
                } else if (m.replySeq != null) cur.remove(m.from)
                continue
            }
            for (id in m.mentions.filter(isAgent).distinct()) {
                val t = find(id, m.replySeq)
                if (t != null) { t.seqs += m.seq; t.last = m.ts }
                else if (m.mine) { turns += Turn(id, mutableListOf(m.seq), m.ts); cur.remove(id) }
            }
        }
        return Turns(sorted, get, turns)
    }

    /** 旧规则 (#861, 同协议 bridgeConvs): 根留原位, 补充与回复挂在根下; 群流已改用 chatConvs (#904), 只留给样例 convs.json 对照, 第三切片一起删。 */
    fun bridgeConvs(list: List<ConvMsg>): BridgeConvs {
        val turns = turnsOf(list, ::isCtx).turns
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

    /** 根下那一行 (同协议 rootReplyLine): @ 了几个 Agent 时带名字。 */
    fun rootReplyLine(name: String, n: Int, multi: Boolean): String = "${if (multi) "$name " else ""}已回复 $n 条"

    /**
     * 群流顺序 (#904, 切点 ui.chat.message.fold-into-card 的 core, 同协议 chatConvs): 主流严格按 seq, 消息不离开自己的时间位置, 折叠只在原地
     * - 桥接云 Agent: 一回合的回复收成框, 锚在首条回复 (threads 的键与 root 都是它), 其余回复只在框里画; 根与补充留原位, roots 给 "已回复 N 条"
     * - 非桥接 Agent: 原地连发 (中间没别人, 间隔不超过 30 分钟) 两条以上合成框, 锚在第一条
     */
    fun chatConvs(list: List<ConvMsg>, isBridge: (String) -> Boolean): ChatConvs {
        val bridged = { id: String -> isCtx(id) && isBridge(id) }
        val t = turnsOf(list, bridged)
        val threads = LinkedHashMap<Long, List<BridgeThread>>()
        val hidden = HashSet<Long>()
        val roots = LinkedHashMap<Long, List<RootReply>>()
        val taken = HashSet<Long>()
        t.turns.filter { it.replied }.forEach { turn ->
            val root = turn.seqs.first()
            val replies = turn.seqs.distinct().filter { it != root && t.get(it)?.from == turn.agent && it !in taken }.sorted()
            if (replies.isEmpty()) return@forEach
            val anchor = replies.first()
            taken += replies
            hidden += replies.drop(1)
            threads[anchor] = threads[anchor].orEmpty() + BridgeThread(anchor, turn.agent, replies)
            roots[root] = roots[root].orEmpty() + RootReply(turn.agent, anchor, replies.size)
        }
        val run = ArrayList<ConvMsg>()
        fun flush() {
            if (run.size > 1) {
                val anchor = run.first().seq
                threads[anchor] = listOf(BridgeThread(anchor, run.first().from, run.map { it.seq }))
                run.drop(1).forEach { hidden += it.seq }
            }
            run.clear()
        }
        for (m in t.sorted) {
            if (m.seq in taken) { flush(); continue }
            val prev = run.lastOrNull()
            if (prev != null && (m.from != prev.from || m.ts - prev.ts > QUIET_MS)) flush()
            if (isCtx(m.from) && !bridged(m.from)) run += m else flush()
        }
        flush()
        return ChatConvs(threads, hidden, roots)
    }
}
