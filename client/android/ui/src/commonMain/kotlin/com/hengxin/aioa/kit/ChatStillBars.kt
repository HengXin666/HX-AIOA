// HX-UI: 无对应件。群聊静排法 (#2567, 新稿 v5) 的顶栏与输入胶囊: 尺寸同 HX-UI-KT 0.7.1 的 HxConversationHeader / HxComposer, 另接聊天室要的角标, 入口, 芯片, @ 与停止
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.*

// 新稿 v5 页头: 左右 8, 上 2 下 6, 44 圆钮不带底, 标题 16 半粗, 副行 12 第三档字, 两行间 4
private val HEAD_KEY = 44.dp
private const val TITLE_SP = 16f
private const val SUB_SP = 12f
// 输入胶囊: 左右 16, 高 56 圆角 28, 里面左右 6; 钮 44, 发送 36; 字 15
internal val PILL_SIDE = 16.dp
// 胶囊离底: 新稿 30 里让出手势条 22 (由窗口边衬给), 这里只留 8
internal val PILL_BOTTOM = 8.dp
private val PILL_MIN = 56.dp
private val PILL_RADIUS = 28.dp
private val SEND = 36.dp
private const val FIELD_SP = 15f
private const val PLUS_TURN = 45f

private fun line(color: androidx.compose.ui.graphics.Color, sp: Float, weight: FontWeight = FontWeight.Normal) =
    TextStyle(color = color, fontSize = sp.sp, lineHeight = (sp * 1.25f).sp, fontWeight = weight)

/** 44 圆钮: 图标用第一档字色, 不带底 (同 HxConversationHeader)。 */
@Composable
private fun HeadKey(label: String, onClick: () -> Unit, icon: @Composable () -> Unit) =
    Box(Modifier.size(HEAD_KEY).clip(CircleShape).semantics { role = Role.Button; contentDescription = label; onClick { onClick(); true } }.kitClickable(scale = HxMotion.ICON_SCALE, onClick = onClick), contentAlignment = Alignment.Center) { icon() }

/**
 * 静排法的顶栏: 返回 (多选时 ✕, 旁边别处未读数), 居中标题与一行灰字副标题 (副行前可放仓库胶囊), 右侧会话级入口与 ⋯。
 * 标题按整行居中: 两侧取较宽的一边对称让出。不写人数, 副标题有人在输入时用第二档字 (朱色只给发送键)。
 */
