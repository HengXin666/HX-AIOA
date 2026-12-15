package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ChatToolCard
import com.hengxin.aioa.kit.ChatToolState
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.HxUi
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitAgentCard
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitGlow
import com.hengxin.aioa.kit.KitGlowLook
import com.hengxin.aioa.kit.KitGlowTrigger
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardFace
import com.hengxin.aioa.proto.MsgCardFile
import com.hengxin.aioa.proto.MsgCardMedia
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCards

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画在气泡里: 正文, 折叠的操作, 图片与文件, 提示; 与 Web chat/MsgCard.tsx 同排法.
// 带 face 的是回合卡 (#687): 整块画成 KitAgentCard, 排序, 折叠, 状态与小事实都由服务端算好, 这里只读字段.
// 只依赖 kit 与 proto; 正文, 附件与群文件由调用方给 (App 用 MarkdownText, 云 Agent 的 MediaList 与 FileCard), 截图测试直接渲染它
private const val SMALL_SP = 12
// 收起的长正文露约 6 行, 同 Web line-clamp-6
private val FOLD_H = 132.dp
private val WAIT_W = 160.dp
private val WAIT_H = 96.dp
private val ICON = 14.dp

private fun stepState(status: String) = when (status) {
    MsgCards.RUNNING -> ChatToolState.Running
    MsgCards.ERROR -> ChatToolState.Failed
    else -> ChatToolState.Done
}

private fun tone(t: String): KitTone = KitTone.entries.firstOrNull { it.key == t } ?: KitTone.Default

@Composable
private fun Part(p: MsgCardPart, fg: Color, text: @Composable (String) -> Unit, media: @Composable (List<MsgCardMedia>) -> Unit) {
    when (p) {
        is MsgCardPart.Md -> text(p.text)
        is MsgCardPart.Steps -> KitFold(MsgCards.stepsTitle(p.steps), MsgCards.stepsSummary(p.steps)) {
            p.steps.forEach { ChatToolCard(it.name, stepState(it.status), fg, it.summary) }
        }
        is MsgCardPart.Media -> media(p.media)
        is MsgCardPart.Note -> KitNotice(p.text, if (p.danger) KitTone.Danger else KitTone.Primary)
    }
}

@Composable
fun MsgCardView(
    card: MsgCard,
    fg: Color,
    text: @Composable (String) -> Unit,
    media: @Composable (List<MsgCardMedia>) -> Unit,
    modifier: Modifier = Modifier,
    file: @Composable (MsgCardFile) -> Unit = {},
) = Point(MsgCards.POINT) {
    val face = card.face
    if (face != null) {
        TurnCard(card, face, fg, text, media, file, modifier)
    } else {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) { card.parts.forEach { Part(it, fg, text, media) } }
    }
}

/** 服务端标了 fold 的长正文: 收起时露前几行, 下面 展开全文 / 收起。 */
@Composable
private fun FoldText(content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Box(if (open) Modifier else Modifier.heightIn(max = FOLD_H).clipToBounds()) { content() }
        HxButton(if (open) MsgCards.FOLD_CLOSE else MsgCards.FOLD_OPEN, { open = !open }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = if (open) "chevron-up" else "chevron-down")
    }
}

/** 还在取的附件转圈占位, 取不到的只写名字。 */
@Composable
private fun MediaWait(m: MsgCardMedia) {
    val c = Aioa.colors
    Column(
        Modifier.size(WAIT_W, WAIT_H).border(1.dp, c.border, RoundedCornerShape(HxUi.Radius.md)).padding(horizontal = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
    ) {
        if (m.wait) Spinner(16.dp, c.textSecondary)
        Text(m.name ?: if (m.image) "图片" else "文件", c.textSecondary, SMALL_SP)
        Text(if (m.wait) MsgCards.MEDIA_WAIT else MsgCards.MEDIA_GONE, c.textSecondary, SMALL_SP)
    }
}

@Composable
private fun ColumnScope.TurnBody(card: MsgCard, face: MsgCardFace, fg: Color, text: @Composable (String) -> Unit, media: @Composable (List<MsgCardMedia>) -> Unit, file: @Composable (MsgCardFile) -> Unit) {
    val c = Aioa.colors
    card.parts.forEach { p ->
        when {
            p is MsgCardPart.Md && p.fold -> FoldText { text(p.text) }
            p is MsgCardPart.Media -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                p.media.forEach { m ->
                    val f = m.file
                    when {
                        f != null -> file(f)
                        m.url != null -> media(listOf(m))
                        else -> MediaWait(m)
                    }
                }
            }
            else -> Part(p, fg, text, media)
        }
    }
    face.live?.let { live ->
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon("terminal", c.textSecondary, ICON)
            KitGlow(trigger = KitGlowTrigger.Always, look = KitGlowLook.Ink) { Text(live, c.text, SMALL_SP) }
        }
    }
}

/** 回合卡 (#687): 卡头是这回合回的那句与状态词, 正文按网关原始顺序, 进行中时底部一行流光说明, 小事实收尾。 */
@Composable
private fun TurnCard(card: MsgCard, face: MsgCardFace, fg: Color, text: @Composable (String) -> Unit, media: @Composable (List<MsgCardMedia>) -> Unit, file: @Composable (MsgCardFile) -> Unit, modifier: Modifier) =
    KitAgentCard(
        face.title, KitTag(face.label, tone(face.tone), live = face.live != null), modifier, series = face.series,
        facts = face.facts.map { (l, v) -> KitFact(l, v) },
        body = { TurnBody(card, face, fg, text, media, file) },
    )
