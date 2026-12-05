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
import androidx.core.graphics.drawable.IconCompat
import com.hengxin.aioa.data.AvatarIndex
import java.io.File

/**
 * 通知里的圆形头像 (#151), 运行在 :link 进程: 头像 id 查 [AvatarIndex], 图片读界面进程的磁盘缓存;
 * 本地没有就用组件库自带的吉祥物图 (按字节从 assets 读, 不碰 Compose; 与 KitAvatar 同一张), 不画首字, 不为通知联网。
 */
object NotifyFaces {
    // 与 ui/chat/Avatars 的磁盘目录一致
    private const val DIR = "avatars"
    private const val SIDE = 128
    private const val MEM_ITEMS = 32
    private const val MASCOT_PREFIX = "mascot:"
    // 与 kit mascotAsset / mascotIndex 同值 (那边依赖 Compose, :link 进程不能引用)
    private const val MASCOT_ASSET = "composeResources/com.hengxin.aioa.kit.res/drawable/ca_avatar_%02d.webp"
    private const val MASCOT_COUNT = 12
    private const val FNV_OFFSET = 0x811C9DC5.toInt()
    private const val FNV_PRIME = 16777619
    private const val U32 = 0xFFFFFFFFL
    private val mem = LruCache<String, Bitmap>(MEM_ITEMS)

    /** 群或单聊会话的头像: 群资料头像 > 同名来源的发送者头像 > 吉祥物。 */
    fun group(context: Context, key: String, title: String): IconCompat =
        IconCompat.createWithBitmap(bitmap(context, AvatarIndex.group(context, key) ?: AvatarIndex.sender(context, key), key, title))

    fun sender(context: Context, sid: String?, name: String): IconCompat =
        IconCompat.createWithBitmap(bitmap(context, sid?.let { AvatarIndex.sender(context, it) }, name, name))

    /** 头像 id 用来判断会话快捷方式要不要重推。 */
    fun groupAvatarId(context: Context, key: String): String? = AvatarIndex.group(context, key) ?: AvatarIndex.sender(context, key)

    private fun bitmap(context: Context, id: String?, colorKey: String, label: String): Bitmap {
        id?.let { i -> (mem.get(i) ?: decode(context, i)?.also { mem.put(i, it) })?.let { return it } }
        val i = mascotIndex(colorKey)
        val k = MASCOT_PREFIX + i
        return mem.get(k) ?: mascot(context, i).also { mem.put(k, it) }
    }

    private fun decode(context: Context, id: String): Bitmap? = runCatching {
        val f = File(File(context.filesDir, DIR), id)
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

    private fun mascotIndex(seed: String): Int {
        var h = FNV_OFFSET
        for (ch in seed) h = (h xor ch.code) * FNV_PRIME
        return ((h.toLong() and U32) % MASCOT_COUNT).toInt()
    }

    private fun mascot(context: Context, index: Int): Bitmap =
        context.assets.open(MASCOT_ASSET.format(index + 1)).use { BitmapFactory.decodeStream(it) }.let(::circle)

}
