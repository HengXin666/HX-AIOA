package com.hengxin.aioa.ui.cloudagent

import com.hengxin.hxui.chartPalette
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import com.hengxin.aioa.kit.builtinPainter
import com.hengxin.aioa.kit.mascotPainter
import com.hengxin.aioa.proto.AvatarModel
import com.hengxin.aioa.proto.AvatarShown
import com.hengxin.hxui.Aioa

// 账号头像 (#187, 对照 Web Avatar.tsx): 状态叠在图上: 工作中是动图 (外圈彩色光环转, 人物轻晃, 右上三点跳), 出错红点, 离线变灰。
// 头像统一 (#2123): 画哪张只看服务端下发的 (账号列表项 face, 或 avatar-state 里 acct:<网关>/<账号> 那行的 shown), 本机不再存看板娘序号 (老键由 CaLocalFaces 报一次后删掉);
// 老服务端什么都没下发时才按账号 id 画看板娘 (过渡一个版本)。
enum class AvatarMood { Idle, Working, Error, Offline }

private const val OFFLINE_ALPHA = 0.5f
private const val BADGE_RATIO = 0.28f
private const val RING_MS = 2600
private const val BOB_MS = 950
private const val DOT_MS = 550
private const val BOB_DEG = 4f
private const val BOB_LIFT = 0.06f
private const val DOTS_MIN_DP = 36
// 工作中的颜色: 调色板主色 (主题没选彩色时是 HX-UI info 蓝), 转圈的环按调色板 蓝 / 品红 / 琥珀 / 青 渐变
internal val workingTint: Color
    @Composable get() = chartPalette().primary

@Composable
private fun ringColors(): List<Color> = chartPalette().let { p -> listOf(p.primary, p.accent, p.amber, p.teal, p.primary) }

/** 一个转圈的小环 (工作中)。 */
@Composable
internal fun Spinner(size: Dp, color: Color = workingTint) {
    val t = rememberInfiniteTransition(label = "spin")
    val deg by t.animateFloat(0f, 360f, infiniteRepeatable(tween(900, easing = LinearEasing)), label = "deg")
    Box(Modifier.size(size).rotate(deg).border(2.dp, Brush.sweepGradient(listOf(Color.Transparent, color)), CircleShape))
}

/** 一张头像图 (圆形), 状态叠在上面。 */
@Composable
internal fun AvatarImage(painter: Painter, size: Dp, mood: AvatarMood = AvatarMood.Idle, selected: Boolean = false) {
    val c = Aioa.colors
    val ring = when {
        selected -> Modifier.border(2.dp, c.accent, CircleShape)
        else -> Modifier.border(1.dp, c.border, CircleShape)
    }
    val gray = if (mood == AvatarMood.Offline) ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) }) else null
    val working = mood == AvatarMood.Working
    val t = rememberInfiniteTransition(label = "avatar")
    val spin by t.animateFloat(0f, 360f, infiniteRepeatable(tween(RING_MS, easing = LinearEasing)), label = "ring")
    val bob by t.animateFloat(-1f, 1f, infiniteRepeatable(tween(BOB_MS), RepeatMode.Reverse), label = "bob")
    Box(Modifier.size(size)) {
        if (working) Box(Modifier.size(size).rotate(spin).border(3.dp, Brush.sweepGradient(ringColors()), CircleShape))
        Image(
            painter, null,
            Modifier.size(size).graphicsLayer {
                if (working) {
                    rotationZ = bob * BOB_DEG
                    translationY = -kotlin.math.abs(bob) * size.toPx() * BOB_LIFT
                }
            }.padding(if (working) 3.dp else 0.dp).clip(CircleShape).background(c.surfaceAlt).then(ring).alpha(if (mood == AvatarMood.Offline) OFFLINE_ALPHA else 1f),
            contentScale = ContentScale.Crop, colorFilter = gray,
        )
        if (working && size >= DOTS_MIN_DP.dp) Row(
            Modifier.align(Alignment.TopEnd).offset(x = 4.dp, y = (-2).dp).clip(CircleShape).background(workingTint).border(2.dp, c.background, CircleShape).padding(horizontal = 5.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            repeat(3) { i ->
                val y by t.animateFloat(0f, 1f, infiniteRepeatable(tween(DOT_MS, delayMillis = i * 150), RepeatMode.Reverse), label = "dot$i")
                Box(Modifier.offset(y = (-2 * y).dp).size(3.dp).alpha(0.5f + y / 2).clip(CircleShape).background(Color.White))
            }
        }
        val dot = when (mood) {
            AvatarMood.Error -> c.danger
            else -> null
        }
        if (dot != null) Box(
            Modifier.align(Alignment.BottomEnd).size(size * BADGE_RATIO).clip(CircleShape).background(c.background),
            contentAlignment = Alignment.Center,
        ) { Box(Modifier.size(size * BADGE_RATIO - 3.dp).clip(CircleShape).background(dot)) }
    }
}

/** 账号头像在哪个网关下 (#2123 holder acct:<网关>/<账号>): 云 Agent 页按当前网关给。 */
internal val LocalCaGateway = compositionLocalOf { "" }

/** 这个账号画哪张: 列表项带的 face > avatar-state 里这个账号那行; 都没有 (老服务端) 为 null。 */
@Composable
internal fun rememberAccountShown(gateway: String, accountId: String, face: AvatarShown? = null): AvatarShown? =
    face ?: com.hengxin.aioa.ui.settings.AvatarStore.rememberShown(AvatarModel.acct(gateway, accountId))

/** 下发的那张的画笔: 图 (下好之前与老服务端都按账号 id 画看板娘), 内置图; 空 ({}) 交回看板娘兜底。 */
@Composable
internal fun accountPainter(accountId: String, shown: AvatarShown?): Painter {
    val bmp = com.hengxin.aioa.ui.chat.rememberAvatarBitmap((shown as? AvatarShown.Img)?.id)
    val builtin = (shown as? AvatarShown.Builtin)?.let { builtinPainter(it.item) }
    return bmp?.let { remember(it) { BitmapPainter(it) } } ?: builtin ?: mascotPainter(avatarIndex(accountId))
}

/** 账号头像: 画服务端下发的那张 (#2123), 状态叠在上面。 */
@Composable
internal fun AccountAvatar(accountId: String, size: Dp, mood: AvatarMood = AvatarMood.Idle, face: AvatarShown? = null) {
    AvatarImage(accountPainter(accountId, rememberAccountShown(LocalCaGateway.current, accountId, face)), size, mood)
}

internal fun moodOf(a: CaAccount, working: Boolean, quotaError: Boolean) = when {
    quotaError -> AvatarMood.Error
    a.status == "offline" -> AvatarMood.Offline
    working -> AvatarMood.Working
    else -> AvatarMood.Idle
}
