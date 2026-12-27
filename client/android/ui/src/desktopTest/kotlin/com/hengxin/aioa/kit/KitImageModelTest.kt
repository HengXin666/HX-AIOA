package com.hengxin.aioa.kit

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import com.hengxin.hxui.*
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 选图规格, 头像手势, 裁剪换算 (#535, image.md 第 1, 2 节; 与 Web image-pick-model.check.ts 同例)。 */
class KitImageModelTest {
    @Test
    fun 头像手势表() {
        assertEquals(KitFaceAct.View, kitFaceAction(KitFaceGesture.Tap, editable = true, hasImage = true))
        assertEquals(KitFaceAct.Change, kitFaceAction(KitFaceGesture.Tap, editable = true, hasImage = false))
        assertEquals(KitFaceAct.Change, kitFaceAction(KitFaceGesture.Press, editable = true, hasImage = true))
        assertEquals(KitFaceAct.View, kitFaceAction(KitFaceGesture.Press, editable = false, hasImage = true))
        assertNull(kitFaceAction(KitFaceGesture.Tap, editable = false, hasImage = false))
        assertNull(kitFaceAction(KitFaceGesture.Press, editable = false, hasImage = false))
    }

    @Test
    fun 规格与多选() {
        assertEquals(KitCropMode.Must, kitCropSpec(KitCrop.Avatar).mode)
        assertEquals(256, kitCropSpec(KitCrop.Avatar).edge)
        assertEquals(false, kitAllowMultiple(KitPickOptions(KitCrop.Avatar, multiple = true)))
        assertEquals(false, kitAllowMultiple(KitPickOptions(KitCrop.Screen, multiple = true)))
        assertEquals(true, kitAllowMultiple(KitPickOptions(KitCrop.Optional, multiple = true)))
        assertEquals(IntSize(256, 256), kitOutputSize(KitCrop.Avatar, 1000, 600))
        assertEquals(IntSize(2048, 1024), kitOutputSize(KitCrop.Optional, 4096, 2048))
        assertEquals(IntSize(300, 200), kitFitWithin(300, 200, 2048))
    }

    @Test
    fun 输出格式() {
        assertEquals(KitImageFormat.Webp, kitOutputFormat(KitCrop.Avatar, "image/jpeg"))
        assertEquals(KitImageFormat.Jpeg, kitOutputFormat(KitCrop.Screen, "image/jpeg"))
        assertEquals(KitImageFormat.Webp, kitOutputFormat(KitCrop.Optional, "image/png"))
        assertNull(kitOutputFormat(KitCrop.Optional, "image/gif"))
        assertEquals(KitImageFormat.Webp, kitOutputFormat(KitCrop.Avatar, "image/gif"))
        assertEquals("a.webp", kitRenamed("a.png", "webp"))
        assertEquals("image.jpg", kitRenamed("", "jpg"))
    }

    @Test
    fun 取景比例与裁剪框() {
        assertEquals(1f, kitCropAspect(KitCrop.Avatar, IntSize(400, 800), IntSize(30, 10)))
        assertEquals(0.5f, kitCropAspect(KitCrop.Screen, IntSize(400, 800), IntSize(30, 10)))
        assertEquals(3f, kitCropAspect(KitCrop.Optional, IntSize(400, 800), IntSize(30, 10)))
        val frame = kitFrameIn(Size(448f, 848f), 1f, 24f)
        assertEquals(Size(400f, 400f), frame)
        val img = IntSize(800, 400)
        val s = kitCoverScale(img, frame)
        assertEquals(1f, s)
        // 居中不动: 取中间的正方形
        assertEquals(IntRect(200, 0, 600, 400), kitCropRect(img, s, Offset.Zero, frame))
        // 往右拖到头: 取最左边; 拖过头被限住
        val right = kitClampCover(Offset(1000f, 0f), img, s, frame)
        assertEquals(Offset(200f, 0f), right)
        assertEquals(IntRect(0, 0, 400, 400), kitCropRect(img, s, right, frame))
    }

    @Test
    fun 裁剪区域_拖动后不居中且方框严格正方() {
        val frame = Size(400f, 400f)
        // 放大到 2 倍 (cover 0.5) 后图往右下拖: 取的是偏左上的一块
        assertEquals(IntRect(100, 150, 500, 550), kitCropRect(IntSize(800, 800), 1f, Offset(100f, 50f), frame))
        // 缩放比 cover 略小 (浮点误差): 宽被图宽夹住时高也要跟着, 不能出 333x334
        val r = kitCropRect(IntSize(333, 500), 400f / 333.6f, Offset.Zero, frame)
        assertEquals(r.width, r.height)
        assertEquals(333, r.width)
        assertTrue(r.left >= 0 && r.top >= 0 && r.right <= 333 && r.bottom <= 500)
        // 高先碰到图边时宽跟着收
        val t = kitCropRect(IntSize(500, 333), 400f / 333.6f, Offset.Zero, frame)
        assertEquals(IntSize(333, 333), IntSize(t.width, t.height))
        assertTrue(t.right <= 500 && t.bottom <= 333)
    }

    @Test
    fun 看图缩放() {
        assertEquals(KIT_ZOOM_DOUBLE, kitDoubleTapScale(1f))
        assertEquals(1f, kitDoubleTapScale(2f))
        assertEquals(Offset.Zero, kitClampPan(Offset(50f, 50f), 1f, Size(100f, 100f)))
        assertEquals(Offset(-50f, -50f), kitZoomAround(Offset.Zero, Offset(50f, 50f), 1f, 2f))
    }

    @Test
    fun 没放大时横滑够远才翻页() {
        assertEquals(1, kitSwipeStep(-80f, 64f))
        assertEquals(-1, kitSwipeStep(80f, 64f))
        assertEquals(0, kitSwipeStep(30f, 64f))
    }

    @Test
    fun 看图菜单切面按层叠加_后挂的在外层_可短路() {
        val img = KitImage(null, "a")
        val share: KitImageMenuAdvice = { _, next -> next() + KitMenuItem("分享") }
        val drop: KitImageMenuAdvice = { _, next -> next().filter { it.label != "分享" } }
        val mine: KitImageMenuAdvice = { i, next -> if (i.alt == "a") next() + KitMenuItem("识别文字") else next() }
        val base = listOf(KitMenuItem("分享链接"))
        assertEquals(listOf("分享链接", "分享", "识别文字"), kitImageMenu(img, base, listOf(share, mine)).map { it.label })
        assertEquals(listOf("分享链接"), kitImageMenu(img, base, listOf(share, drop)).map { it.label })
        assertEquals(listOf("分享链接"), kitImageMenu(KitImage(null, "b"), base, listOf(mine)).map { it.label })
        assertEquals(base, kitImageMenu(img, base, emptyList()))
    }

    @Test
    fun 选图管线_头像必裁并缩到256() = runBlocking {
        val host = FakeSource(listOf(KitSourceImage(ImageBitmap(800, 400), "image/jpeg", "p.jpg")))
        val state = KitImagePickerState(host)
        val job = async { state.pick(KitPickOptions(KitCrop.Avatar)) }
        while (state.ask == null) yield()
        val ask = state.ask!!
        assertEquals(1f, ask.aspect)
        ask.done.complete(KitCut(ImageBitmap(400, 400), IntRect(0, 0, 400, 400), animate = false))
        val out = job.await()
        assertEquals(1, out.size)
        assertEquals(256, out[0].width)
        assertEquals("image/webp", out[0].mime)
        assertEquals("p.webp", out[0].name)
        assertEquals(KitImageFormat.Webp to 90, host.encoded.single())
    }

    @Test
    fun 选图管线_取消裁剪给空表() = runBlocking {
        val state = KitImagePickerState(FakeSource(listOf(KitSourceImage(ImageBitmap(10, 10), "image/png", "a.png"))))
        val job = async { state.pick(KitPickOptions(KitCrop.Screen)) }
        while (state.ask == null) yield()
        state.ask!!.done.complete(null)
        assertTrue(job.await().isEmpty())
        assertNull(state.ask)
    }

    @Test
    fun 选图管线_原样不裁_GIF不动() = runBlocking {
        val gif = byteArrayOf(1, 2, 3)
        val host = FakeSource(listOf(KitSourceImage(ImageBitmap(10, 10), "image/gif", "a.gif", gif), KitSourceImage(ImageBitmap(4000, 1000), "image/jpeg", "b.jpg")))
        val out = KitImagePickerState(host).pick(KitPickOptions(KitCrop.None, multiple = true))
        assertEquals(2, out.size)
        assertTrue(out[0].bytes === gif)
        assertEquals(IntSize(2048, 512), IntSize(out[1].width, out[1].height))
        assertEquals("image/jpeg", out[1].mime)
    }

    @Test
    fun 选图管线_头像选GIF保留动画() = runBlocking {
        val gif = byteArrayOf(0x47, 0x49, 0x46, 0x38)
        val host = FakeSource(listOf(KitSourceImage(ImageBitmap(800, 400), "image/gif", "a.gif", gif)), animatedOut = byteArrayOf(9))
        val state = KitImagePickerState(host)
        val job = async { state.pick(KitPickOptions(KitCrop.Avatar, animated = true)) }
        while (state.ask == null) yield()
        assertTrue(state.ask!!.animated)
        state.ask!!.done.complete(KitCut(ImageBitmap(400, 400), IntRect(100, 0, 500, 400), animate = true))
        val out = job.await().single()
        assertEquals("image/gif", out.mime)
        assertEquals("a.gif", out.name)
        assertEquals(256, out.width)
        assertEquals(Triple(IntRect(100, 0, 500, 400), IntSize(800, 400), 256), host.cropped.single())
        assertTrue(host.encoded.isEmpty())
    }

    @Test
    fun 选图管线_关掉保留动画或没开动画存静图() = runBlocking {
        val gif = byteArrayOf(0x47, 0x49, 0x46, 0x38)
        for (opts in listOf(KitPickOptions(KitCrop.Avatar, animated = true) to false, KitPickOptions(KitCrop.Avatar) to true)) {
            val host = FakeSource(listOf(KitSourceImage(ImageBitmap(800, 400), "image/gif", "a.gif", gif)), animatedOut = byteArrayOf(9))
            val state = KitImagePickerState(host)
            val job = async { state.pick(opts.first) }
            while (state.ask == null) yield()
            assertEquals(opts.first.animated, state.ask!!.animated)
            state.ask!!.done.complete(KitCut(ImageBitmap(400, 400), IntRect(0, 0, 400, 400), animate = opts.second))
            assertEquals("image/webp", job.await().single().mime)
            assertTrue(host.cropped.isEmpty())
        }
    }

    @Test
    fun 选图管线_平台裁不了退回静图() = runBlocking {
        val host = FakeSource(listOf(KitSourceImage(ImageBitmap(800, 400), "image/gif", "a.gif", byteArrayOf(1))), animatedOut = null)
        val state = KitImagePickerState(host)
        val job = async { state.pick(KitPickOptions(KitCrop.Avatar, animated = true)) }
        while (state.ask == null) yield()
        state.ask!!.done.complete(KitCut(ImageBitmap(400, 400), IntRect(0, 0, 400, 400), animate = true))
        assertEquals("image/webp", job.await().single().mime)
        assertEquals(1, host.cropped.size)
    }

    private class FakeSource(val list: List<KitSourceImage>, val animatedOut: ByteArray? = null) : KitImageSource {
        val encoded = mutableListOf<Pair<KitImageFormat, Int>>()
        val cropped = mutableListOf<Triple<IntRect, IntSize, Int>>()
        override suspend fun pick(multiple: Boolean) = list
        override suspend fun cropAnimated(raw: ByteArray, rect: IntRect, size: IntSize, edge: Int): ByteArray? {
            cropped += Triple(rect, size, edge)
            return animatedOut
        }
        override suspend fun encode(bitmap: ImageBitmap, format: KitImageFormat, quality: Int): ByteArray {
            encoded += format to quality
            return ByteArray(1)
        }
    }
}
