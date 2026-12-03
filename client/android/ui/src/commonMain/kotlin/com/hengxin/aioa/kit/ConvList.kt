// HX-UI: Item。琉璃会话列表 (#256): 圆形头像, 名称 + 预览 (发送人: 内容), 右列上时间下未读胶囊; 无分隔线, 按下 = 主色实底圆角块。
// 比例从琉璃视频 f08 / f19 实测 (列表宽 253px: 头像 35.5, 行距 59, 标题 12.6, 预览 11.1, 时间 ~9, 胶囊高 15), 按手机宽 412dp 放大 1.63 倍。
// 颜色与状态照 qqnt-liuli-theme assets/lists.css (选中块圆角 12, 未读名字加粗 + 左缘主色竖条, 免打扰灰胶囊, 摘要淡到 0.72) 与 details.css (未读胶囊主色底)。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** 会话头像直径 (视频 0.140 x 列表宽)。 */
val CONV_AVATAR = 58.dp
private val CONV_ROW = 96.dp
private val CONV_START = 20.dp
private val CONV_GAP = 16.dp
private val CONV_END = 16.dp
private val PILL_H = 24.dp
private val PRESS_INSET_H = 8.dp
private val PRESS_INSET_V = 2.dp
private val UNREAD_BAR_W = 3.dp
private val UNREAD_BAR_H = 36.dp
private const val TITLE_SP = 20
private const val PREVIEW_SP = 18
private const val TIME_SP = 14
private const val PILL_SP = 14
private const val MUTED_SUMMARY = 0.72f
private const val MUTED_PILL = 0.16f
private const val TIME_FADE = 0.8f
private const val LETTER_SP = 22
private const val PILL_MAX = 99
private val FOLD_H = 40.dp
private const val FOLD_SP = 14
private const val FOLD_TURN = 90f

/** 一行会话的数据: 名称, 预览 (已拼好 "发送人: 内容"), 时间, 未读, 免打扰。 */
data class ConvLine(val title: String, val preview: String, val time: String, val unread: Int = 0, val muted: Boolean = false)

/** 圆形头像: 有图画图 (裁成圆), 没有写首字 (玻璃圆)。群聊也是圆形。 */
@Composable
fun ConvAvatar(image: ImageBitmap?, letter: String, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = CONV_AVATAR) {
    if (image != null) {
        Image(image, letter, modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
    } else {
        Box(modifier.size(size).liuli(CircleShape), contentAlignment = Alignment.Center) {
            Text(letter.take(1).uppercase(), Aioa.colors.text, (LETTER_SP * size.value / CONV_AVATAR.value).toInt(), weight = FontWeight.Medium)
        }
    }
}

/**
 * 会话行: 头像 | 名称 (大) / 预览 (小) | 右列上时间, 下未读胶囊 (与预览行对齐, 绝不和时间同一行)。
 * 行间无线; 按下时铺主色实底圆角块, 字换成主色上的字色。
 */
@Composable
fun ConvRow(line: ConvLine, lead: @Composable () -> Unit, modifier: Modifier = Modifier, onClick: () -> Unit = {}, onLong: (() -> Unit)? = null) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val k by animateFloatAsState(if (pressed) 1f else 0f, tween(AioaMotion.PRESS_MS, easing = AioaMotion.standard), label = "press")
    val unread = line.unread > 0
    val lit = unread && !line.muted
    val ink = lerp(c.text, c.onAccent, k)
    val soft = lerp(c.textSecondary, c.onAccent, k)
    Row(
        modifier.fillMaxWidth().heightIn(min = CONV_ROW)
            .drawBehind {
                val r = Liuli.radiusRow.toPx()
                if (k > 0f) {
                    val x = PRESS_INSET_H.toPx()
                    val y = PRESS_INSET_V.toPx()
                    drawRoundRect(c.accent.copy(alpha = k), Offset(x, y), Size(size.width - x * 2, size.height - y * 2), CornerRadius(r, r))
                }
                if (lit && k < 1f) {
                    val h = UNREAD_BAR_H.toPx()
                    drawRoundRect(c.accent.copy(alpha = 1f - k), Offset(0f, (size.height - h) / 2), Size(UNREAD_BAR_W.toPx(), h), CornerRadius(UNREAD_BAR_W.toPx(), UNREAD_BAR_W.toPx()))
                }
            }
            .pointerInput(onClick, onLong) {
                detectTapGestures(onPress = { pressed = true; tryAwaitRelease(); pressed = false }, onTap = { onClick() }, onLongPress = onLong?.let { l -> { _: Offset -> l() } })
            }
            .padding(start = CONV_START, end = CONV_END),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(CONV_GAP),
    ) {
        lead()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(line.title, ink, TITLE_SP, Modifier.weight(1f), weight = if (unread) FontWeight.SemiBold else FontWeight.Medium)
                if (line.time.isNotEmpty()) Text(line.time, soft.copy(alpha = TIME_FADE), TIME_SP)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(line.preview, soft.copy(alpha = if (line.muted) MUTED_SUMMARY else 1f), PREVIEW_SP, Modifier.weight(1f))
                if (unread) UnreadPill(line.unread, line.muted, k)
            }
        }
    }
}

/** 未读胶囊: 主色底 + 主色上的字; 免打扰是正文色 16% 的灰胶囊。按下时反色 (lists.css 选中徽标)。 */
@Composable
fun UnreadPill(n: Int, muted: Boolean, pressed: Float = 0f) {
    val c = Aioa.colors
    val bg = if (muted) c.text.copy(alpha = MUTED_PILL) else lerp(c.accent, c.onAccent, pressed)
    val fg = if (muted) c.textSecondary else lerp(c.onAccent, c.accent, pressed)
    Box(Modifier.height(PILL_H).widthIn(min = PILL_H).clip(CircleShape).background(bg).padding(horizontal = 7.dp), contentAlignment = Alignment.Center) {
        Text(if (n > PILL_MAX) "$PILL_MAX+" else "$n", fg, PILL_SP, weight = FontWeight.Medium)
    }
}

/** 置顶组的折叠头: "置顶 N ›", 展开时箭头转下。 */
@Composable
fun PinFold(count: Int, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val turn by animateFloatAsState(if (open) FOLD_TURN else 0f, tween(AioaMotion.STATE_MS, easing = AioaMotion.standard), label = "fold")
    Row(
        modifier.fillMaxWidth().height(FOLD_H).pointerTap(onToggle).padding(start = CONV_START, end = CONV_END),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("置顶 $count", c.textSecondary, FOLD_SP, weight = FontWeight.Medium)
        Icon("chevron-right", c.textSecondary, 16.dp, Modifier.rotate(turn))
    }
}

/** 预览行: 群里写 "发送人: 内容", 单聊与自己的备忘只写内容。 */
fun previewOf(sender: String?, text: String): String = if (sender.isNullOrEmpty()) text else "$sender: $text"

