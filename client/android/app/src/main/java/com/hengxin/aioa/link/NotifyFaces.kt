package com.hengxin.aioa.link

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.util.LruCache
import androidx.core.graphics.PathParser
import androidx.core.graphics.drawable.IconCompat
import com.hengxin.aioa.data.AvatarFiles
import com.hengxin.aioa.data.AvatarIndex
import com.hengxin.aioa.data.UserFaces
import com.hengxin.aioa.proto.FaceFill
import java.io.File

/**
 * 通知里的圆形头像 (#151), 运行在 :link 进程: 头像 id 查 [AvatarIndex], 图片读共用的磁盘缓存 [AvatarFiles];
 * 本地没有就先画与 KitAvatar 同一个中性图形 (#462: 群号画群图形, 其余画人形; 用 Canvas 画, 不碰 Compose), 不配吉祥物, 不画首字;
 * 缺图的真人由 [fill] 在后台补上 (#468), 通知层再静默重发。
 */
object NotifyFaces {
    private const val SIDE = 128
    private const val MEM_ITEMS = 32
    private const val GLYPH_PREFIX = "glyph:"
    // 与 kit KitAvatar 的 FACE_GLYPH ("user") / PlaceKind.GROUP ("messages-square") 同形, lucide 24 格线稿 (LucideIcons.kt)
    private val FACE_PATHS = listOf("M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", "M8.0 7.0a4.0 4.0 0 1 0 8.0 0a4.0 4.0 0 1 0 -8.0 0")
    private val GROUP_PATHS = listOf(
        "M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
        "M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1",
    )
    private const val VIEWPORT = 24f
    private const val GLYPH_RATIO = 0.5f
    private const val STROKE = 2f
    // 通知栏里没有壁纸可透: 琉璃圆取深色底 + 主字色, 与暗色主题的薄涂观感一致
    private const val GLYPH_BG = 0xFF2A2D35.toInt()
    private const val GLYPH_INK = 0xFFE8EAF0.toInt()
    // 服务端分配的数字群号 (协议 isGroupId, 与 ui/chat/Avatars.kt groupPlace 同)
    private val GROUP_ID = Regex("^[1-9]\\d{0,14}$")
    private val mem = LruCache<String, Bitmap>(MEM_ITEMS)

    /** 群或单聊会话的头像: 群资料头像 > 同名来源的发送者头像 > 群图形 / 人形。 */
    fun group(context: Context, key: String): IconCompat =
        IconCompat.createWithBitmap(bitmap(context, AvatarIndex.group(context, key) ?: AvatarIndex.sender(context, key), GROUP_ID.matches(key)))

    fun sender(context: Context, sid: String?): IconCompat =
        IconCompat.createWithBitmap(bitmap(context, sid?.let { AvatarIndex.sender(context, it) }, false))

    /** 头像 id 用来判断会话快捷方式要不要重推。 */
    fun groupAvatarId(context: Context, key: String): String? = AvatarIndex.group(context, key) ?: AvatarIndex.sender(context, key)

    /** 本地有没有这个发送者的图: 索引里有 id 且磁盘上有文件。 */
    fun has(context: Context, sid: String): Boolean = AvatarIndex.sender(context, sid)?.let { File(AvatarFiles.dir(context), it).exists() } == true

    /** 补图 (#468): 索引里没有的问 users/faces, 有 id 的下图进共用缓存; 返回有没有人的图补上了。阻塞, 只在后台线程调用。 */
    fun fill(context: Context, missing: List<String>): Boolean {
        UserFaces.ask(context, missing.filter { AvatarIndex.sender(context, it) == null })
        missing.forEach { sid -> AvatarIndex.sender(context, sid)?.let { AvatarFiles.bytes(context, it) } }
        return FaceFill.repost(missing) { has(context, it) }
    }

    private fun bitmap(context: Context, id: String?, group: Boolean): Bitmap {
        id?.let { i -> (mem.get(i) ?: decode(context, i)?.also { mem.put(i, it) })?.let { return it } }
        val k = GLYPH_PREFIX + group
        return mem.get(k) ?: glyph(group).also { mem.put(k, it) }
    }

    private fun decode(context: Context, id: String): Bitmap? = runCatching {
        val f = File(AvatarFiles.dir(context), id)
        if (!f.exists()) return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(f.path, bounds)
        var sample = 1
        while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIDE) sample *= 2
        BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = sample })?.let(::circle)
    }.getOrNull()

    // 居中裁成正方形再画进圆里
    private fun circle(src: Bitmap): Bitmap {
        val out = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
        val side = minOf(src.width, src.height).toFloat()
        val scale = SIDE / side
        val m = Matrix().apply {
            postTranslate(-(src.width - side) / 2f, -(src.height - side) / 2f)
            postScale(scale, scale)
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply { setLocalMatrix(m) } }
        Canvas(out).drawCircle(SIDE / 2f, SIDE / 2f, SIDE / 2f, paint)
        return out
    }

    // 圆底 + 居中线稿, 占边长一半 (同 KitAvatar GLYPH_RATIO)
    private fun glyph(group: Boolean): Bitmap {
        val out = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawCircle(SIDE / 2f, SIDE / 2f, SIDE / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = GLYPH_BG })
        val off = SIDE * (1 - GLYPH_RATIO) / 2f
        canvas.translate(off, off)
        canvas.scale(SIDE * GLYPH_RATIO / VIEWPORT, SIDE * GLYPH_RATIO / VIEWPORT)
        val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = STROKE
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
            color = GLYPH_INK
        }
        (if (group) GROUP_PATHS else FACE_PATHS).forEach { canvas.drawPath(PathParser.createPathFromPathData(it), ink) }
        return out
    }

}
