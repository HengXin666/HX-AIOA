package com.hengxin.aioa.proto

import kotlin.math.min

// GIF 解码 (#2190): 照搬协议 protocol/src/v1/gif-decode.ts; LZW 解出索引, 按处置方式 (1 留, 2 清成透明, 3 退回上一帧) 合成整画布。

/** 一帧整画布, RGBA 每通道 0..255 存成有符号字节 (读时 and 0xFF); delay 单位 1/100 秒。 */
class GifFrame(val rgba: ByteArray, var delay: Int)

object GifDecode {
    private const val MAX_CANVAS_PX = 4096 * 4096
    private const val MAX_DECODE_PX = 400_000_000L
    private const val MAX_FRAMES = 1000

    private fun u(b: ByteArray, i: Int): Int = b[i].toInt() and 0xFF

    fun isGif(b: ByteArray): Boolean = b.size > 6 && b[0] == 0x47.toByte() && b[1] == 0x49.toByte() && b[2] == 0x46.toByte() && b[3] == 0x38.toByte()

    /** 只扫结构数帧, 不解 LZW (定抽帧步长, 判断要不要当动图)。 */
    fun countFrames(src: ByteArray): Int {
        if (!isGif(src)) return 0
        return runCatching {
            val r = Reader(src)
            r.p = 10
            val packed = r.u8()
            r.p = 13 + if (packed and 0x80 != 0) 3 * (1 shl ((packed and 7) + 1)) else 0
            var n = 0
            while (r.p < src.size) {
                val t = r.u8()
                if (t == 0x3b) break
                if (t == 0x21) {
                    r.u8()
                    r.skipBlocks()
                } else if (t == 0x2c) {
                    r.p += 8
                    val ip = r.u8()
                    if (ip and 0x80 != 0) r.p += 3 * (1 shl ((ip and 7) + 1))
                    r.u8()
                    r.skipBlocks()
                    n++
                } else break
            }
            n
        }.getOrDefault(0)
    }



