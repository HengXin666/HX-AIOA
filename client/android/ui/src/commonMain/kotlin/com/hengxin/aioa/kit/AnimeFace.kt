// 没设头像的 Agent 兜底 (#757, 与 Web src/ui/kit/avatar.tsx AnimeFace 同名): 按种子选一张内置二次元头像 (composeResources/drawable/anime_avatar_01..61, 与 Web ui/kit/anime 同一份)。
// 选法同协议 agent-face.ts animeAvatarIndex (FNV-1a, 与 mascotIndex 同一个哈希), 单测 AnimeAvatarTest 对照协议样例; 人, 群, 系统来源不用它。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.res.Res
import com.hengxin.aioa.kit.res.anime_avatar_01
import com.hengxin.aioa.kit.res.anime_avatar_02
import com.hengxin.aioa.kit.res.anime_avatar_03
import com.hengxin.aioa.kit.res.anime_avatar_04
import com.hengxin.aioa.kit.res.anime_avatar_05
import com.hengxin.aioa.kit.res.anime_avatar_06
import com.hengxin.aioa.kit.res.anime_avatar_07
import com.hengxin.aioa.kit.res.anime_avatar_08
import com.hengxin.aioa.kit.res.anime_avatar_09
import com.hengxin.aioa.kit.res.anime_avatar_10
import com.hengxin.aioa.kit.res.anime_avatar_11
import com.hengxin.aioa.kit.res.anime_avatar_12
import com.hengxin.aioa.kit.res.anime_avatar_13
import com.hengxin.aioa.kit.res.anime_avatar_14
import com.hengxin.aioa.kit.res.anime_avatar_15
import com.hengxin.aioa.kit.res.anime_avatar_16
import com.hengxin.aioa.kit.res.anime_avatar_17
import com.hengxin.aioa.kit.res.anime_avatar_18
import com.hengxin.aioa.kit.res.anime_avatar_19
import com.hengxin.aioa.kit.res.anime_avatar_20
import com.hengxin.aioa.kit.res.anime_avatar_21
import com.hengxin.aioa.kit.res.anime_avatar_22
import com.hengxin.aioa.kit.res.anime_avatar_23
import com.hengxin.aioa.kit.res.anime_avatar_24
import com.hengxin.aioa.kit.res.anime_avatar_25
import com.hengxin.aioa.kit.res.anime_avatar_26
import com.hengxin.aioa.kit.res.anime_avatar_27
import com.hengxin.aioa.kit.res.anime_avatar_28
import com.hengxin.aioa.kit.res.anime_avatar_29
import com.hengxin.aioa.kit.res.anime_avatar_30
import com.hengxin.aioa.kit.res.anime_avatar_31
import com.hengxin.aioa.kit.res.anime_avatar_32
import com.hengxin.aioa.kit.res.anime_avatar_33
import com.hengxin.aioa.kit.res.anime_avatar_34
import com.hengxin.aioa.kit.res.anime_avatar_35
import com.hengxin.aioa.kit.res.anime_avatar_36
import com.hengxin.aioa.kit.res.anime_avatar_37
import com.hengxin.aioa.kit.res.anime_avatar_38
import com.hengxin.aioa.kit.res.anime_avatar_39
import com.hengxin.aioa.kit.res.anime_avatar_40
import com.hengxin.aioa.kit.res.anime_avatar_41
import com.hengxin.aioa.kit.res.anime_avatar_42
import com.hengxin.aioa.kit.res.anime_avatar_43
import com.hengxin.aioa.kit.res.anime_avatar_44
import com.hengxin.aioa.kit.res.anime_avatar_45
import com.hengxin.aioa.kit.res.anime_avatar_46
import com.hengxin.aioa.kit.res.anime_avatar_47
import com.hengxin.aioa.kit.res.anime_avatar_48
import com.hengxin.aioa.kit.res.anime_avatar_49
import com.hengxin.aioa.kit.res.anime_avatar_50
import com.hengxin.aioa.kit.res.anime_avatar_51
import com.hengxin.aioa.kit.res.anime_avatar_52
import com.hengxin.aioa.kit.res.anime_avatar_53
import com.hengxin.aioa.kit.res.anime_avatar_54
import com.hengxin.aioa.kit.res.anime_avatar_55
import com.hengxin.aioa.kit.res.anime_avatar_56
import com.hengxin.aioa.kit.res.anime_avatar_57
import com.hengxin.aioa.kit.res.anime_avatar_58
import com.hengxin.aioa.kit.res.anime_avatar_59
import com.hengxin.aioa.kit.res.anime_avatar_60
import com.hengxin.aioa.kit.res.anime_avatar_61
import com.hengxin.hxui.*
import org.jetbrains.compose.resources.painterResource

