package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.page
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.R
import com.hengxin.aioa.config.AppearancePrefs
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.liuliDefaultWallpaper
import androidx.compose.runtime.remember
import com.hengxin.aioa.kit.Group
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SquircleShape
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.Wallpaper
import com.hengxin.aioa.kit.pressable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** 内置壁纸和用户自选壁纸的读写。 */
object Wallpapers {
    data class Preset(val id: String, val label: String, val res: Int)

    const val NONE = "none"
    const val CUSTOM = "custom"
    // 琉璃内置壁纸 (kit 自绘的抽象渐变, 没有资源文件), 默认用它
    const val LIULI = "liuli"
    private const val LIULI_W = 1080
    private const val LIULI_H = 2400
    val PRESETS = listOf(
        Preset("night", "夜山", R.drawable.wall_night),
        Preset("aurora", "极光", R.drawable.wall_aurora),
        Preset("dusk", "暮紫", R.drawable.wall_dusk),
        Preset("ember", "熔金", R.drawable.wall_ember),
    )
    private const val CUSTOM_FILE = "wallpaper.jpg"
    private const val MAX_EDGE = 1600
    private const val JPEG_QUALITY = 88

    fun customFile(context: Context) = File(context.filesDir, CUSTOM_FILE)

    fun load(context: Context, id: String): ImageBitmap? = if (id == LIULI) liuliDefaultWallpaper(LIULI_W, LIULI_H) else when (id) {
        NONE -> null
        CUSTOM -> customFile(context).takeIf { it.exists() }?.let { BitmapFactory.decodeFile(it.path) }
        else -> PRESETS.firstOrNull { it.id == id }?.let { BitmapFactory.decodeResource(context.resources, it.res) }
    }?.asImageBitmap()

    /** 把相册里的图缩到长边 1600 存进本机; 失败返回 false。 */
    fun importCustom(context: Context, uri: Uri): Boolean = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_EDGE) sample *= 2
        val raw = context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        } ?: return false
        val k = MAX_EDGE.toFloat() / maxOf(raw.width, raw.height)
        val bmp = if (k < 1f) Bitmap.createScaledBitmap(raw, (raw.width * k).toInt(), (raw.height * k).toInt(), true) else raw
        customFile(context).outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it) }
        true
    }.getOrDefault(false)
}

/** 按外观设置读出壁纸 (后台解码); 选 "无" 时为 null。 */
@Composable
fun rememberWallpaper(prefs: AppearancePrefs): Wallpaper? {
    val context = LocalContext.current
    val stamp = if (prefs.wallpaper == Wallpapers.CUSTOM) Wallpapers.customFile(context).lastModified() else 0L
    val image by produceState<ImageBitmap?>(null, prefs.wallpaper, stamp) {
        value = withContext(Dispatchers.IO) { Wallpapers.load(context, prefs.wallpaper) }
    }
    return image?.let { Wallpaper(it, prefs.wallDim / PERCENT, prefs.wallBlur.dp) }
}

private const val PERCENT = 100f
private val DIM_STEPS = listOf(0, 20, 35, 50, 70)
private val BLUR_STEPS = listOf("无" to 0, "轻" to 8, "中" to 20, "重" to 40)
private val THUMB_W = 64.dp
private const val LIULI_THUMB_W = 128
private const val LIULI_THUMB_H = 224
private val THUMB_H = 112.dp
private val THUMB_R = 14.dp

/** 外观页的 "背景" 组: 选壁纸 (内置 / 相册), 压暗, 模糊。 */
@Composable
fun WallpaperSection(prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            val ok = withContext(Dispatchers.IO) { Wallpapers.importCustom(context, uri) }
            if (ok) setPrefs(prefs.copy(wallpaper = Wallpapers.CUSTOM))
        }
    }
    val customImage by produceState<ImageBitmap?>(null, prefs.wallpaper) {
        value = withContext(Dispatchers.IO) { Wallpapers.load(context, Wallpapers.CUSTOM) }
    }
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Thumb("无", prefs.wallpaper == Wallpapers.NONE, { setPrefs(prefs.copy(wallpaper = Wallpapers.NONE)) }) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.background))
            }
            Thumb("琉璃", prefs.wallpaper == Wallpapers.LIULI, { setPrefs(prefs.copy(wallpaper = Wallpapers.LIULI)) }) {
                val art = remember { liuliDefaultWallpaper(LIULI_THUMB_W, LIULI_THUMB_H) }
                Image(art, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            Wallpapers.PRESETS.forEach { p ->
                Thumb(p.label, prefs.wallpaper == p.id, { setPrefs(prefs.copy(wallpaper = p.id)) }) {
                    Image(androidx.compose.ui.res.painterResource(p.res), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                }
            }
            customImage?.let { img ->
                Thumb("自选", prefs.wallpaper == Wallpapers.CUSTOM, { setPrefs(prefs.copy(wallpaper = Wallpapers.CUSTOM)) }) {
                    Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                }
            }
            Thumb("相册", false, { pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.surfaceAlt), contentAlignment = Alignment.Center) { Icon("plus", Aioa.colors.textSecondary, 22.dp) }
            }
        }
        if (prefs.wallpaper != Wallpapers.NONE) {
            Group("压暗") { KitSegment(DIM_STEPS, prefs.wallDim, { "$it%" }, { setPrefs(prefs.copy(wallDim = it)) }) }
            Group("模糊") { KitSegment(BLUR_STEPS, BLUR_STEPS.firstOrNull { it.second == prefs.wallBlur }, { it.first }, { setPrefs(prefs.copy(wallBlur = it.second)) }) }
        }
    }
}

@Composable
private fun Thumb(label: String, selected: Boolean, onClick: () -> Unit, art: @Composable () -> Unit) {
    val c = Aioa.colors
    val shape = SquircleShape(THUMB_R)
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier.size(THUMB_W, THUMB_H).pressable(onClick).clip(shape)
                .border(if (selected) 2.dp else 0.5.dp, if (selected) c.accent else c.border, shape),
        ) { art() }
        Text(label, if (selected) c.text else c.textSecondary, 12)
    }
}
