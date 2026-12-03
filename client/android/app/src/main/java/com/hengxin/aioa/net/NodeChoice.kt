package com.hengxin.aioa.net

data class NodePick(val node: String, val delayMs: Int, val probed: Int, val switched: Boolean)

// 一次只碰一个上游节点: 机场按碰过的节点汇总在线数, 全节点并发测速会一下子顶满在线上限
object NodeChoice {
    // 一条 QUIC 连接承载全部流量的协议, 换节点时先试
    private val QUIC_TYPES = setOf("hysteria2", "tuic")

    // 当前节点通就留着; 不通才按顺序逐个测, 第一个通的就用, probe 返回 null 表示不通; 同一进程里串行
    @Synchronized
    fun pick(current: String?, nodes: List<NodeInfo>, probe: (String) -> Int?): NodePick? {
        var probed = 0
        if (current != null) {
            probed++
            probe(current)?.let { return NodePick(current, it, probed, switched = false) }
        }
        for (node in order(nodes.filter { it.name != current })) {
            probed++
            val delay = probe(node.name) ?: continue
            return NodePick(node.name, delay, probed, switched = true)
        }
        return null
    }

    private fun order(nodes: List<NodeInfo>): List<NodeInfo> = nodes.sortedWith(
        compareBy({ it.type.lowercase() !in QUIC_TYPES }, { if (it.delayMs > 0) it.delayMs else Int.MAX_VALUE }),
    )
}
