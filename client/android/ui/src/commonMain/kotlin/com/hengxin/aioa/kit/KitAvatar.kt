// HX-UI: Avatar (只有图, 没有首字 Fallback)。头像件 (#394, 与 Web src/ui/kit/avatar.tsx 同名): 真头像 > Agent 品牌 > 兜底, 一律圆形。
// 认不出品牌的 Agent 没图画按 seed 选的内置二次元头像 (#757, AnimeFace, 切点 ui.avatar.fallback), 人与非账号来源画 FACE_GLYPH (#462), 群与工作区 / 项目 / 域没设画 PlaceKind 的图形 (#457),
// 系统发送者画琉璃圆 + 来源图形 (#859, 协议 senderLook, 不按来源上色); 与 Web 画得一样; 画什么由必填的 Face 定 (#469)。
// 看板娘 12 张 (composeResources/drawable/ca_avatar_01..12, 与 Web ui/kit/mascot 同一份) 只给云 Agent 账号形象 (#187) 与截图假头像用;
// 头像统一 (#2123): 服务端按 avatar.resolve 算好画哪张下发 (AvatarShown), 内置图经 Face.builtin (anime/NN, mascot/NN) 交给这里画, 图 id 由 App 取成 photo; 两端不再各算哈希, 没下发时才走上面的兜底。
// 没有首字, 别的人形 / 机器人, 灰圆分支, 也不留开关 (npm run check:kit 的头像核对守着)。
package com.hengxin.aioa.kit

import androidx.compose.animation.Crossfade
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.res.Res
import com.hengxin.aioa.kit.res.ca_avatar_01
import com.hengxin.aioa.kit.res.ca_avatar_02
import com.hengxin.aioa.kit.res.ca_avatar_03
import com.hengxin.aioa.kit.res.ca_avatar_04
import com.hengxin.aioa.kit.res.ca_avatar_05
import com.hengxin.aioa.kit.res.ca_avatar_06
import com.hengxin.aioa.kit.res.ca_avatar_07
import com.hengxin.aioa.kit.res.ca_avatar_08
import com.hengxin.aioa.kit.res.ca_avatar_09
import com.hengxin.aioa.kit.res.ca_avatar_10
import com.hengxin.aioa.kit.res.ca_avatar_11
import com.hengxin.aioa.kit.res.ca_avatar_12
import com.hengxin.hxui.*
import org.jetbrains.compose.resources.painterResource

private val MASCOTS = listOf(
    Res.drawable.ca_avatar_01, Res.drawable.ca_avatar_02, Res.drawable.ca_avatar_03, Res.drawable.ca_avatar_04,
    Res.drawable.ca_avatar_05, Res.drawable.ca_avatar_06, Res.drawable.ca_avatar_07, Res.drawable.ca_avatar_08,
    Res.drawable.ca_avatar_09, Res.drawable.ca_avatar_10, Res.drawable.ca_avatar_11, Res.drawable.ca_avatar_12,
)

/** 吉祥物张数。 */
val MASCOT_COUNT: Int = MASCOTS.size

/** 吉祥物图在安卓包 assets 里的路径 (通知等不能用 Compose 的地方按字节读), 序号 0 起。 */
fun mascotAsset(index: Int): String = "composeResources/com.hengxin.aioa.kit.res/drawable/ca_avatar_%02d.webp".format(index.mod(MASCOT_COUNT) + 1)

/** 吉祥物头像的测试标记。 */
const val MASCOT_TAG = "kit-mascot"

private const val FNV_OFFSET = 0x811C9DC5.toInt()
private const val FNV_PRIME = 16777619
private const val U32 = 0xFFFFFFFFL

/** 云 Agent 账号的默认形象: 账号 id 固定选一张, 与 Web mascotIndex 同一个哈希; 不当人与 Agent 的头像兜底。 */
fun mascotIndex(seed: String): Int {
    var h = FNV_OFFSET
    for (ch in seed) h = (h xor ch.code) * FNV_PRIME
    return ((h.toLong() and U32) % MASCOT_COUNT).toInt()
}

/** 第 index 张吉祥物图。 */
@Composable
fun mascotPainter(index: Int): Painter = painterResource(MASCOTS[index.mod(MASCOT_COUNT)])

/** 吉祥物头像 (圆形): seed 决定用哪一张; 只给云 Agent 账号形象与画廊示意用, 人与 Agent 的头像走 [KitAvatar]。 */
@Composable
fun MascotAvatar(seed: String, size: Dp, modifier: Modifier = Modifier) {
    Image(mascotPainter(mascotIndex(seed)), seed, modifier.testTag(MASCOT_TAG).size(size).clip(CircleShape), contentScale = ContentScale.Crop)
}

/** 内置图的测试标记 (服务端下发 builtin)。 */
const val BUILTIN_TAG = "kit-builtin"

private val BUILTIN_ITEM = Regex("^(anime|mascot)/(\\d{2})$")

