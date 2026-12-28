package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.PlaceKind
import com.hengxin.hxui.Icons
import com.hengxin.aioa.proto.SenderLook
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.data.AvatarFiles
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.net.ApiCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

// 头像按内容哈希命名, 永不变: 内存 LRU + 磁盘文件 (AvatarFiles), 只在本地没有时下载一次
object Avatars {
    private const val MEM_ITEMS = 64
    private const val SIDE = 256
    private const val MAX_DECODE = 2048
    private const val MAX_BYTES = 60 * 1024
    private const val START_QUALITY = 90
    private const val QUALITY_STEP = 10
    private const val MIN_QUALITY = 30
    private const val PRUNE_AGE_MS = 30L * 24 * 3600 * 1000
    const val MIME = "image/webp"

    private val mem = LruCache<String, ImageBitmap>(MEM_ITEMS)

    fun cached(id: String): ImageBitmap? = mem.get(id)

    /** 换掉的旧头像: 没人引用且一个月没用过的文件删掉。 */
    fun prune(context: Context, keep: Set<String>) {
        val cutoff = System.currentTimeMillis() - PRUNE_AGE_MS
        AvatarFiles.dir(context).listFiles()?.forEach { if (it.name !in keep && it.lastModified() < cutoff) it.delete() }
    }

    suspend fun load(context: Context, id: String): ImageBitmap? = mem.get(id) ?: withContext(Dispatchers.IO) {
        AvatarFiles.bytes(context, id)?.let { b -> BitmapFactory.decodeByteArray(b, 0, b.size)?.asImageBitmap()?.also { AvatarMotion.note(it, b) } }?.also { mem.put(id, it) }
    }

    /** 自己刚传上去的图 (#142 自选图标): 直接存进本地, 显示时不用再下载一次。 */
    fun put(context: Context, id: String, bytes: ByteArray) {
        AvatarFiles.file(context, id).writeBytes(bytes)
    }

    /** 读入选中的图片: 按 EXIF 摆正, 长边先降到 2048px 以内, 免得大图撑爆内存。 */
    suspend fun decode(context: Context, uri: Uri): Bitmap? = withContext(Dispatchers.IO) {
        runCatching {
            val resolver = context.contentResolver
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_DECODE) sample *= 2
            val bmp = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: return@runCatching null
            val turn = resolver.openInputStream(uri)?.use { exifDegrees(ExifInterface(it)) } ?: 0
            if (turn == 0) bmp else rotate(bmp, turn)
        }.getOrNull()
    }

    fun rotate(src: Bitmap, degrees: Int): Bitmap =
        Bitmap.createBitmap(src, 0, 0, src.width, src.height, Matrix().apply { postRotate(degrees.toFloat()) }, true)

    private fun exifDegrees(e: ExifInterface): Int = when (e.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90
        ExifInterface.ORIENTATION_ROTATE_180 -> 180
        ExifInterface.ORIENTATION_ROTATE_270 -> 270
        else -> 0
    }

    /** 按裁剪框 (位图坐标的正方形) 取图, 缩到 256px, 压成 WebP 直到不超过 60KB。 */
    suspend fun encode(src: Bitmap, left: Int, top: Int, side: Int): ByteArray = withContext(Dispatchers.Default) {
        val s = side.coerceIn(1, minOf(src.width, src.height))
        val x = left.coerceIn(0, src.width - s)
        val y = top.coerceIn(0, src.height - s)
        val scaled = Bitmap.createScaledBitmap(Bitmap.createBitmap(src, x, y, s, s), SIDE, SIDE, true)
        @Suppress("DEPRECATION")
        val format = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
        var q = START_QUALITY
        var bytes: ByteArray
        do {
            val out = ByteArrayOutputStream()
            scaled.compress(format, q, out)
            bytes = out.toByteArray()
            q -= QUALITY_STEP
        } while (bytes.size > MAX_BYTES && q >= MIN_QUALITY)
        bytes
    }

    /** 动图头像 (#2194) 按 GIF 上传 (服务端 GIF 单独 512KB 上限并核魔数), 其余是选图压好的 WebP。 */
    fun mimeOf(data: ByteArray): String =
        if (data.size > 3 && data[0] == 'G'.code.toByte() && data[1] == 'I'.code.toByte() && data[2] == 'F'.code.toByte() && data[3] == '8'.code.toByte()) GIF_MIME else MIME
    const val GIF_MIME = "image/gif"

    /** 进度与后台续传见 [AvatarUploads], 页面不直接调这里。 */
    suspend fun upload(context: Context, data: ByteArray, onProgress: ((Long, Long) -> Unit)? = null): Result<String> = withContext(Dispatchers.IO) {
        val r = ApiCache.upload(context, listOf(AvatarFiles.PATH), data, mimeOf(data), onProgress)
        r.body?.optString("id")?.ifEmpty { null }?.let { Result.success(it) } ?: Result.failure(com.hengxin.aioa.net.ApiFailure(r.error ?: "上传失败", r.kind ?: com.hengxin.aioa.net.ErrKind.OTHER))
    }
}

