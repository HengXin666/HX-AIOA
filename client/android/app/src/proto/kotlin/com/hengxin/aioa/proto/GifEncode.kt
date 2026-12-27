package com.hengxin.aioa.proto

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

// GIF 编码 (#2190): 照搬协议 protocol/src/v1/gif-encode.ts; 每帧整画布, 处置 2; 每帧调色板 (不超过 255 色原样, 多了 5-5-5 桶中位切分), LZW 重编码。

object GifEncode {
    private fun u(b: ByteArray, i: Int): Int = b[i].toInt() and 0xFF

    // JS Math.round: 取半向正无穷
    internal fun jsRound(v: Double): Int {
        val f = floor(v)
        return (if (v - f >= 0.5) f + 1 else f).toInt()
    }

    private fun ch(q: Int, s: Int) = (q shr s) and 31

    private class Box(val buckets: List<Int>, val count: Long)

    private fun medianCut(hist: IntArray, sums: DoubleArray, n: Int): Pair<IntArray, ShortArray> {
        val all = ArrayList<Int>()
        var total = 0L
        for (q in hist.indices) if (hist[q] != 0) {
            all.add(q)
            total += hist[q]
        }
        val boxes = ArrayList<Box>()
        boxes.add(Box(all, total))
        while (boxes.size < n) {
            var best = -1
            var bestScore = 0.0
            var axis = 0
            boxes.forEachIndexed { i, bx ->
                if (bx.buckets.size < 2) return@forEachIndexed
                for (s in intArrayOf(10, 5, 0)) {
                    var lo = 31
                    var hi = 0
                    for (q in bx.buckets) {
                        val v = ch(q, s)
                        if (v < lo) lo = v
                        if (v > hi) hi = v
                    }
                    val score = (hi - lo) * sqrt(bx.count.toDouble())
                    if (score > bestScore) {
                        bestScore = score
                        best = i
                        axis = s
                    }
                }
            }
            if (best < 0) break
            val bx = boxes[best]
            val sorted = bx.buckets.sortedWith { p, q -> ch(p, axis) - ch(q, axis) }
            var acc = 0L
            var cut = 1
            while (cut < sorted.size - 1) {
                acc += hist[sorted[cut - 1]]
                if (acc * 2 >= bx.count) break
                cut++
            }
            val a = sorted.subList(0, cut)
            val b = sorted.subList(cut, sorted.size)
            val cnt = { xs: List<Int> -> xs.fold(0L) { s, q -> s + hist[q] } }
            boxes.removeAt(best)
            boxes.add(best, Box(b, cnt(b)))
            boxes.add(best, Box(a, cnt(a)))
        }
        val pal = IntArray(boxes.size * 3)
        val map = ShortArray(hist.size) { -1 }
        boxes.forEachIndexed { i, bx ->
            var r = 0.0
            var g = 0.0
            var b = 0.0
            for (q in bx.buckets) {
                r += sums[q * 3]
                g += sums[q * 3 + 1]
                b += sums[q * 3 + 2]
                map[q] = i.toShort()
            }
            val c = max(1L, bx.count).toDouble()
            pal[i * 3] = jsRound(r / c)
            pal[i * 3 + 1] = jsRound(g / c)
            pal[i * 3 + 2] = jsRound(b / c)
        }
        return pal to map
    }

    private class Quant(val pal: IntArray, val idx: ByteArray, val transparent: Int)

