package com.hengxin.aioa.proto

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

// GIF 动态头像的裁剪 (#2190): 照搬协议 protocol/src/v1/gif-decode.ts gif-encode.ts gif-crop.ts, 同样输入逐字节同样输出 (GifCropTest 读共享样例 protocol/fixtures/gif-crop)。
// 编解码在 GifDecode.kt / GifEncode.kt; 切点 ui.avatar.crop 的 core: 多帧 GIF 逐帧按取景方框缩到边长, 保留延时与循环; 超上限先降边长, 再隔帧合并延时。

data class GifCropRect(val x: Double, val y: Double, val side: Double)

class GifTooLarge(message: String) : IllegalStateException(message)

object GifCrop {
    /** 同协议 GIF_AVATAR_EDGES: 256 放不下依次试这些 */
    val EDGES = intArrayOf(256, 192, 128)
    private const val MAX_SKIP = 4
    private const val KEEP_FRAMES = 120

    /** 把取景框夹进画布, 边长至少 1 (同协议 clampCrop, Math.round 是向上取半)。 */
    fun clamp(c: GifCropRect, width: Int, height: Int): IntArray {
        val side = max(1, min(jsRound(c.side), min(width, height)))
        val x = min(max(0, jsRound(c.x)), width - side)
        val y = min(max(0, jsRound(c.y)), height - side)
        return intArrayOf(x, y, side)
    }

    /** 裁出方形动图头像: 不超过 maxBytes; 先按 edge, 放不下降边长, 再隔帧合并; 都不行抛 [GifTooLarge]。 */
    fun crop(src: ByteArray, crop: GifCropRect, edge: Int, maxBytes: Int): ByteArray {
        val pre = max(1, ceil(GifDecode.countFrames(src).toDouble() / KEEP_FRAMES).toInt())
        val kept = ArrayList<GifFrame>()
        var seen = 0
        var base = 0
        val loop = GifDecode.decode(src) { f, w, h ->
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
                val out = GifEncode.encode(thin(at(e), step), e, e, loop)
                if (out.size <= maxBytes) return out
                smallest = min(smallest, out.size)
            }
            step *= 2
        }
        throw GifTooLarge("动图压到最小仍有 ${ceil(smallest / 1024.0).toInt()}KB, 超过 ${maxBytes / 1024}KB, 换一张短一点的")
    }

    // JS Math.round: 取半向正无穷
    private fun jsRound(v: Double): Int = GifEncode.jsRound(v)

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
}
