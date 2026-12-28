package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** GIF 动态头像裁剪 (#2190): 与协议 gifCrop 同输入逐字节同输出; 样例由 tools/gen-gif-crop.ts 跑协议实现生成。 */
class GifCropTest {
    private val dir = File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }, "protocol/fixtures/gif-crop")

    private fun sha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

    @Test
    fun cropsLikeProtocolByteForByte() {
        val cases = JSONObject(File(dir, "cases.json").readText()).getJSONArray("cases")
        assertTrue(cases.length() >= 7)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val src = File(dir, c.getString("src")).readBytes()
            val crop = c.getJSONObject("crop").let { GifCropRect(it.getDouble("x"), it.getDouble("y"), it.getDouble("side")) }
            val name = c.getString("name")
            assertEquals(c.getInt("frames"), GifDecode.countFrames(src), name)
            if (c.has("error")) {
                val e = assertFailsWith<GifTooLarge>(name) { GifCrop.crop(src, crop, c.getInt("edge"), c.getInt("maxBytes")) }
                assertEquals(c.getString("error"), e.message, name)
                continue
            }
            val out = GifCrop.crop(src, crop, c.getInt("edge"), c.getInt("maxBytes"))
            val want = c.getJSONObject("out")
            assertEquals(want.getInt("size"), out.size, name)
            assertEquals(want.getInt("frames"), GifDecode.countFrames(out), name)
            assertEquals(want.getString("sha256"), sha(out), name)
        }
    }

    @Test
    fun stillImagesAndJunkAreNotAnimated() {
        assertEquals(1, GifDecode.countFrames(File(dir, "c.gif").readBytes()))
        assertEquals(0, GifDecode.countFrames(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0, 0, 0)))
        assertEquals(0, GifDecode.countFrames("GIF89a".toByteArray() + ByteArray(3)))
    }

    @Test
    fun 取景矩形按GIF画布换算() {
        // 逻辑屏幕 1000x500 的 GIF, 摆正位图降到 800x400: 位图上 (100, 0) 400 见方 -> 画布上 (125, 0) 500 见方
        val head = byteArrayOf(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, (1000 and 0xFF).toByte(), (1000 shr 8).toByte(), (500 and 0xFF).toByte(), (500 shr 8).toByte())
        assertEquals(GifCropRect(125.0, 0.0, 500.0), GifCrop.rectOn(head, 100, 0, 400, 400, 800, 400))
        assertEquals(null, GifCrop.rectOn("PNG".toByteArray() + ByteArray(8), 0, 0, 1, 1, 1, 1))
        assertEquals(null, GifCrop.rectOn(head, 0, 0, 1, 1, 0, 1))
    }
}
