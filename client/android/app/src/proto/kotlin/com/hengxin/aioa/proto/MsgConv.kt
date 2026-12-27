package com.hengxin.aioa.proto

// 内联对话 (#861): 照协议 msg-conv.ts 移植 (convFold, chainAgent, #904 的 chatConvs); 与 Web 读同一份样例 convs.json / order.json (MsgConvTest), 与 Web 读同一份样例 protocol/fixtures/msg-card/convs.json (MsgConvTest)
data class ConvFold(val from: Int, val hidden: Int, val toggle: String?)

// from: 发送者 id (外接 Agent 是 ctx:<令牌>); replySeq: 引用的那条
open class ChainMsg(val from: String, val mentions: List<String> = emptyList(), val replySeq: Long? = null)

// turn: 这条是桥接回合卡 (带 face, #687); ins: 卡时间线上插过的补充的 seq (#805 note.ins)
class ConvMsg(val seq: Long, val ts: Long, val mine: Boolean, from: String, mentions: List<String> = emptyList(), replySeq: Long? = null, val deleted: Boolean = false, val turn: Boolean = false, val ins: List<Long> = emptyList()) : ChainMsg(from, mentions, replySeq)

// 群流里的一个框 (#904): root 是框锚 (框里首条的 seq), replies 是框里的消息, 按 seq
data class BridgeThread(val root: Long, val agent: String, val replies: List<Long>) { val key get() = "$root:$agent" }

// 群流顺序 (#904): roots 是我 @ 桥接 Agent 的那条 -> 各 Agent 回了几条与框的位置
data class RootReply(val agent: String, val anchor: Long, val n: Int)
// asks: 回合卡 -> 收进卡顶的那条 (#28146); moved: 补充 -> 收进的那张回合卡 (#29821)
data class ChatConvs(val threads: Map<Long, List<BridgeThread>>, val hidden: Set<Long>, val roots: Map<Long, List<RootReply>>, val asks: Map<Long, Long> = emptyMap(), val moved: Map<Long, Long> = emptyMap())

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

    /** 根下那一行 (同协议 rootReplyLine): @ 了几个 Agent 时带名字。 */
    fun rootReplyLine(name: String, n: Int, multi: Boolean): String = "${if (multi) "$name " else ""}已回复 $n 条"

    /**
     * 我那条收进回合卡 (#28146, 同协议 turnAsks): 回合卡引用的那条是人发的, 且只 @ 了这一个 Agent 时, 不再单独占一行, 画在卡顶; 多 @ 或还 @ 了人照旧留气泡。
     * 只是画法, 消息照常在 ev 里。返回 卡 -> 那条, 一条只收进最早引用它的那张卡。
     */
    fun turnAsks(list: List<ConvMsg>): Map<Long, Long> {
        val sorted = list.filterNot { it.deleted }.sortedBy { it.seq }
        val bySeq = sorted.associateBy { it.seq }
        val out = LinkedHashMap<Long, Long>()
        val taken = HashSet<Long>()
        for (c in sorted) {
            val r = c.replySeq ?: continue
            if (!c.turn || r in taken) continue
            val a = bySeq[r] ?: continue
            val at = a.mentions.distinct()
            if (a.turn || isCtx(a.from) || at.size != 1 || at[0] != c.from) continue
            out[c.seq] = a.seq
            taken += a.seq
        }
        return out
    }

    /**
     * 补充移进回合卡 (#29821, 同协议 turnMoved, 主人: "用户补充消息直接移入回合卡、不要外面留一份"): 卡时间线上插过的补充只在卡里画, 原位不再留气泡;
     * 卡还没插它时照常留原位。返回 补充 -> 卡, 一条只算最早插它的那张卡。
     */
    fun turnMoved(list: List<ConvMsg>): Map<Long, Long> {
        val sorted = list.filterNot { it.deleted }.sortedBy { it.seq }
        val bySeq = sorted.associateBy { it.seq }
        val out = LinkedHashMap<Long, Long>()
        for (c in sorted) {
            if (!c.turn) continue
            for (s in c.ins) {
                val m = bySeq[s] ?: continue
                if (!m.turn && !isCtx(m.from) && s !in out) out[s] = c.seq
            }
        }
        return out
    }

    /**
     * 群流顺序 (#904, 切点 ui.chat.message.fold-into-card 的 core, 同协议 chatConvs): 主流严格按 seq, 消息不离开自己的时间位置, 折叠只在原地
     * - 桥接云 Agent: 一回合的回复收成框, 锚在首条回复 (threads 的键与 root 都是它), 其余回复只在框里画; 根留原位, 补充没插进卡时也留原位, roots 给 "已回复 N 条"
     * - 非桥接 Agent (CLI 直发): 不进框, 每条在原位是普通消息 (#1056 #1059: 连发套框会画出贴边竖线)
     * - 人: 只 @ 一个 Agent 的那条被它的回合卡引用时收进卡顶 (turnAsks, #28146); 补充插进了回合卡的只在卡里画 (turnMoved, #29821)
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
        val asks = turnAsks(list)
        asks.values.forEach { hidden += it; roots.remove(it) }
        val moved = turnMoved(list)
        moved.keys.forEach { hidden += it; roots.remove(it) }
        return ChatConvs(threads, hidden, roots, asks, moved)
    }
}
