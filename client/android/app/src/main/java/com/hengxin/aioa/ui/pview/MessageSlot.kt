package com.hengxin.aioa.ui.pview

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PluginViewBody
import com.hengxin.aioa.kit.PvNode
import com.hengxin.hxui.ListGroup

// 插槽 chat.message (#1311, 同 Web pview/MessageSlot.tsx): 每个群取一次, 插件按消息 seq 给锚点段, 宿主画在那条消息下面 (如那条消息生出来的待办);
// 界面写了 refresh.data 的随插件数据变化 (pdata_sync) 由 PluginViews 重取, 不轮询
const val SLOT_CHAT_MESSAGE = "chat.message"
// chat.message 的 ctx.path 写 chat/<群>, 与协议 SLOT_CHAT_PREFIX 一致
const val SLOT_CHAT_PREFIX = "chat/"
private const val PART_MAX_W = 300

fun slotChatPath(channel: String): String = SLOT_CHAT_PREFIX + channel

/** chat.message 插槽的界面按锚点拆开: 消息 seq -> 这条消息下面的节点; 没写 anchor 的顶层节点不画 (同协议 anchoredNodes)。 */
fun anchoredNodes(v: PluginView?): Map<String, List<PvNode>> {
    val out = LinkedHashMap<String, List<PvNode>>()
    for (n in v?.nodes.orEmpty()) {
        val at = (n as? PvNode.Section)?.anchor ?: continue
        out[at] = out[at].orEmpty() + n.nodes
    }
    return out
}

/** 一条消息下面的一块: 哪个挂载 (插件, 界面, 插槽查询), 画哪些节点。 */
data class MessagePart(val key: String, val plugin: String, val view: String, val query: Map<String, String>, val nodes: List<PvNode>)

/** 群里各条消息下面挂的插件内容: seq -> 各挂载的那一块。 */
class MessageParts(private val bySeq: Map<String, List<MessagePart>>) {
    operator fun get(seq: Long): List<MessagePart> = bySeq[seq.toString()].orEmpty()

    companion object {
        val NONE = MessageParts(emptyMap())
    }
}

/** 按挂载拿到的界面拆出每条消息的块; 取失败或没界面的挂载跳过。 */
fun messageParts(mounts: List<SlotMount>, query: Map<String, String>, viewOf: (SlotMount) -> PluginView?): MessageParts {
    val out = LinkedHashMap<String, List<MessagePart>>()
    for (m in mounts) {
        if (m.error != null || m.view.isEmpty()) continue
        for ((at, nodes) in anchoredNodes(viewOf(m))) out[at] = out[at].orEmpty() + MessagePart(m.id, m.plugin, m.view, query, nodes)
    }
    return MessageParts(out)
}

/**
 * 本群的 chat.message 挂载与界面: 批量接口取一次 (插件变了重取), 各界面交给 [PluginViews] (带批量接口的界面作种子),
 * 数据推送帧 (pdata_sync) 到了它重取, 这里跟着重组。
 */
@Composable
fun rememberMessageParts(views: PluginViews, channel: String): MessageParts {
    val ctx = remember(channel) { mapOf(SLOT_CTX_PATH to slotChatPath(channel)) }
    val query = remember(channel) { slotQuery(SLOT_CHAT_MESSAGE, ctx) }
    val mounts = rememberSlot(SLOT_CHAT_MESSAGE, ctx).filter { it.error == null && it.view.isNotEmpty() }
    for (m in mounts) key(m.id) { LaunchedEffect(channel, m.seed) { views.ensure(m.plugin, m.view, query, m.seed) } }
    return messageParts(mounts, query) { m -> views.slots[views.key(m.plugin, m.view, query)]?.view ?: m.seed }
}

/** 一条消息下面挂的插件内容; 自己发的靠右。 */
@Composable
fun MessageSlot(views: PluginViews, parts: List<MessagePart>, mine: Boolean) {
    if (parts.isEmpty()) return
    Box(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        ListGroup(Modifier.widthIn(max = PART_MAX_W.dp)) {
            Column(Modifier.padding(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                parts.forEach { p ->
                    val host = rememberPvHost(views, p.plugin, p.view, p.query)
                    PluginViewBody(PluginView(null, p.nodes), host)
                }
            }
        }
    }
}
