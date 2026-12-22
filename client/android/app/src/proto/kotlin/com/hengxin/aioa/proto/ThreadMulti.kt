package com.hengxin.aioa.proto

// 一条消息 @ 了几个 Agent 时根下的回复 (#877 盲审, 切点 ui.chat.thread.multi): 照协议 thread-multi.ts 移植, 两端都画成一块 (一条竖线), 块内按回复人分小段;
// 收起时每个 Agent 只露最新一条, 块头 "2 个 Agent 回复 · 展开前面 1 条" / "收起"; 只 @ 一个时同 MsgConv.fold。与 Web 读同一份样例 protocol/fixtures/msg-card/thread-multi.json (ThreadMultiTest)
data class ThreadSeg(val agent: String, val seqs: List<Long>)

data class ThreadBlock(val key: String, val line: String?, val toggle: Boolean, val hidden: Int, val segs: List<ThreadSeg>)

object ThreadMulti {
    const val POINT = "ui.chat.thread.multi"
    private const val SEP = " · "

    fun key(root: Long): String = "t:$root"
    fun agentsLine(n: Int): String = "$n 个 Agent 回复"

    /** 切点 ui.chat.thread.multi 的 core, 同协议 threadBlock。 */
    fun block(list: List<BridgeThread>, open: Boolean): ThreadBlock {
        // 非桥接连发框 (fold = false, #1056) 不收起, 没有开合行
        val more = list.sumOf { if (it.fold) maxOf(0, it.replies.size - 1) else 0 }
        val hidden = if (open) 0 else more
        val segs = list.map { ThreadSeg(it.agent, if (open || !it.fold) it.replies else it.replies.takeLast(1)) }
        val fold = if (more == 0) "" else if (open) "收起" else "展开前面 $hidden 条"
        val line = listOf(if (list.size > 1) agentsLine(list.size) else "", fold).filter { it.isNotEmpty() }.joinToString(SEP)
        return ThreadBlock(key(list.firstOrNull()?.root ?: 0), line.ifEmpty { null }, more > 0, hidden, segs)
    }
}
