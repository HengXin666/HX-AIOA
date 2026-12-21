package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.kit.Text as KitText
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.ui.ctx.CtxApi

/** 结议题时议题里的 Agent (#881, 同 Web CloseAgents): 回到群里 (同一令牌与额度, 范围放宽到群) 或一起删除。 */
object TopicRelease {
    const val ROOM = "room"
    const val REVOKE = "revoke"
    val LABEL = mapOf(ROOM to "回到群里", REVOKE to "一起删除")
    const val HINT = "回到群里: 同一个 Agent 与额度, 能读整个群, 下次在群里 @ 它时重新说明场景; 一起删除: 吊销它。"
    private const val MENTION_PREFIX = "ctx:"
    private const val ROLE_OWNER = "owner"

    /** 我能替它选的: 我接入的, 或我是群主。 */
    fun releasable(bots: List<CtxChatBot>, topic: Long, role: String?): List<CtxChatBot> =
        bots.filter { it.topic == topic && (role == ROLE_OWNER || it.issuer.id == Me.uid) }

    /** 结完议题后逐个处理; 失败的提示原因, 不影响别的。 */
    suspend fun releaseAll(api: CtxApi, agents: List<CtxChatBot>, picks: Map<String, String>) {
        for (b in agents) {
            api.release(b.id.removePrefix(MENTION_PREFIX), picks[b.id] ?: ROOM).onFailure { kitToast("${b.name}: ${it.message}", error = true) }
        }
    }
}

/** 结议题对话框里的 Agent 行: 名字与两个按钮, 默认回到群里。 */
@Composable
fun ColumnScope.TopicReleaseRows(agents: List<CtxChatBot>, picks: SnapshotStateMap<String, String>) {
    if (agents.isEmpty()) return
    val c = Aioa.colors
    KitText("议题里的 Agent: ${TopicRelease.HINT}", c.textSecondary, 12, maxLines = 4)
    for (b in agents) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            KitText(b.name, c.text, 14, Modifier.weight(1f))
            for (a in listOf(TopicRelease.ROOM, TopicRelease.REVOKE)) {
                val on = (picks[b.id] ?: TopicRelease.ROOM) == a
                val v = when { !on -> HxButtonVariant.Ghost; a == TopicRelease.REVOKE -> HxButtonVariant.Destructive; else -> HxButtonVariant.Secondary }
                HxButton(TopicRelease.LABEL.getValue(a), { picks[b.id] = a }, variant = v, size = HxButtonSize.Sm)
            }
        }
    }
}
