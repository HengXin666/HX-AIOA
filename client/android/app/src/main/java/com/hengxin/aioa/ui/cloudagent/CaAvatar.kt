package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.chartPalette
import android.content.Context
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
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.R
import com.hengxin.aioa.kit.Aioa

// 账号头像 (#187, 对照 Web Avatar.tsx): 看板娘的 12 张 Q 版头像, 每个账号按 id 固定一张 (与 Web 同一个哈希);
// 用户在信息页换的只记在本机 (界面偏好)。状态叠在图上: 工作中是动图 (外圈彩色光环转, 人物轻晃, 右上三点跳), 出错红点, 离线变灰
enum class AvatarMood { Idle, Working, Error, Offline }

private val AVATARS = intArrayOf(
    R.drawable.ca_avatar_01, R.drawable.ca_avatar_02, R.drawable.ca_avatar_03, R.drawable.ca_avatar_04,
    R.drawable.ca_avatar_05, R.drawable.ca_avatar_06, R.drawable.ca_avatar_07, R.drawable.ca_avatar_08,
    R.drawable.ca_avatar_09, R.drawable.ca_avatar_10, R.drawable.ca_avatar_11, R.drawable.ca_avatar_12,
)
private const val PREFS = "cloud-agent"
private const val KEY = "avatar."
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

/** 本机换过的头像; 多处同时显示要一起变, 所以放 Compose 状态里。 */
internal object CaAvatars {
    private val picked = mutableStateMapOf<String, Int>()
    private val loaded = mutableSetOf<String>()

    fun index(context: Context, accountId: String): Int {
        if (loaded.add(accountId)) {
            val v = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(KEY + accountId, -1)
            if (v in 0 until AVATAR_COUNT) picked[accountId] = v
        }
        return picked[accountId] ?: avatarIndex(accountId)
    }

    fun set(context: Context, accountId: String, index: Int) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (index == avatarIndex(accountId)) {
            prefs.remove(KEY + accountId)
            picked.remove(accountId)
        } else {
            prefs.putInt(KEY + accountId, index)
            picked[accountId] = index
        }
        loaded.add(accountId)
        prefs.apply()
    }
}

/** 一张头像图 (圆形), 状态叠在上面。 */
@Composable
internal fun AvatarImage(index: Int, size: Dp, mood: AvatarMood = AvatarMood.Idle, selected: Boolean = false) {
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
            painterResource(AVATARS[index.coerceIn(0, AVATARS.size - 1)]), null,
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

/** 账号头像: 按本机选择或账号 id。 */
@Composable
internal fun AccountAvatar(accountId: String, size: Dp, mood: AvatarMood = AvatarMood.Idle) {
    AvatarImage(CaAvatars.index(LocalContext.current, accountId), size, mood)
}

internal fun moodOf(a: CaAccount, working: Boolean, quotaError: Boolean) = when {
    quotaError -> AvatarMood.Error
    a.status == "offline" -> AvatarMood.Offline
    working -> AvatarMood.Working
    else -> AvatarMood.Idle
}