/** 内置包的一张 (#2123, 同协议 avatar.ts builtinAsset): dir 是 anime / mascot, index 0 起; anime 有 [ANIME_AVATAR_COUNT] 张, mascot 有 [MASCOT_COUNT] 张。 */
data class BuiltinAvatar(val dir: String, val index: Int)

/** 内置图文件名 -> 第几张: anime/07 是第 7 张二次元 (anime_avatar_07), mascot/03 是第 3 张看板娘 (ca_avatar_03); 认不出或超出张数给 null。 */
fun builtinAvatar(item: String): BuiltinAvatar? {
    val m = BUILTIN_ITEM.matchEntire(item) ?: return null
    val dir = m.groupValues[1]
    val index = m.groupValues[2].toInt() - 1
    val n = if (dir == "anime") ANIME_AVATAR_COUNT else MASCOT_COUNT
    return if (index in 0 until n) BuiltinAvatar(dir, index) else null
}

/** 内置图的画笔; 认不出给 null (交回原有兜底)。 */
@Composable
fun builtinPainter(item: String): Painter? {
    val b = builtinAvatar(item) ?: return null
    return if (b.dir == "anime") animePainter(b.index) else painterResource(MASCOTS[b.index])
}

/** 群与工作区 / 项目 / 域没设头像时的中性图形 (#457), 与协议 ui-kit.ts PLACE_GLYPH 同值; 不按哈希配吉祥物。 */
enum class PlaceKind(val glyph: String) { WORKSPACE("building-2"), PROJECT("layers"), DOMAIN("hash"), GROUP("messages-square") }

private const val GLYPH_RATIO = 0.5f

/** 人与认不出的 Agent 没图时的唯一兜底图形 (#462), 与协议 ui-kit.ts FACE_GLYPH 同值。 */
const val FACE_GLYPH = "user"

/** 中性人形的测试标记。 */
const val FACE_TAG = "kit-face"

/** 人与非账号来源没图: 琉璃圆里的人形, 不分人, 两端一样 (Agent 的兜底是 [AnimeFace])。 */
@Composable
fun FaceGlyph(size: Dp, modifier: Modifier = Modifier) {
    Box(modifier.testTag(FACE_TAG).size(size).liuliWash(CircleShape), contentAlignment = Alignment.Center) { Icon(FACE_GLYPH, Aioa.colors.text, size * GLYPH_RATIO) }
}

/** 琉璃圆里画该类的图形; glyph 是早先自选的图标库名字, 本端没有这个图标时退回该类图形。 */
@Composable
fun PlaceGlyph(kind: PlaceKind, size: Dp, glyph: String? = null, modifier: Modifier = Modifier) {
    val name = glyph?.takeIf { it in Icons.names } ?: kind.glyph
    Box(modifier.size(size).liuliWash(CircleShape), contentAlignment = Alignment.Center) { Icon(name, Aioa.colors.text, size * GLYPH_RATIO) }
}

/** 系统发送者没设图: 琉璃圆里的来源图形 (与群图形同一种画法), 单色; 本端没有这个图标时画人形。 */
@Composable
fun SystemGlyph(glyph: String, size: Dp, modifier: Modifier = Modifier) {
    val name = glyph.takeIf { it in Icons.names } ?: FACE_GLYPH
    Box(modifier.size(size).liuliWash(CircleShape), contentAlignment = Alignment.Center) { Icon(name, Aioa.colors.text, size * GLYPH_RATIO) }
}

/**
 * 头像画什么 (#469): 调用方必须说明对象是什么, 没有默认值, 漏传编译不过。
 * App 里的人只经 PersonFace(uid) / SelfAvatar 造 (按 uid 取账号头像), 别处写 Face.Person 头像核对会报。
 */
sealed interface Face {
    val photo: ImageBitmap?

    /** 服务端下发的内置图 (#2123, AvatarShown 的 builtin, 如 anime/07): 没有 photo 时优先画它, 认不出就走原有兜底。 */
    val builtin: String? get() = null

    /** 本站账号的人: photo 是账号头像图, 没设或还在加载时 null, 画人形。 */
    data class Person(override val photo: ImageBitmap?) : Face

    /** Agent: 有图画图, 认得品牌画品牌, 否则按 seed 画内置二次元头像 (#757)。 */
    data class Agent(val brand: AgentBrand?, override val photo: ImageBitmap? = null, override val builtin: String? = null) : Face

    /** 群与工作区 / 项目 / 域: 有图画图, 没设画该类图形。 */
    data class Place(val kind: PlaceKind, override val photo: ImageBitmap? = null) : Face

    /** 系统发送者与系统会话 (#859): 主人设的图 > 来源图形 glyph (协议 senderLook 给的 lucide 名), 画在琉璃圆里。 */
    data class System(val glyph: String, override val photo: ImageBitmap? = null, override val builtin: String? = null) : Face

