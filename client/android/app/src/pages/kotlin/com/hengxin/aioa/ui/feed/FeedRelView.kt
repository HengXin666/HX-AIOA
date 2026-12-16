package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTagChip
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.proto.FeedBasis
import com.hengxin.aioa.proto.FeedRel
import com.hengxin.aioa.proto.FeedRels

// 关联与依据 (切点 ui.feed.rel 的安卓 core:, #732, 同 Web FeedRel.tsx): 胶囊 "关联 事 · 子域 · 强/弱 · 依据 N" + 一句为什么;
// 点胶囊就地展开依据, 底部 "关联错了" 写反馈信号 (feed.signal.rel), 标了之后胶囊划掉并标出
const val POINT_FEED_REL = "ui.feed.rel"
const val REL_WRONG_HINT = "依据不成立时告诉推送方, 下一轮不再按这条关联"
val REL_WRONG_UNDO = "撤回${FeedRels.WRONG}"
val REL_WRONG_TOAST = "已标${FeedRels.WRONG}, 下一轮不按这条关联"
const val REL_PANEL_TITLE = "为什么说和你有关 · 推送方读了你的项目与反馈"
private val PILL = RoundedCornerShape(50)
private val PANEL = RoundedCornerShape(AioaShape.tag)
private const val STRENGTH_ALPHA = 0.16f
private const val PANEL_ALPHA = 0.06f
private val BASIS_ICON = mapOf("repo" to "file-text", "issue" to "circle-dot", "signal" to "thumbs-up", FeedRels.BASIS_SRC to "external-link")

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FeedRelBlock(rel: FeedRel, wrong: Boolean, open: Boolean, onOpen: (Boolean) -> Unit, modifier: Modifier = Modifier, onWrong: (() -> Unit)? = null) = Point(POINT_FEED_REL) {
    val c = Aioa.colors
    val strong = rel.strong && !wrong
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.clip(PILL).border(1.dp, c.border, PILL).clickable { onOpen(!open) }.padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Icon("target", if (wrong) c.textSecondary else c.accent, 13.dp)
            KText("关联", c.textSecondary, 12)
            androidx.compose.foundation.text.BasicText(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.Medium)) { append(rel.goal) }
                    rel.area?.let { a -> withStyle(SpanStyle(color = c.textSecondary)) { append(" · $a") } }
                },
                Modifier.widthIn(max = 200.dp),
                style = TextStyle(color = c.text, fontSize = 12.sp, textDecoration = if (wrong) TextDecoration.LineThrough else null),
                overflow = TextOverflow.Ellipsis,
                maxLines = 1,
            )
            KText(FeedRels.strength(rel), if (strong) c.success else c.textSecondary, 11, modifier = Modifier.clip(RoundedCornerShape(4.dp)).background((if (strong) c.success else c.textSecondary).copy(alpha = STRENGTH_ALPHA)).padding(horizontal = 4.dp))
            KText(FeedRels.basisLabel(rel), c.textSecondary, 12)
            Icon(if (open) "chevron-up" else "chevron-down", c.textSecondary, 13.dp)
        }
        Row(verticalAlignment = Alignment.Top) {
            if (wrong) {
                KitTagChip(KitTag(FeedRels.WRONG), c.textSecondary)
                Spacer(Modifier.width(6.dp))
            }
            Paragraph(rel.because, if (wrong) c.textSecondary else c.text, 13, maxLines = 3)
        }
        if (open) Column(
            Modifier.fillMaxWidth().clip(PANEL).background(c.accent.copy(alpha = PANEL_ALPHA)).border(1.dp, c.border, PANEL).padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Paragraph(REL_PANEL_TITLE, c.textSecondary, 12)
            rel.basis.forEach { BasisRow(it) }
            if (onWrong != null) Row(Modifier.fillMaxWidth().padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Paragraph(REL_WRONG_HINT, c.textSecondary, 12, modifier = Modifier.weight(1f))
                Row(Modifier.clip(PANEL).clickable(onClick = onWrong).padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (wrong) "undo-2" else "unlink", c.text, 14.dp)
                    Spacer(Modifier.width(4.dp))
                    KText(if (wrong) REL_WRONG_UNDO else FeedRels.WRONG, c.text, 13, weight = FontWeight.Medium)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BasisRow(b: FeedBasis) {
    val c = Aioa.colors
    val uri = LocalUriHandler.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Icon(BASIS_ICON[b.kind] ?: "link", c.textSecondary, 14.dp, Modifier.padding(top = 2.dp))
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                KText(b.label, c.text, 13, weight = FontWeight.Medium, maxLines = 3)
                KitTagChip(KitTag(FeedRels.BASIS_TEXT[b.kind] ?: b.kind), c.textSecondary)
            }
            b.text?.let { t -> Paragraph("\"$t\"", c.textSecondary, 12, maxLines = 3) }
        }
        b.url?.let { u ->
            KText("打开", c.accent, 12, modifier = Modifier.padding(start = 8.dp).clip(PANEL).clickable { uri.openUri(u) }.padding(horizontal = 4.dp, vertical = 2.dp))
        }
    }
}
