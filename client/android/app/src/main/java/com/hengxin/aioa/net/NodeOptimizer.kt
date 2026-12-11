package com.hengxin.aioa.net

import android.content.Context

data class OptimizeResult(val node: String, val delayMs: Int, val probed: Int, val total: Int, val switched: Boolean)

// 测当前节点, 不通才按 NodeChoice 的顺序逐个换; :link 和界面 "立即优选" 都调它
object NodeOptimizer {
    fun run(context: Context): OptimizeResult? {
        if (!ProxyCore.listening()) return null
        val controller = ProxyController(context)
        val nodes = controller.nodes()
        val pick = NodeChoice.pick(controller.current(), nodes, controller::delay) ?: return null
        if (pick.switched && !controller.select(pick.node)) return null
        ProxyStatusStore.save(context, ProxyStatus(pick.node, pick.delayMs, System.currentTimeMillis(), pick.probed))
        return OptimizeResult(pick.node, pick.delayMs, pick.probed, nodes.size, pick.switched)
    }

    // 手动指定节点, 同样记录下来; 之后只有它不通才会被换掉
    fun choose(context: Context, node: NodeInfo): Boolean {
        val ok = ProxyController(context).select(node.name)
        if (ok) ProxyStatusStore.save(context, ProxyStatus(node.name, node.delayMs, System.currentTimeMillis(), 0))
        return ok
    }
}
