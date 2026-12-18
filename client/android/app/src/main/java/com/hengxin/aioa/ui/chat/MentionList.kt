package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.kit.Liuli
import com.hengxin.aioa.kit.overlayGlass
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.proto.MentionGroups

private val LIST_MAX = 280.dp
private val FACE = 32.dp
private const val SUB_LINES = 3

/** 输入 "@" 弹出的选择卡, 分组同 Web (#661): 只列本群, 全体 (无组头), Agent (本群收 @ 的), 群成员; 整张卡是切点 ui.chat.mention.candidates。 */
@Composable
fun MentionList(list: List<MentionTarget>, onPick: (MentionTarget) -> Unit) = Point(MentionGroups.POINT) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(Liuli.radius)
    Column(
        Modifier.padding(horizontal = 10.dp, vertical = 6.dp).fillMaxWidth().overlayGlass(shape).heightIn(max = LIST_MAX).verticalScroll(rememberScrollState()).padding(vertical = 6.dp),
    ) {
        if (list.isEmpty()) Text("没有匹配的人或 Agent", c.textSecondary, 12, Modifier.padding(start = 14.dp, top = 4.dp, bottom = 4.dp))
        MentionGroups.of(list, { it.kind }, { it.token }).forEach { (_, label, items) ->
            label.takeIf { it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12, Modifier.padding(start = 14.dp, top = 8.dp, bottom = 2.dp)) }
            items.forEach { MentionItem(it, onPick) }
        }
    }
}

@Composable
private fun MentionItem(t: MentionTarget, onPick: (MentionTarget) -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 6.dp).clip(RoundedCornerShape(AioaShape.control)).pointerTap { onPick(t) }.padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        when {
            // Agent 只画服务端解析的 face (#711), 与消息, 成员栏同一个
            t.agent -> AgentFaceAvatar(t.sid ?: t.token, t.face, FACE)
            t.token == com.hengxin.aioa.proto.Mentions.ALL -> PlaceAvatar(com.hengxin.aioa.kit.PlaceKind.GROUP, t.token, t.avatar, FACE)
            else -> SenderFace(t.sid, t.label, FACE, avatar = t.avatar)
        }
        // 备注放名字下面, 按段整段换行不截 (#754, 同 Web MentionList): 放名字右边会把 "即时收 @" 这类关键段截掉
        Column(Modifier.weight(1f)) {
            Text(t.label, c.text, 15, weight = FontWeight.Medium)
            if (t.sub.isNotEmpty()) Text(keepWords(t.sub), c.textSecondary, 12, maxLines = SUB_LINES)
        }
    }
}
