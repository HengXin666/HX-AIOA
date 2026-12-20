package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.ChatToolCard
import com.hengxin.aioa.kit.ChatToolState
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardMedia
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCardSeg
import com.hengxin.aioa.proto.MsgCards

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画在气泡里: 正文, 折叠的操作, 图片与文件, 提示; 与 Web chat/MsgCard.tsx 同排法.
// 只依赖 kit 与 proto; 正文与附件由调用方给 (App 用 MarkdownText 与云 Agent 的 MediaList), 截图测试直接渲染它
private fun stepState(status: String) = when (status) {
    MsgCards.RUNNING -> ChatToolState.Running
    MsgCards.ERROR -> ChatToolState.Failed
    else -> ChatToolState.Done
}

@Composable
fun MsgCardView(
    card: MsgCard,
    fg: Color,
    text: @Composable (String) -> Unit,
    media: @Composable (List<MsgCardMedia>) -> Unit,
    modifier: Modifier = Modifier,
    // 分段卡片 (#861) 每段的头像与时间, 由调用方画 (我那段是账号头像, Agent 段是品牌)
    segAvatar: @Composable (MsgCardSeg) -> Unit = {},
    segTime: (Long) -> String? = { null },
) = Point(MsgCards.POINT) {
    if (card.segs.isNotEmpty()) {
        ConvView(card.segs.map { g -> ConvSeg(g.id, g.who ?: if (g.user) "我" else "Agent", g.at?.let(segTime), g.user, { segAvatar(g) }) { Parts(g.parts, fg, text, media) } }, fg, modifier)
    } else {
        Parts(card.parts, fg, text, media, modifier)
    }
}

@Composable
private fun Parts(parts: List<MsgCardPart>, fg: Color, text: @Composable (String) -> Unit, media: @Composable (List<MsgCardMedia>) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        parts.forEach { p ->
            when (p) {
                is MsgCardPart.Md -> text(p.text)
                is MsgCardPart.Steps -> KitFold(MsgCards.stepsTitle(p.steps), MsgCards.stepsSummary(p.steps)) {
                    p.steps.forEach { ChatToolCard(it.name, stepState(it.status), fg, it.summary) }
                }
                is MsgCardPart.Media -> media(p.media)
                is MsgCardPart.Note -> KitNotice(p.text, if (p.danger) KitTone.Danger else KitTone.Primary)
            }
        }
    }
}
