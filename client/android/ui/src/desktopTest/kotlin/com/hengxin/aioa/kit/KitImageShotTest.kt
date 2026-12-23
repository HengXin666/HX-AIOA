package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 头像与图片三件 (#535): 手机宽 412 dp, 2 倍出图, 深色铺内置壁纸 (同 OverlayShotTest); 对话框类只画内容 (Body), 不开窗口
private const val W = 412
private const val H = 820
private const val SCALE = 2f
private const val WALL_DIM = 0.35f
private const val SETTLE_MS = 800L
private const val OUT = "build/outputs/roborazzi/kit-image"

private object NoSource : KitImageSource {
    override suspend fun pick(multiple: Boolean): List<KitSourceImage> = emptyList()
    override suspend fun encode(bitmap: ImageBitmap, format: KitImageFormat, quality: Int) = ByteArray(0)
}

/** 横幅风景: 上下两色带一个圆, 看得出裁到哪。 */
private fun landscape(w: Int = 1200, h: Int = 800): ImageBitmap = ImageBitmap(w, h).also { img ->
    val c = Canvas(img)
    c.drawRect(0f, 0f, w.toFloat(), h * 0.6f, Paint().apply { color = Color.hsv(205f, 0.45f, 0.85f) })
    c.drawRect(0f, h * 0.6f, w.toFloat(), h.toFloat(), Paint().apply { color = Color.hsv(130f, 0.4f, 0.55f) })
    c.drawCircle(androidx.compose.ui.geometry.Offset(w * 0.7f, h * 0.3f), h * 0.12f, Paint().apply { color = Color.hsv(45f, 0.7f, 0.98f) })
}

// 同 App 根上的 core:image-share (ui/ImageShare.kt)
private val SHARE: KitImageMenuAdvice = { _, next -> next() + listOf(KitMenuItem("分享", "share-2"), KitMenuItem("用其他应用打开", "external-link")) }

private fun picked(i: Int) = samplePhoto(i).let { KitPicked(ByteArray(0), "image/jpeg", it.width, it.height, it, "p$i.jpg") }

class KitImageShotTest {
    private fun shot(name: String, h: Int = H, dark: Boolean = true, content: @Composable BoxScope.() -> Unit) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) {
                        KitImagePicker(NoSource) { CompositionLocalProvider(LocalKitImageMenu provides listOf(SHARE)) { Box(Modifier.fillMaxSize()) { content() } } }
                    }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += 100L }
        File(OUT).mkdirs()
        File(OUT, "$name.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test
    fun 头像四态() = shot("avatar-edit", 360) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            KitEntityHead("产品组", sub = "点开看大图, 长按更换", size = KitEntitySize.Page) {
                KitAvatarEdit(Face.Place(PlaceKind.GROUP, samplePhoto(2)), KitEntitySize.Page.face, "群头像", onSave = {})
            }
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
                KitAvatarEdit(Face.Person(samplePhoto(1)), 64.dp, "头像", onSave = {})
                KitAvatarEdit(Face.Person(null), 64.dp, "头像", onSave = {})
                KitAvatarEdit(Face.Person(samplePhoto(3)), 64.dp, "头像", onSave = {}, progress = 0.4f)
                KitAvatarEdit(Face.Place(PlaceKind.WORKSPACE, null), 64.dp, "工作区头像", onSave = null)
            }
            Text("能改有图 / 能改没图 / 上传中 40% / 只读没图", Aioa.colors.textSecondary, 12)
        }
    }

    @Test
    fun 看头像大图() = shot("viewer-avatar") {
        KitImageViewerBody(listOf(KitImage(samplePhoto(1), "头像")), 0, {}, listOf(KitViewerAction("更换", "image") {}), round = true)
    }

    @Test
    fun 看消息图片() = shot("viewer-image") {
        KitImageViewerBody(listOf(KitImage(landscape(), "a"), KitImage(null, "b")), 0, {}, listOf(KitViewerAction("保存", "download") {}))
    }

    // #1090: 点图在 App 内打开 / 双击放大 / 右上 ⋯ 是分享入口, 亮暗各一张
    private val three = listOf(KitImage(landscape(), "a"), KitImage(samplePhoto(2), "b"), KitImage(samplePhoto(4), "c"))

    @Test
    fun 看图_打开_放大_菜单() = listOf(true, false).forEach { dark ->
        val tag = if (dark) "dark" else "light"
        shot("viewer-open-$tag", dark = dark) { KitImageViewerBody(three, 0, {}) }
        shot("viewer-zoom-$tag", dark = dark) { KitImageViewerBody(three, 0, {}, zoom = KIT_ZOOM_DOUBLE) }
        shot("viewer-menu-$tag", dark = dark) { KitImageViewerBody(three, 0, {}, menu = { listOf(KitMenuItem("分享链接", "link")) }, menuOpen = true) }
    }

    @Test
    fun 裁剪头像() = shot("crop-avatar") { KitImageCropBody(landscape(), KitCrop.Avatar, 1f, {}, {}) }

    @Test
    fun 裁剪壁纸() = shot("crop-screen") { KitImageCropBody(landscape(), KitCrop.Screen, W.toFloat() / H, {}, {}) }

    @Test
    fun 消息图片预览() = shot("review") {
        val shape = RoundedCornerShape(Liuli.radius)
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).overlayGlass(shape, OverlayTier.sheet)) {
            KitImageReviewBody(listOf(picked(0), picked(1), picked(4), picked(5)), {}, {}, {})
        }
    }
}
