package com.hengxin.aioa.proto

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.sqrt

// GIF 动态头像的解码, 裁剪, 重编码 (#2190): 照搬协议 protocol/src/v1/gif-decode.ts gif-encode.ts gif-crop.ts, 同样输入逐字节同样输出 (GifCropTest 读共享样例 protocol/fixtures/gif-crop)。
// 切点 ui.avatar.crop 的 core: 多帧 GIF 逐帧按取景方框缩到边长, 保留延时与循环; 超上限先降边长, 再隔帧合并延时。

/** 一帧整画布, RGBA 每通道 0..255 存成有符号字节 (读时 and 0xFF); delay 单位 1/100 秒。 */
class GifFrame(val rgba: ByteArray, var delay: Int)

data class GifCropRect(val x: Double, val y: Double, val side: Double)

class GifTooLarge(message: String) : IllegalStateException(message)

object GifCrop {
    /** 同协议 GIF_AVATAR_EDGES: 256 放不下依次试这些 */
    val EDGES = intArrayOf(256, 192, 128)
    private const val MAX_SKIP = 4
    private const val KEEP_FRAMES = 120
    private const val MAX_CANVAS_PX = 4096 * 4096
    private const val MAX_DECODE_PX = 400_000_000L
    private const val MAX_FRAMES = 1000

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

    /** 把取景框夹进画布, 边长至少 1 (同协议 clampCrop, Math.round 是向上取半)。 */
    fun clamp(c: GifCropRect, width: Int, height: Int): IntArray {
        val side = max(1, min(jsRound(c.side), min(width, height)))
        val x = min(max(0, jsRound(c.x)), width - side)
        val y = min(max(0, jsRound(c.y)), height - side)
        return intArrayOf(x, y, side)
    }

    /** 裁出方形动图头像: 不超过 maxBytes; 先按 edge, 放不下降边长, 再隔帧合并; 都不行抛 [GifTooLarge]。 */
    fun crop(src: ByteArray, crop: GifCropRect, edge: Int, maxBytes: Int): ByteArray {
        val pre = max(1, ceil(countFrames(src).toDouble() / KEEP_FRAMES).toInt())
        val kept = ArrayList<GifFrame>()
        var seen = 0
        var base = 0
        val loop = decode(src) { f, w, h ->
            val c = clamp(crop, w, h)
            if (seen++ % pre == 0) {
                base = min(edge, c[2])
                kept.add(GifFrame(sample(f.rgba, w, h, c[0].toDouble(), c[1].toDouble(), c[2].toDouble(), base), f.delay))
            } else kept[kept.size - 1].delay += f.delay
        }
        val edges = listOf(base) + EDGES.filter { it < base }
        val scaled = HashMap<Int, List<GifFrame>>()
        scaled[base] = kept
        fun at(e: Int) = scaled.getOrPut(e) { kept.map { GifFrame(sample(it.rgba, base, base, 0.0, 0.0, base.toDouble(), e), it.delay) } }
        var smallest = Int.MAX_VALUE
        var step = 1
        while (step <= MAX_SKIP) {
            if (step > 1 && kept.size < 2) break
            for (e in edges) {
                val out = encode(thin(at(e), step), e, e, loop)
                if (out.size <= maxBytes) return out
                smallest = min(smallest, out.size)
            }
            step *= 2
        }
        throw GifTooLarge("动图压到最小仍有 ${ceil(smallest / 1024.0).toInt()}KB, 超过 ${maxBytes / 1024}KB, 换一张短一点的")
    }

    // JS Math.round: 取半向正无穷
    private fun jsRound(v: Double): Int {
        val f = floor(v)
        return (if (v - f >= 0.5) f + 1 else f).toInt()
    }

    // Uint8ClampedArray 赋值: 夹到 0..255, 取半到偶数 (kotlin.math.round 就是取半到偶数)
    private fun clamped(v: Double): Byte = round(v.coerceIn(0.0, 255.0)).toInt().toByte()

    private fun u(b: ByteArray, i: Int): Int = b[i].toInt() and 0xFF

    /** 方框按面积平均缩到 edge x edge; 不透明的像素不到一半时当透明。 */
    private fun sample(c: ByteArray, w: Int, h: Int, cx: Double, cy: Double, side: Double, edge: Int): ByteArray {
        val out = ByteArray(edge * edge * 4)
        val k = side / edge
        for (oy in 0 until edge) {
            val y0 = cy + oy * k
            val y1 = y0 + k
            val ya = max(0, floor(y0).toInt())
            val yb = min(h, max(ya + 1, ceil(y1).toInt()))
            for (ox in 0 until edge) {
                val x0 = cx + ox * k
                val x1 = x0 + k
                val xa = max(0, floor(x0).toInt())
                val xb = min(w, max(xa + 1, ceil(x1).toInt()))
                var r = 0.0
                var g = 0.0
                var b = 0.0
                var a = 0
                var n = 0
                for (y in ya until yb) {
                    for (x in xa until xb) {
                        val i = (y * w + x) * 4
                        n++
                        if (c[i + 3].toInt() == 0) continue
                        r += u(c, i)
                        g += u(c, i + 1)
                        b += u(c, i + 2)
                        a++
                    }
                }
                val o = (oy * edge + ox) * 4
                if (n > 0 && a * 2 >= n) {
                    out[o] = clamped(r / a)
                    out[o + 1] = clamped(g / a)
                    out[o + 2] = clamped(b / a)
                    out[o + 3] = 0xFF.toByte()
                }
            }
        }
        return out
    }

    private fun thin(frames: List<GifFrame>, step: Int): List<GifFrame> {
        if (step <= 1) return frames
        val out = ArrayList<GifFrame>()
        var i = 0
        while (i < frames.size) {
            var delay = 0
            for (j in i until min(frames.size, i + step)) delay += frames[j].delay
            out.add(GifFrame(frames[i].rgba, delay))
            i += step
        }
        return out
    }

    // ---- 解码 ----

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

    // ---- 编码 ----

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
