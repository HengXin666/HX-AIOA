package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFace
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.proto.PresenceEntry
import kotlinx.coroutines.launch

// #2340 一件事一张卡 (外观 → 群流 选 card 时, 同 Web onecard/OneCard.tsx 的取数): 锚的投递状态 (rememberDeliveries, 与投递状态行同一份) + 本群 presence -> OneCards.view, 画法在 pages 的 OneCardView
private val CARD_MAX = 420.dp

/**
 * 锚消息下面的那张卡; latest 是每个 Agent 最新一张卡的锚 seq (只有它跟 presence 的此刻状态), onRetry 把那位 Agent 放进输入框再 @;
 * onOpenConv 打开那位 Agent 的完整对话 (同投递状态行点一颗: 临时对话窗口 AgentChatSheet, 嵌它的会话与 "打开完整对话")。
 */
@Composable
internal fun OneCardBelow(channel: String, g: OneCardGroup, latest: Map<String, Long>, typing: List<PresenceEntry>, now: Long, faceOf: (String) -> AgentFace?, onOpenConv: (MentionDelivery) -> Unit, msgOf: (Long) -> com.hengxin.aioa.kit.ChatMsg? = { null }, onRetry: (CardRetry) -> Unit) {
    val deliveries = rememberDeliveries(channel, g.anchor.seq)
    // 重接 (#2415, 同投递状态行 DeliveryLine): 服务端重接并重投这条 @, 新状态随 mention_status 帧回来
    val ctx = androidx.compose.ui.platform.LocalContext.current.applicationContext
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    // 安卓的在线状态里没有 topic 与 work 的时间 (协议有): 卡上时间只按消息算, 议题 在干 不从 presence 推
    val pres = typing.map { OnePresence(it.id, it.name, it.work) }
    val v = OneCards.view(g, deliveries, pres, { latest[it] == g.anchor.seq }, now)
    // 对话里的人用成员头像, Agent 用它解析过的 face
    val face: OneCardFace = { id, name, size ->
        if (com.hengxin.aioa.proto.Ctx.isCtxSource(id) || id.startsWith(com.hengxin.aioa.proto.Mentions.AGENT_PREFIX)) AgentFaceAvatar(id, faceOf(id), size)
        // 人的来源是 user:<uid>, SenderFace 去前缀交给 PersonFace (PersonFace 只收 uid); 系统 / Webhook 来源照它们的图形
        else SenderFace(id, name, size)
    }
    OneCardView(
        v, now, face, onRetry, Modifier.widthIn(max = CARD_MAX).padding(top = 4.dp),
        // 没投递记录的 (Agent 派 Agent 那几位) 按已回复开窗口: 窗口只用 id 找它的会话, 状态行写已回复
        onOpenConv = { l -> onOpenConv(deliveries.firstOrNull { it.id == l.id } ?: MentionDelivery(l.id, l.name, MentionState.REPLIED)) },
        msgOf = msgOf,
        onRelink = { d -> scope.launch { com.hengxin.aioa.ui.ctx.CtxApi(ctx).relink(d.id.removePrefix(com.hengxin.aioa.proto.MentionDeliveries.CTX_PREFIX), channel, g.anchor.seq) } },
    )
}