// 服务端分配的数字群号 (协议 isGroupId): 这类会话是群, 没设头像画群图形 (#457)
private val GROUP_ID = Regex("^[1-9]\\d{0,14}$")
fun groupPlace(key: String): PlaceKind? = if (GROUP_ID.matches(key)) PlaceKind.GROUP else null

/** 群与工作区 / 项目 / 域的头像: 有图片用图片, 没有 (或还在加载) 时画该类图形; 人用 [PersonFace]。 */
@Composable
fun PlaceAvatar(kind: PlaceKind, key: String, avatar: String?, size: Dp, modifier: Modifier = Modifier) {
    val face = rememberPlaceFace(kind, avatar)
    KitAvatar(key, size, face, modifier)
}

/** 群与工作区 / 项目 / 域的 Face (KitAvatarEdit 也用): 图按 id 取, 没有时画该类图形。 */
@Composable
fun rememberPlaceFace(kind: PlaceKind, avatar: String?): Face {
    val context = LocalContext.current
    val img by produceState(avatar?.let { Avatars.cached(it) }, avatar) {
        value = avatar?.let { Avatars.load(context, it) }
    }
    return Face.Place(kind, img)
}

/**
 * 群, 单聊或来源会话的头像 (#147, #256, #394): 一律圆形。群资料 avatar (单聊由服务端填对方头像) > 同名来源的发送者头像;
 * 都没有时: Agent 认得出品牌画品牌头像, 群 (数字群号) 画群图形, "系统通知" 群画铃铛 (#859, [SenderLook]), 其余 (认不出的 Agent, 没照片的人) 画中性人形 (#462); 不写首字, 不按哈希配吉祥物。
 */
@Composable
fun GroupAvatar(key: String, meta: ChatMeta?, size: Dp, modifier: Modifier = Modifier) {
    val face = rememberGroupFace(key, meta)
    KitAvatar(key, size, face, modifier)
}

/** 群, 单聊或来源会话的 Face, 规则同 [GroupAvatar] (KitAvatarEdit 也用)。 */
@Composable
fun rememberGroupFace(key: String, meta: ChatMeta?): Face {
    val id = meta?.avatar ?: Senders.avatarOf(key)
    val context = LocalContext.current
    val img by produceState(id?.let { Avatars.cached(it) }, id) { value = id?.let { Avatars.load(context, it) } }
    val bmp = img
    val agent = Names.isAgent(key) || (meta?.isDm == true && Names.isAgent(meta.peer))
    val place = groupPlace(key)
    val face = when {
        place != null -> Face.Place(place, bmp)
        agent -> Face.Agent(brandOf(meta?.title, key, meta?.peer), bmp)
        // 单聊的会话头像是服务端填的对方账号头像
        meta?.isDm == true -> Face.Person(bmp)
        // "系统通知" 群等按切点 ui.sender.face 的会话图形 (#859)
        else -> lookFace(SenderLook.of(Icons.names::contains, channel = key), null, bmp)
    }
    return face
}

/** 自己的头像图: 账号上的 (#139, #462); 没有或还没拉到时为 null。 */
@Composable
fun rememberSelfPhoto(): ImageBitmap? {
    val face by Me.face.collectAsState()
    val context = LocalContext.current
    val img by produceState(face?.let { Avatars.cached(it) }, face) { value = face?.let { Avatars.load(context, it) } }
    return img
}

/** 自己的头像 (首页顶栏, 我, 账号页, 身份, 群聊里自己的气泡同一份): 账号头像, 没有时画中性人形, 不写首字。 */
@Composable
fun SelfAvatar(size: Dp, modifier: Modifier = Modifier) {
    val face = rememberSelfFace()
    KitAvatar(Me.label, size, face, modifier)
}

/** 自己的 Face (账号页的 KitAvatarEdit 也用)。 */
@Composable
fun rememberSelfFace(): Face = Face.Person(rememberSelfPhoto())