    private class Reader(val b: ByteArray) {
        var p = 0
        fun u8(): Int {
            if (p >= b.size) throw IllegalArgumentException("GIF 数据不完整")
            return b[p++].toInt() and 0xFF
        }
        fun u16(): Int {
            val lo = u8()
            return lo or (u8() shl 8)
        }
        fun bytes(n: Int): ByteArray {
            if (p + n > b.size) throw IllegalArgumentException("GIF 数据不完整")
            return b.copyOfRange(p, p + n).also { p += n }
        }
        fun blocks(): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            var n = u8()
            while (n != 0) {
                out.write(bytes(n))
                n = u8()
            }
            return out.toByteArray()
        }
        fun skipBlocks() {
            var n = u8()
            while (n != 0) {
                p += n
                n = u8()
            }
        }
    }

    private fun lzwDecode(data: ByteArray, minSize: Int, count: Int): ByteArray {
        val out = ByteArray(count)
        val clear = 1 shl minSize
        val eoi = clear + 1
        val prefix = ShortArray(4096)
        val suffix = ByteArray(4096)
        val first = ByteArray(4096)
        val stack = ByteArray(4097)
        for (i in 0 until clear) {
            suffix[i] = i.toByte()
            first[i] = i.toByte()
        }
        var size = minSize + 1
        var next = eoi + 1
        var prev = -1
        var bits = 0
        var acc = 0
        var o = 0
        var i = 0
        while (i < data.size && o < count) {
            while (bits < size && i < data.size) {
                acc = acc or ((data[i++].toInt() and 0xFF) shl bits)
                bits += 8
            }
            if (bits < size) break
            val code = acc and ((1 shl size) - 1)
            acc = acc ushr size
            bits -= size
            if (code == clear) {
                size = minSize + 1
                next = eoi + 1
                prev = -1
                continue
            }
            if (code == eoi) break
            var sp = 0
            var cur = code
            if (code >= next) {
                if (prev < 0) break
                stack[sp++] = first[prev]
                cur = prev
            }
            while (cur >= clear) {
                stack[sp++] = suffix[cur]
                cur = prefix[cur].toInt()
            }
            stack[sp++] = cur.toByte()
            while (sp > 0 && o < count) out[o++] = stack[--sp]
            if (prev >= 0 && next < 4096) {
                prefix[next] = prev.toShort()
                suffix[next] = cur.toByte()
                first[next] = first[prev]
                next++
                if (next == 1 shl size && size < 12) size++
            }
            prev = code
        }
        return out
    }

    private fun deinterlace(px: ByteArray, w: Int, h: Int): ByteArray {
        val out = ByteArray(px.size)
        var row = 0
        for ((start, step) in listOf(0 to 8, 4 to 8, 2 to 4, 1 to 2)) {
            var y = start
            while (y < h) {
                System.arraycopy(px, row * w, out, y * w, w)
                row++
                y += step
            }
        }
        return out
    }

    /** 逐帧解出合成后的整画布 (RGBA, 回调里的数组下一帧会被改写), 返回循环次数。 */
    fun decode(src: ByteArray, onFrame: (GifFrame, Int, Int) -> Unit): Int {
        if (!isGif(src)) throw IllegalArgumentException("不是 GIF 图片")
        val r = Reader(src)
        r.p = 6
        val width = r.u16()
        val height = r.u16()
        if (width == 0 || height == 0 || width.toLong() * height > MAX_CANVAS_PX) throw IllegalArgumentException("GIF 尺寸太大")
        val packed = r.u8()
        r.u8()
        r.u8()
        val gct = if (packed and 0x80 != 0) r.bytes(3 * (1 shl ((packed and 7) + 1))) else null
        val canvas = ByteArray(width * height * 4)
        var saved: ByteArray? = null
        var loop = 0
        var frames = 0
        var disposal = 0
        var transparent = -1
        var delay = 0
        var pending: IntArray? = null // disposal, x, y, w, h
        while (true) {
            val t = if (r.p < src.size) r.u8() else 0x3b
            if (t == 0x3b) break
            if (t == 0x21) {
                val label = r.u8()
                if (label == 0xf9) {
                    val body = r.blocks()
                    val b0 = u(body, 0)
                    disposal = (b0 shr 2) and 7
                    transparent = if (b0 and 1 != 0) u(body, 3) else -1
                    delay = u(body, 1) or (u(body, 2) shl 8)
                } else if (label == 0xff) {
                    val id = r.blocks()
                    val tag = String(id.copyOfRange(0, min(11, id.size)), Charsets.ISO_8859_1)
                    if ((tag == "NETSCAPE2.0" || tag == "ANIMEXTS1.0") && id.size >= 14) loop = u(id, 12) or (u(id, 13) shl 8)
                } else r.skipBlocks()
                continue
            }
            if (t != 0x2c) throw IllegalArgumentException("GIF 数据损坏")
            if (++frames > MAX_FRAMES || frames.toLong() * width * height > MAX_DECODE_PX) throw IllegalArgumentException("GIF 帧数太多")
            val x = r.u16()
            val y = r.u16()
            val w = r.u16()
            val h = r.u16()
            val ip = r.u8()
            val lct = if (ip and 0x80 != 0) r.bytes(3 * (1 shl ((ip and 7) + 1))) else null
            val minSize = r.u8()
            if (minSize < 2 || minSize > 11) throw IllegalArgumentException("GIF 数据损坏")
            var px = lzwDecode(r.blocks(), minSize, w * h)
            if (ip and 0x40 != 0) px = deinterlace(px, w, h)
            val pal = lct ?: gct ?: throw IllegalArgumentException("GIF 缺调色板")
            pending?.let { pd ->
                if (pd[0] == 2) clearRect(canvas, width, height, pd)
                else if (pd[0] == 3) saved?.let { System.arraycopy(it, 0, canvas, 0, canvas.size) }
            }
            if (disposal == 3) saved = canvas.copyOf()
            for (j in 0 until h) {
                val cy = y + j
                if (cy >= height) break
                for (i in 0 until w) {
                    val cx = x + i
                    if (cx >= width) break
                    val k = px[j * w + i].toInt() and 0xFF
                    if (k == transparent || k * 3 + 2 >= pal.size) continue
                    val o = (cy * width + cx) * 4
                    canvas[o] = pal[k * 3]
                    canvas[o + 1] = pal[k * 3 + 1]
                    canvas[o + 2] = pal[k * 3 + 2]
                    canvas[o + 3] = 0xFF.toByte()
                }
            }
            onFrame(GifFrame(canvas, delay), width, height)
            pending = intArrayOf(disposal, x, y, w, h)
            disposal = 0
            transparent = -1
            delay = 0
        }
        if (frames == 0) throw IllegalArgumentException("GIF 里没有图像")
        return loop
    }

    private fun clearRect(c: ByteArray, w: Int, h: Int, r: IntArray) {
        for (y in r[2] until min(h, r[2] + r[4])) {
            val from = (y * w + r[1]) * 4
            val to = (y * w + min(w, r[1] + r[3])) * 4
            if (to > from) c.fill(0, from, to)
        }
    }

}