@Composable
internal fun StillHeader(title: String, sub: String, live: Boolean, onBack: () -> Unit, onMore: () -> Unit, badge: Int, back: String, onTitle: (() -> Unit)?, subLead: (@Composable () -> Unit)?, actions: @Composable RowScope.() -> Unit) {
    val k = messageInk()
    val font = LocalFonts.current.text
    Layout(
        {
            Row(verticalAlignment = Alignment.CenterVertically) {
                HeadKey(if (back == "x") "退出多选" else "返回", onBack) {
                    if (back == "x") MessageIcon(MessageGlyph.Cross, k.ink, 22.dp, 1.7f) else MessageIcon(MessageGlyph.Back, k.ink, 22.dp, 1.7f)
                }
                if (badge > 0) CountChip(badge)
            }
            Column(
                (if (onTitle != null) Modifier.pointerTap(onTitle) else Modifier).padding(horizontal = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(1.dp),
            ) {
                BasicText(title, style = line(k.ink, TITLE_SP, FontWeight.SemiBold).copy(fontFamily = font, textAlign = TextAlign.Center), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (sub.isNotEmpty() || subLead != null) Row(verticalAlignment = Alignment.CenterVertically) {
                    if (subLead != null) { subLead(); Spacer(Modifier.width(6.dp)) }
                    AnimatedContent(sub to live, Modifier.weight(1f, fill = false), transitionSpec = { kitSwap() }, label = "sub") { (s, l) ->
                        BasicText(s, style = line(if (l) k.ink2 else k.ink3, SUB_SP).copy(fontFamily = font, textAlign = TextAlign.Center), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                actions()
                HeadKey("会话设置", onMore) { MessageIcon(MessageGlyph.More, k.ink, 22.dp, 1.6f) }
            }
        },
        Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 2.dp, bottom = 6.dp),
    ) { ms, c ->
        val free = c.copy(minWidth = 0, minHeight = 0)
        val lead = ms[0].measure(free)
        val trail = ms[2].measure(free)
        val side = maxOf(lead.width, trail.width)
        val mid = ms[1].measure(free.copy(maxWidth = (c.maxWidth - 2 * side).coerceAtLeast(0)))
        val h = maxOf(lead.height, trail.height, mid.height)
        layout(c.maxWidth, h) {
            lead.place(0, (h - lead.height) / 2)
            mid.place((c.maxWidth - mid.width) / 2, (h - mid.height) / 2)
            trail.place(c.maxWidth - trail.width, (h - trail.height) / 2)
        }
    }
}

/**
 * 静排法的输入胶囊 (新稿 v5): 56 高玻璃胶囊 (库的 floatGlass), 左 + (展开时转 45 度) 与 @, 中间输入 (小灰占位字), 右发送键:
 * 有字时朱色实心圆 + 上箭头 (这一屏唯一的朱色), 空时灰箭头不可点; 有回复在跑且没字时是停止钮。芯片与说明在输入行上方, 胶囊随之长高。
 */
@Composable
internal fun StillComposerCard(
    field: TextFieldValue,
    onField: (TextFieldValue) -> Unit,
    placeholder: String,
    onSend: () -> Unit,
    running: Boolean,
    onStop: () -> Unit,
    plusOpen: Boolean,
    onPlus: () -> Unit,
    onMention: (() -> Unit)?,
    chips: @Composable () -> Unit,
    marked: VisualTransformation,
) {
    val k = messageInk()
    val font = LocalFonts.current.text
    Column(Modifier.fillMaxWidth().floatGlass(RoundedCornerShape(PILL_RADIUS))) {
        chips()
        Row(Modifier.fillMaxWidth().heightIn(min = PILL_MIN).padding(horizontal = 6.dp), verticalAlignment = Alignment.Bottom) {
            val pad = (PILL_MIN - HEAD_KEY) / 2
            val turn by animateFloatAsState(if (plusOpen) PLUS_TURN else 0f, HxMotion.snappy(), label = "plus")
            Row(Modifier.padding(vertical = pad)) {
                HeadKey("更多", onPlus) { MessageIcon(MessageGlyph.Plus, k.ink2, 22.dp, 1.7f, Modifier.graphicsLayer { rotationZ = turn }) }
                onMention?.let { m -> HeadKey("提及", m) { Icon("at-sign", k.ink2, 20.dp) } }
            }
            Box(Modifier.weight(1f).padding(start = 4.dp, end = 4.dp, top = 17.dp, bottom = 17.dp)) {
                val style = TextStyle(color = k.ink, fontSize = FIELD_SP.sp, lineHeight = (FIELD_SP * 1.45f).sp, fontFamily = font)
                if (field.text.isEmpty()) BasicText(placeholder, style = style.copy(color = k.ink3), maxLines = 1, overflow = TextOverflow.Ellipsis)
                BasicTextField(field, onField, Modifier.fillMaxWidth(), maxLines = 6, textStyle = style, cursorBrush = SolidColor(k.ink), visualTransformation = marked)
            }
            val stop = field.text.isBlank() && running
            val ready = field.text.isNotBlank()
            AnimatedContent(stop to ready, Modifier.padding(vertical = pad), transitionSpec = { kitSwap() }, label = "send") { (s, r) ->
                Box(Modifier.size(HEAD_KEY), contentAlignment = Alignment.Center) {
                    when {
                        s -> Box(Modifier.size(SEND).clip(CircleShape).background(k.fill).semantics { role = Role.Button; contentDescription = "停止"; onClick { onStop(); true } }.kitClickable(scale = HxMotion.ICON_SCALE, onClick = onStop), contentAlignment = Alignment.Center) {
                            Box(Modifier.size(10.dp).clip(RoundedCornerShape(2.dp)).background(k.ink))
                        }
                        r -> Box(Modifier.size(SEND).clip(CircleShape).background(Aioa.colors.accent).semantics { role = Role.Button; contentDescription = "发送"; onClick { onSend(); true } }.kitClickable(scale = HxMotion.ICON_SCALE, onClick = onSend), contentAlignment = Alignment.Center) {
                            MessageIcon(MessageGlyph.ArrowUp, Aioa.colors.onAccent, 20.dp, 2f)
                        }
                        else -> MessageIcon(MessageGlyph.ArrowUp, k.ink3, 20.dp, 1.8f)
                    }
                }
            }
        }
    }
}