/** 兜底画法的切点 id (与协议 POINT_AVATAR_FALLBACK 同值): 插件的皮可整个替换或在上面再盖一层。 */
const val POINT_AVATAR_FALLBACK = "ui.avatar.fallback"

/** 二次元头像的测试标记。 */
const val ANIME_TAG = "kit-anime"

private val ANIME_AVATARS = listOf(
    Res.drawable.anime_avatar_01, Res.drawable.anime_avatar_02, Res.drawable.anime_avatar_03, Res.drawable.anime_avatar_04,
    Res.drawable.anime_avatar_05, Res.drawable.anime_avatar_06, Res.drawable.anime_avatar_07, Res.drawable.anime_avatar_08,
    Res.drawable.anime_avatar_09, Res.drawable.anime_avatar_10, Res.drawable.anime_avatar_11, Res.drawable.anime_avatar_12,
    Res.drawable.anime_avatar_13, Res.drawable.anime_avatar_14, Res.drawable.anime_avatar_15, Res.drawable.anime_avatar_16,
    Res.drawable.anime_avatar_17, Res.drawable.anime_avatar_18, Res.drawable.anime_avatar_19, Res.drawable.anime_avatar_20,
    Res.drawable.anime_avatar_21, Res.drawable.anime_avatar_22, Res.drawable.anime_avatar_23, Res.drawable.anime_avatar_24,
    Res.drawable.anime_avatar_25, Res.drawable.anime_avatar_26, Res.drawable.anime_avatar_27, Res.drawable.anime_avatar_28,
    Res.drawable.anime_avatar_29, Res.drawable.anime_avatar_30, Res.drawable.anime_avatar_31, Res.drawable.anime_avatar_32,
    Res.drawable.anime_avatar_33, Res.drawable.anime_avatar_34, Res.drawable.anime_avatar_35, Res.drawable.anime_avatar_36,
    Res.drawable.anime_avatar_37, Res.drawable.anime_avatar_38, Res.drawable.anime_avatar_39, Res.drawable.anime_avatar_40,
    Res.drawable.anime_avatar_41, Res.drawable.anime_avatar_42, Res.drawable.anime_avatar_43, Res.drawable.anime_avatar_44,
    Res.drawable.anime_avatar_45, Res.drawable.anime_avatar_46, Res.drawable.anime_avatar_47, Res.drawable.anime_avatar_48,
    Res.drawable.anime_avatar_49, Res.drawable.anime_avatar_50, Res.drawable.anime_avatar_51, Res.drawable.anime_avatar_52,
    Res.drawable.anime_avatar_53, Res.drawable.anime_avatar_54, Res.drawable.anime_avatar_55, Res.drawable.anime_avatar_56,
    Res.drawable.anime_avatar_57, Res.drawable.anime_avatar_58, Res.drawable.anime_avatar_59, Res.drawable.anime_avatar_60,
    Res.drawable.anime_avatar_61,
)

/** 内置二次元头像张数, 与协议 ANIME_AVATAR_COUNT 同值。 */
val ANIME_AVATAR_COUNT: Int = ANIME_AVATARS.size

private const val FNV_OFFSET = 0x811C9DC5.toInt()
private const val FNV_PRIME = 16777619
private const val U32 = 0xFFFFFFFFL

/** 种子 -> 第几张 (0 起), 与协议 animeAvatarIndex 同号。 */
fun animeAvatarIndex(seed: String): Int {
    var h = FNV_OFFSET
    for (ch in seed) h = (h xor ch.code) * FNV_PRIME
    return ((h.toLong() and U32) % ANIME_AVATAR_COUNT).toInt()
}

/** 第 index 张 (0 起) 二次元头像图; 服务端下发 builtin anime/NN 时 KitAvatar 经它画 (#2123)。 */
@Composable
internal fun animePainter(index: Int): Painter = painterResource(ANIME_AVATARS[index.mod(ANIME_AVATAR_COUNT)])

/** Agent 没设头像的兜底 (切点 ui.avatar.fallback): 圆形, 撑满 size; 同一个种子两端是同一张图。 */
@Composable
fun AnimeFace(seed: String, size: Dp, modifier: Modifier = Modifier) {
    Point(POINT_AVATAR_FALLBACK) {
        Image(painterResource(ANIME_AVATARS[animeAvatarIndex(seed)]), null, modifier.testTag(ANIME_TAG).size(size).clip(CircleShape), contentScale = ContentScale.Crop)
    }
}
