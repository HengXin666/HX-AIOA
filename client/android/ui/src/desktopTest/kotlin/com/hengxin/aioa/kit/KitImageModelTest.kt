package com.hengxin.aioa.kit

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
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
    fun 看图缩放() {
        assertEquals(KIT_ZOOM_DOUBLE, kitDoubleTapScale(1f))
        assertEquals(1f, kitDoubleTapScale(2f))
        assertEquals(Offset.Zero, kitClampPan(Offset(50f, 50f), 1f, Size(100f, 100f)))
        assertEquals(Offset(-50f, -50f), kitZoomAround(Offset.Zero, Offset(50f, 50f), 1f, 2f))
    }

    @Test
    fun 选图管线_头像必裁并缩到256() = runBlocking {
        val host = FakeSource(listOf(KitSourceImage(ImageBitmap(800, 400), "image/jpeg", "p.jpg")))
        val state = KitImagePickerState(host)
        val job = async { state.pick(KitPickOptions(KitCrop.Avatar)) }
        while (state.ask == null) yield()
        val ask = state.ask!!
        assertEquals(1f, ask.aspect)
        ask.done.complete(ImageBitmap(400, 400))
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

    private class FakeSource(val list: List<KitSourceImage>) : KitImageSource {
        val encoded = mutableListOf<Pair<KitImageFormat, Int>>()
        override suspend fun pick(multiple: Boolean) = list
        override suspend fun encode(bitmap: ImageBitmap, format: KitImageFormat, quality: Int): ByteArray {
            encoded += format to quality
            return ByteArray(1)
        }
    }
}
