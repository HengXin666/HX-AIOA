package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ChatAvatar
import com.hengxin.aioa.kit.ChatContextItem
import com.hengxin.aioa.kit.ChatRail
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.PresenceEntry
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.ui.ChatModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 会话里的 Agent 读数 (布局 v2 S04): 上下文条 (能读什么, 处理到哪, 待处理), 工作轨 (谁在做什么), 点开的可读范围 sheet
private const val THIS_GROUP = "本群"
private const val LIVE_READ = "实时读"
private const val SHEET_MAX = 0.85f
// G1 (Agent 读彼此的消息) 落地前置灰
private const val NO_PEER_READ = "Agent 之间还读不到彼此的消息 (需服务端 G1), 现在不读其他 Agent"

/** 云 Agent 在会话里的身份: 与驻留区, 消息头像同一个 id (来源 id, 没有就 keyId)。 */
internal fun agentWho(a: ChatAgent): Who {
    val sid = a.sourceId ?: a.keyId
    return Who(sid, MentionOps.agentName(a), WhoKind.Agent, colorOf(sid), role = Constants.CLOUD_AGENT)
}

/** 可读范围的短说: "读 本群 + 2 群" / "读 3 群" / "不读消息"。 */
internal fun readsLine(group: String, reads: List<String>): String = when {
    reads.isEmpty() -> "不读消息"
    group in reads -> if (reads.size == 1) "读 $THIS_GROUP" else "读 $THIS_GROUP + ${reads.size - 1} 群"
    else -> "读 ${reads.size} 群"
}

/** 处理游标: skill 版 Agent 有 handled; 长连 Agent 没有游标, 写 "实时读"。 */
internal fun cursorLine(a: ChatAgent): String = a.handled?.let { "处理到 #$it" } ?: LIVE_READ

/** 每个 Agent 一段上下文条; 待处理 = 本机库里游标之后的人发消息条数, tick 变了 (来了新消息) 重算。 */
@Composable
internal fun rememberContextItems(group: String, agents: List<ChatAgent>, tick: Int): List<ChatContextItem> {
    val context = LocalContext.current
    val pending by produceState(emptyMap<String, Int>(), group, agents, tick) {
        value = withContext(Dispatchers.IO) {
            val db = MessageDb.get(context)
            agents.mapNotNull { a -> a.handled?.let { h -> a.keyId to db.humanAfter(group, h, a.handledSet) } }.toMap()
        }
    }
    return agents.map { a -> ChatContextItem(agentWho(a), readsLine(group, a.reads), cursorLine(a), pending[a.keyId] ?: 0) }
}

/**
 * 工作轨: 正在输入的 Agent (光环) 与在听的 Agent; 有归到本会话的运行中任务时写当前步与进度。
 * 云 Agent 还没有步骤 (需 G7), 所以只有 "正在输入…" / "在听"; 什么都没有时不画。
 */
internal fun railOf(agents: List<ChatAgent>, listening: Set<String>, typing: PresenceEntry?, task: TaskSnapshot?): ChatRail? {
    val listeners = agents.filter { it.keyId in listening }
    val typer = agents.firstOrNull { (it.sourceId ?: it.keyId) == typing?.id }
    val shown = (listOfNotNull(typer) + listeners).distinctBy { it.keyId }
    val names = listeners.filter { it.keyId != typer?.keyId }.map(MentionOps::agentName)
    val heard = if (names.isEmpty()) null else "${names.joinToString("、")} 在听"
    val text = when {
        task != null -> listOfNotNull(task.step ?: task.title, heard).joinToString(" · ")
        // 上游此刻在做什么 (#712, 服务端给的 work.live), 同 Web 工作轨 (协议 agentWorkRail)
        typer != null -> listOfNotNull(typing?.work?.let { w -> w.live?.let { "${MentionOps.agentName(typer)}: $it" } ?: "${MentionOps.agentName(typer)} ${CtxWork.LABEL.getValue(CtxWork.WORKING)}" } ?: "${MentionOps.agentName(typer)} 正在输入…", heard).joinToString(" · ")
        heard != null -> heard
        else -> return null
    }
    return ChatRail(shown.map(::agentWho), text, typer?.let { it.sourceId ?: it.keyId }, task?.progress?.toFloat())
}

/**
 * 可读范围 sheet (上下文条点开): 每个 Agent 一段, 逐群开关 (reads, 管理员能改), "可读其他 Agent" (G1 前置灰并写原因),
 * 处理游标, 待处理条数。改了就存 (同 Agent 设置的编辑框)。
 */
@Composable
internal fun ContextSheet(model: ChatModel, group: String, agents: List<ChatAgent>, items: List<ChatContextItem>, canEdit: Boolean, onClose: () -> Unit) {
    val c = Aioa.colors
    val dir = model.groups.directory
    val scope = rememberCoroutineScope()
    val groups = remember { model.groups.rows().map { it.key }.filter { it != MessageDb.MEMO_GROUP } }
    // 本地先改, 服务端失败时提示并退回
    val local = remember { mutableStateMapOf<String, List<String>>() }
    Sheet(onClose) {
        Column(
            Modifier.fillMaxWidth().heightIn(max = (LocalConfiguration.current.screenHeightDp * SHEET_MAX).dp).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("可读范围", c.text, 17, weight = FontWeight.SemiBold)
            agents.forEachIndexed { i, a ->
                val reads = local[a.keyId] ?: a.reads
                val item = items.getOrNull(i)
                SectionTitle(MentionOps.agentName(a))
                KitRowGroup {
                    KitRow("处理游标", lead = { ChatAvatar(agentWho(a), 28.dp) }, end = { Text(cursorLine(a), c.textSecondary, 12) })
                    KitRow("待处理", end = { Text("${item?.pending ?: 0} 条", c.textSecondary, 12) })
                    KitRow("可读其他 Agent", sub = NO_PEER_READ, subLines = 2, end = { FlatSwitch(false, enabled = false) })
                }
                KitRowGroup {
                    groups.forEachIndexed { j, k ->
                        val on = k in reads
                        KitRow(if (k == group) THIS_GROUP else dir.title(k), end = {
                            FlatSwitch(on, enabled = canEdit) { v ->
                                val next = if (v) reads + k else reads - k
                                local[a.keyId] = next
                                scope.launch {
                                    dir.editAgent(group, a.keyId, null, next)?.let { err -> dir.error = err; local.remove(a.keyId) }
                                }
                            }
                        })
                    }
                }
            }
            Paragraph(if (canEdit) "不开本群, Agent 就只能发不能读。" else "只有群主和管理员能改可读范围。", c.textSecondary, 12)
        }
    }
}