    private fun quantize(px: ByteArray): Quant {
        val n = px.size / 4
        val idx = ByteArray(n)
        var hasAlpha = false
        val exact = LinkedHashMap<Int, Int>()
        var i = 0
        while (i < n && exact.size <= 256) {
            if (px[i * 4 + 3].toInt() == 0) {
                hasAlpha = true
                i++
                continue
            }
            val c = (u(px, i * 4) shl 16) or (u(px, i * 4 + 1) shl 8) or u(px, i * 4 + 2)
            if (!exact.containsKey(c)) exact[c] = exact.size
            i++
        }
        val room = if (hasAlpha) 255 else 256
        if (exact.size <= room) {
            for (j in 0 until n) hasAlpha = hasAlpha || px[j * 4 + 3].toInt() == 0
            val colors = exact.size + if (hasAlpha) 1 else 0
            val pal = IntArray(colors * 3)
            var p = 0
            for (c in exact.keys) {
                pal[p++] = c shr 16
                pal[p++] = (c shr 8) and 255
                pal[p++] = c and 255
            }
            val t = if (hasAlpha) exact.size else -1
            for (j in 0 until n) {
                idx[j] = if (px[j * 4 + 3].toInt() != 0) exact.getValue((u(px, j * 4) shl 16) or (u(px, j * 4 + 1) shl 8) or u(px, j * 4 + 2)).toByte() else t.toByte()
            }
            return Quant(pal, idx, t)
        }
        val hist = IntArray(32768)
        val sums = DoubleArray(32768 * 3)
        for (j in 0 until n) {
            if (px[j * 4 + 3].toInt() == 0) {
                hasAlpha = true
                continue
            }
            val r = u(px, j * 4)
            val g = u(px, j * 4 + 1)
            val b = u(px, j * 4 + 2)
            val q = ((r shr 3) shl 10) or ((g shr 3) shl 5) or (b shr 3)
            hist[q]++
            sums[q * 3] += r.toDouble()
            sums[q * 3 + 1] += g.toDouble()
            sums[q * 3 + 2] += b.toDouble()
        }
        val (cut, map) = medianCut(hist, sums, if (hasAlpha) 255 else 256)
        val t = if (hasAlpha) cut.size / 3 else -1
        val pal = if (hasAlpha) cut + intArrayOf(0, 0, 0) else cut
        for (j in 0 until n) {
            if (px[j * 4 + 3].toInt() == 0) {
                idx[j] = t.toByte()
                continue
            }
            idx[j] = map[((u(px, j * 4) shr 3) shl 10) or ((u(px, j * 4 + 1) shr 3) shl 5) or (u(px, j * 4 + 2) shr 3)].toByte()
        }
        return Quant(pal, idx, t)
    }

    private fun lzwEncode(w: java.io.ByteArrayOutputStream, idx: ByteArray, minSize: Int) {
        w.write(minSize)
        val clear = 1 shl minSize
        val eoi = clear + 1
        var size = minSize + 1
        var next = eoi + 1
        val dict = HashMap<Int, Int>()
        val block = java.io.ByteArrayOutputStream()
        var acc = 0
        var bits = 0
        fun emit(code: Int) {
            acc = acc or (code shl bits)
            bits += size
            while (bits >= 8) {
                block.write(acc and 255)
                acc = acc ushr 8
                bits -= 8
                if (block.size() == 255) {
                    w.write(255)
                    block.writeTo(w)
                    block.reset()
                }
            }
        }
        emit(clear)
        var prefix = idx[0].toInt() and 0xFF
        for (i in 1 until idx.size) {
            val k = idx[i].toInt() and 0xFF
            val key = (prefix shl 8) or k
            val hit = dict[key]
            if (hit != null) {
                prefix = hit
                continue
            }
            emit(prefix)
            if (next < 4096) {
                dict[key] = next++
                if (next > 1 shl size && size < 12) size++
            } else {
                emit(clear)
                dict.clear()
                size = minSize + 1
                next = eoi + 1
            }
            prefix = k
        }
        emit(prefix)
        emit(eoi)
        if (bits > 0) block.write(acc and 255)
        val rest = block.toByteArray()
        var i = 0
        while (i < rest.size) {
            val len = min(255, rest.size - i)
            w.write(len)
            w.write(rest, i, len)
            i += 255
        }
        w.write(0)
    }

    /** 编码成 GIF89a (每帧整画布, 处置 2); 同协议 gifEncode。 */
    fun encode(frames: List<GifFrame>, width: Int, height: Int, loop: Int = 0): ByteArray {
        val w = java.io.ByteArrayOutputStream()
        fun u16(v: Int) {
            w.write(v and 255)
            w.write((v shr 8) and 255)
        }
        w.write(byteArrayOf(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))
        u16(width)
        u16(height)
        w.write(0)
        w.write(0)
        w.write(0)
        if (frames.size > 1) {
            w.write(byteArrayOf(0x21, 0xff.toByte(), 11))
            w.write("NETSCAPE2.0".toByteArray(Charsets.ISO_8859_1))
            w.write(3)
            w.write(1)
            u16(loop)
            w.write(0)
        }
        for (f in frames) {
            val q = quantize(f.rgba)
            val colors = q.pal.size / 3
            var bitsN = 1
            while (1 shl bitsN < colors) bitsN++
            w.write(0x21)
            w.write(0xf9)
            w.write(4)
            w.write((2 shl 2) or if (q.transparent >= 0) 1 else 0)
            u16(f.delay)
            w.write(max(0, q.transparent))
            w.write(0)
            w.write(0x2c)
            u16(0)
            u16(0)
            u16(width)
            u16(height)
            w.write(0x80 or (bitsN - 1))
            for (v in q.pal) w.write(v)
            for (i in colors until (1 shl bitsN)) {
                w.write(0)
                w.write(0)
                w.write(0)
            }
            lzwEncode(w, q.idx, max(2, bitsN))
        }
        w.write(0x3b)
        return w.toByteArray()
    }
}