    /** 不是本站账号 (邮件发件人, 云端入口, 认不出的来源): 有图画图, 没有画人形。 */
    data class Other(override val photo: ImageBitmap? = null, override val builtin: String? = null) : Face
}

/** 聊天室没给头像画法时 (画廊, 截图): Agent 认品牌 (认不出画二次元头像), 人只能画人形; App 的聊天室由 ChatRoomHandler.avatar 全部接管。 */
fun fallbackFace(who: Who): Face = if (who.kind == WhoKind.Agent) Face.Agent(brandOf(who.name, who.id)) else Face.Person(null)

/**
 * 动图头像 (#2190, 同 Web avatar.tsx 的 play): App 告诉 kit 哪张头像图是多帧 GIF 的首帧, 播放时当前该画哪一帧;
 * 不给 (画廊, 截图) 一律当静图。列表, 消息, 成员行画首帧加 "GIF" 小标; play (资料卡, 设置里的头像等 KitAvatarEdit 入口) 才动。
 */
interface KitAvatarMotion {
    /** photo 是不是多帧 GIF 的首帧。 */
    fun animated(photo: ImageBitmap): Boolean

    /** 正在播的那一帧; 还没解好时给首帧。只在屏上且 App 在前台时走帧。 */
    @Composable
    fun frame(photo: ImageBitmap): ImageBitmap
}

val LocalKitAvatarMotion = staticCompositionLocalOf<KitAvatarMotion?> { null }

/** 动图头像首帧下方 "GIF" 小标的测试标记。 */
const val GIF_TAG = "kit-avatar-gif"

// 同 Web GIF_TAG_MIN_PX: 小于 24 的头像不画标
private val GIF_TAG_MIN = 24.dp
private val GIF_TAG_PAD = 2.dp
private val GIF_TAG_RING = 0.5.dp
private val GIF_TAG_SHAPE = RoundedCornerShape(2.dp)
private const val GIF_TAG_SP = 8
private const val GIF_TAG_BG = 0.85f
private const val GIF_TAG_LINE = 0.15f

/** 头像: 有图画图, 服务端下发了内置图 (Face.builtin) 画它, 认得出的 Agent 画品牌, 群与工作区 / 项目 / 域画该类图形, 系统发送者画来源图形, 认不出的 Agent 按 seed 画内置二次元头像 (生成的种子或来源 id, 与 Web 同), 人与非账号来源画中性人形; 一律圆形。play: 动图头像在动 (只给 KitAvatarEdit 入口), 不给画首帧加 GIF 标。 */
@Composable
fun KitAvatar(seed: String, size: Dp, face: Face, modifier: Modifier = Modifier, play: Boolean = false) {
    // 图晚到 (占位 -> 图) 与换图: crossfade fadeIn 180ms, 不缩放 (motion.md 2 图片加载); 第一次就有图 (缓存命中) 直接画
    Crossfade(face, modifier, animationSpec = hxSpec(HxMotion.fadeIn()), label = "avatar") { f -> AvatarBody(seed, size, f, Modifier, play) }
}

@Composable
private fun PhotoFace(photo: ImageBitmap, seed: String, size: Dp, modifier: Modifier, play: Boolean) {
    val motion = LocalKitAvatarMotion.current
    if (motion == null || !motion.animated(photo)) return Image(photo, seed, modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
    val c = Aioa.colors
    Box(modifier.size(size), contentAlignment = Alignment.BottomCenter) {
        Image(if (play) motion.frame(photo) else photo, seed, Modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
        if (!play && size >= GIF_TAG_MIN) {
            Box(Modifier.testTag(GIF_TAG).clip(GIF_TAG_SHAPE).background(c.background.copy(alpha = GIF_TAG_BG)).border(GIF_TAG_RING, c.text.copy(alpha = GIF_TAG_LINE), GIF_TAG_SHAPE).padding(horizontal = GIF_TAG_PAD)) {
                Text("GIF", c.text, GIF_TAG_SP, weight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun AvatarBody(seed: String, size: Dp, face: Face, modifier: Modifier, play: Boolean) {
    val photo = face.photo
    // 服务端下发的内置图 (#2123) 排在真图之后, 品牌与兜底之前
    val builtin = if (photo == null) face.builtin?.let { builtinPainter(it) } else null
    when {
        photo != null -> PhotoFace(photo, seed, size, modifier, play)
        builtin != null -> Image(builtin, seed, modifier.testTag(BUILTIN_TAG).size(size).clip(CircleShape), contentScale = ContentScale.Crop)
        face is Face.Agent && face.brand != null -> BrandAvatar(face.brand, size, modifier)
        face is Face.Place -> PlaceGlyph(face.kind, size, modifier = modifier)
        face is Face.System -> SystemGlyph(face.glyph, size, modifier)
        face is Face.Agent -> AnimeFace(seed, size, modifier)
        else -> FaceGlyph(size, modifier)
    }
}
