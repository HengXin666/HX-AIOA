// HX-UI: Item。琉璃会话列表 (#256): 排法与状态照 qqnt-liuli-theme assets/layout.css .recent-contact-item 与 lists.css (圆角 12, 外边距 0 6, 按下 brand 8%, 未读名字 600 + 左缘主色光条, 免打扰灰胶囊与摘要 0.72, 头像放大 1.06),
// 置顶组照 pin-groups.css (底板 acrylic 28% + brand 9%, 独立标题, 收起剩 8 高); 尺寸照仓库 MetaRow (头像 40, 上下 12, 左右 16, 间距 12, 标题 15, 预览 12)。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** 会话头像直径 (仓库 MetaRow 的 40)。 */
val CONV_AVATAR = META_LEAD
// layout.css: 行圆角 12, 左右外边距 6; 内边距补到 MetaRow 的 16
private val ROW_MARGIN = 6.dp
private val ROW_PAD_H = 10.dp
private val ROW_PAD_V = 12.dp
private val ROW_GAP = 12.dp
private const val TITLE_SP = 15
private const val PREVIEW_SP = 12
private const val TIME_SP = 12
private const val LETTER_SP = 15
// lists.css §3 免打扰摘要 0.72; 未读只靠名字加粗 + 未读数, 不画光条 (用户红线)
private const val MUTED_SUMMARY = 0.72f
// pin-groups.css: 底板 acrylic 28% 叠 brand 9%; 收起时剩 8 高; 时间列左侧 11 的图钉
private const val PIN_SURFACE = 0.28f
private const val PIN_WASH = 0.09f
private val PIN_STUB = 8.dp
private val PIN_ICON = 11.dp

/** 一行会话的数据: 名称, 预览 (已拼好 "发送人: 内容"), 时间, 未读, 免打扰。 */
data class ConvLine(val title: String, val preview: String, val time: String, val unread: Int = 0, val muted: Boolean = false)

/** 在置顶组里的位置: 决定组底板的哪几个角是圆的 (pin-groups.css data-liuli-pin first / last / single)。 */
enum class PinPos { First, Middle, Last, Single }

/** 圆形头像: 有图画图 (裁成圆), 没有写首字 (玻璃圆)。群聊也是圆形。 */
@Composable
fun ConvAvatar(image: ImageBitmap?, letter: String, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = CONV_AVATAR) {
    if (image != null) {
        Image(image, letter, modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
    } else {
        WithLiuli(LiuliRecipes.card, CircleShape) { skin, engine ->
            val c = Aioa.colors
            Box(modifier.size(size).then(if (engine) skin else Modifier.clip(CircleShape).background(c.surfaceAlt)), contentAlignment = Alignment.Center) {
                Text(letter.take(1).uppercase(), Aioa.colors.text, (LETTER_SP * size.value / CONV_AVATAR.value).toInt(), weight = FontWeight.Medium)
            }
        }
    }
}

/** 置顶组底板的颜色 (pin-groups.css --ll-pin-surface + --ll-pin-wash)。 */
@Composable
private fun pinPlate() = Aioa.colors.accent.copy(alpha = PIN_WASH).compositeOver(Aioa.colors.acrylic.copy(alpha = PIN_SURFACE))

private fun DrawScope.plate(pos: PinPos, color: androidx.compose.ui.graphics.Color) {
    val r = CornerRadius(Liuli.radiusRow.toPx())
    val top = if (pos == PinPos.First || pos == PinPos.Single) r else CornerRadius.Zero
    val bottom = if (pos == PinPos.Last || pos == PinPos.Single) r else CornerRadius.Zero
    val inset = ROW_MARGIN.toPx()
    val path = Path().apply { addRoundRect(RoundRect(inset, 0f, size.width - inset, size.height, top, top, bottom, bottom)) }
    drawPath(path, color)
}

/**
 * 会话行: 头像 | 名称 / 预览 | 右列上时间, 下未读数 (与预览行对齐, 绝不和时间同一行)。
 * 行间无线; 按下 = 桌面 hover 态 (brand 8% 底 160ms, 头像放大 1.06 220ms)。pin 给了就画置顶组底板。
 */
@Composable
fun ConvRow(line: ConvLine, lead: @Composable () -> Unit, modifier: Modifier = Modifier, onClick: () -> Unit = {}, onLong: (() -> Unit)? = null, pin: PinPos? = null) {
    var pressed by remember { mutableStateOf(false) }
    val grow by animateFloatAsState(if (pressed) LiuliMotion.AVATAR_SCALE else 1f, liuliSpec(tween(LiuliMotion.DUR_MS, easing = LiuliMotion.ease)), label = "avatar")
    val unread = line.unread > 0
    val plateColor = if (pin != null) pinPlate() else null
    val shape = RoundedCornerShape(Liuli.radiusRow)
    Box(modifier.fillMaxWidth().drawBehind { if (pin != null && plateColor != null) plate(pin, plateColor) }) {
        WithLiuli(LiuliRecipes.row, shape) { skin, _ ->
            val c = Aioa.colors
            val tint = liuliStateTint(pressed, Liuli.HOVER_ALPHA, color = liuliHoverInk())
            Row(
                Modifier.fillMaxWidth().padding(horizontal = ROW_MARGIN).then(skin).clip(shape).background(tint)
                    .pressState({ pressed = it }, onClick, onLong)
                    .heightIn(min = CONV_AVATAR + ROW_PAD_V * 2).padding(horizontal = ROW_PAD_H, vertical = ROW_PAD_V),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(ROW_GAP),
            ) {
                Box(Modifier.graphicsLayer { scaleX = grow; scaleY = grow }) { lead() }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(line.title, c.text, TITLE_SP, weight = if (unread) FontWeight.SemiBold else FontWeight.Medium)
                    Text(line.preview, c.textSecondary.copy(alpha = if (line.muted) MUTED_SUMMARY else 1f), PREVIEW_SP)
                }
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        if (pin != null) Icon("pin", c.textTertiary, PIN_ICON)
                        Text(line.time, c.textTertiary, TIME_SP)
                    }
                    if (unread) LiuliBadge(line.unread, line.muted) else Box(Modifier.height(18.dp))
                }
            }
        }
    }
}

/** 置顶组的标题: "置顶 N" + 右侧箭头 (pin-groups.css .liuli-pin-heading); 收起时下面留 8 高的组底板。 */
@Composable
fun PinFold(count: Int, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    val plateColor = pinPlate()
    val stub by animateFloatAsState(if (open) 0f else 1f, liuliToggle(), label = "stub")
    Column(modifier.fillMaxWidth()) {
        LiuliHeading("置顶 $count", open, onToggle, Modifier.padding(horizontal = ROW_MARGIN * 2 + 6.dp))
        if (stub > 0f) Box(Modifier.fillMaxWidth().height(PIN_STUB * stub).drawBehind { plate(PinPos.Single, plateColor.copy(alpha = plateColor.alpha * stub)) })
    }
}

/** 预览行: 群里写 "发送人: 内容", 单聊与自己的备忘只写内容。 */
fun previewOf(sender: String?, text: String): String = if (sender.isNullOrEmpty()) text else "$sender: $text"

/** 置顶组里第 i 行 (共 n 行) 的位置。 */
fun pinPos(i: Int, n: Int): PinPos = when {
    n == 1 -> PinPos.Single
    i == 0 -> PinPos.First
    i == n - 1 -> PinPos.Last
    else -> PinPos.Middle
}
