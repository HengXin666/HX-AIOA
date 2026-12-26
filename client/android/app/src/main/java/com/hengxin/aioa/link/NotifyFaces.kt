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
import com.hengxin.aioa.kit.ThemeDarkArgb
import com.hengxin.aioa.proto.AgentFace
import com.hengxin.aioa.proto.FaceFill
import com.hengxin.aioa.proto.SenderLook
import com.hengxin.hxui.LucidePaths
import java.io.File
import java.io.InputStream

/**
 * 通知里的圆形头像 (#151), 运行在 :link 进程: 头像 id 查 [AvatarIndex], 图片读共用的磁盘缓存 [AvatarFiles];
 * 本地没有就先画与 KitAvatar 同一个图形 (#462 #859: 群号画群图形, 系统发送者与 "系统通知" 群按 [SenderLook] 画来源图形, 没设图的 Agent 画内置二次元头像 #1839, 其余画人形;
 * 路径取 kit [LucidePaths], 颜色取默认深色主题令牌 [ThemeDarkArgb], 都是常量与字符串, 用 Canvas 画, 不碰 Compose), 不配吉祥物, 不画首字;
 * 缺图的真人与有图 id 没文件的发送者由 [fill] 在后台补上 (#468), 通知层再静默重发。
 */
object NotifyFaces {
    private const val SIDE = 128
    private const val MEM_ITEMS = 32
    private const val GLYPH_PREFIX = "glyph:"
    // 与 kit PlaceKind.GROUP 同值 (协议 PLACE_GLYPH.group)
    private const val GROUP_GLYPH = "messages-square"
    private const val VIEWPORT = 24f
    private const val GLYPH_RATIO = 0.5f
    private const val STROKE = 2f
    // 服务端分配的数字群号 (协议 isGroupId, 与 ui/chat/Avatars.kt groupPlace 同)
    private val GROUP_ID = Regex("^[1-9]\\d{0,14}$")
    private val mem = LruCache<String, Bitmap>(MEM_ITEMS)

    /** 群或单聊会话的头像: 群资料头像 > 同名来源的发送者头像 > 群图形 / 会话图形 / 人形。 */
    fun group(context: Context, key: String): IconCompat {
        val glyph = if (GROUP_ID.matches(key)) GROUP_GLYPH else SenderLook.of(LucidePaths.all::containsKey, channel = key).glyph
        return IconCompat.createWithBitmap(bitmap(context, AvatarIndex.group(context, key) ?: AvatarIndex.sender(context, key), glyph))
    }

    /**
     * 发送者头像: Agent 自带的图 / 主人设的图 / 账号头像 > 没设图的 Agent 画内置二次元头像 (#1839, 种子同 App 内: 它生成的, 没有用来源 id)
     * > 来源图形 (系统发送者) > 人形; 只有产品没种子的老令牌也画二次元, 品牌图形在 kit 里带 Compose 类, :link 不加载。
     */
    fun sender(context: Context, sid: String?, agent: Boolean = false): IconCompat {
        val anime = sid?.takeIf { agent }?.let { FaceFill.animeAsset(AvatarIndex.seed(context, it) ?: it) }
        return IconCompat.createWithBitmap(bitmap(context, sid?.let { AvatarIndex.sender(context, it) }, SenderLook.of(LucidePaths.all::containsKey, sid = sid).glyph, anime))
    }

    /** 发送者头像的签名 (图 id 或种子), 变了会话快捷方式要重推。 */
    fun senderSign(context: Context, sid: String): String = AvatarIndex.sender(context, sid) ?: AvatarIndex.seed(context, sid).orEmpty()

    /** 头像 id 用来判断会话快捷方式要不要重推。 */
    fun groupAvatarId(context: Context, key: String): String? = AvatarIndex.group(context, key) ?: AvatarIndex.sender(context, key)

    /** 收到 Agent 消息时记下它自带的头像 (#1839, 服务端切点 agent.face 的结果)。 */
    fun remember(context: Context, sid: String, face: AgentFace) = AvatarIndex.putAgent(context, sid, face.avatar, face.seed)

    /** 索引里有没有这个发送者的图 id (有 id 没文件的要补下)。 */
    fun known(context: Context, sid: String): Boolean = AvatarIndex.sender(context, sid) != null

    /** 本地有没有这个发送者的图: 索引里有 id 且磁盘上有文件。 */
    fun has(context: Context, sid: String): Boolean = AvatarIndex.sender(context, sid)?.let { File(AvatarFiles.dir(context), it).exists() } == true

    /** 补图 (#468): 索引里没有的问 users/faces, 有 id 的下图进共用缓存; 返回有没有人的图补上了。阻塞, 只在后台线程调用。 */
    fun fill(context: Context, missing: List<String>): Boolean {
        UserFaces.ask(context, missing.filter { AvatarIndex.sender(context, it) == null })
        missing.forEach { sid -> AvatarIndex.sender(context, sid)?.let { AvatarFiles.bytes(context, it) } }
        return FaceFill.repost(missing) { has(context, it) }
    }

    private fun bitmap(context: Context, id: String?, want: String?, asset: String? = null): Bitmap {
        id?.let { i -> (mem.get(i) ?: decode(context, i)?.also { mem.put(i, it) })?.let { return it } }
        asset?.let { a -> (mem.get(a) ?: load { context.assets.open(a) }?.also { mem.put(a, it) })?.let { return it } }
        val name = want?.takeIf { it in LucidePaths.all } ?: SenderLook.FACE_GLYPH
        val k = GLYPH_PREFIX + name
        return mem.get(k) ?: glyph(name).also { mem.put(k, it) }
    }

    private fun decode(context: Context, id: String): Bitmap? {
        val f = File(AvatarFiles.dir(context), id)
        return if (f.exists()) load { f.inputStream() } else null
    }

    // 按边长降采样后裁成圆; 读两遍流: 先只读尺寸
    private fun load(open: () -> InputStream): Bitmap? = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        open().use { BitmapFactory.decodeStream(it, null, bounds) }
        var sample = 1
        while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIDE) sample *= 2
        open().use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }?.let(::circle)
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

    // 圆底 + 居中线稿, 占边长一半 (同 KitAvatar GLYPH_RATIO); 通知栏没有壁纸可透, 琉璃圆取深色主题的 muted 底 + 主字色
    private fun glyph(name: String): Bitmap {
        val out = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawCircle(SIDE / 2f, SIDE / 2f, SIDE / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ThemeDarkArgb.MUTED })
        val off = SIDE * (1 - GLYPH_RATIO) / 2f
        canvas.translate(off, off)
        canvas.scale(SIDE * GLYPH_RATIO / VIEWPORT, SIDE * GLYPH_RATIO / VIEWPORT)
        val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = STROKE
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
            color = ThemeDarkArgb.TEXT
        }
        LucidePaths.all[name].orEmpty().forEach { canvas.drawPath(PathParser.createPathFromPathData(it), ink) }
        return out
    }

}
