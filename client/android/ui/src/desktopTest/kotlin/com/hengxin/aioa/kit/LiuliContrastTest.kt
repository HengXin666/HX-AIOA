package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.unit.dp
import java.io.File
import kotlin.test.Test
import kotlin.test.assertTrue

// 玻璃上的字够不够清楚: 每档材质 (α 取档位与 liuliFloor 的大者, 同 Modifier.liuli) 叠在两张内置壁纸 (暗的默认, 亮的暖色) 上最不利的一块,
// 主字 >= 4.5, 次字 >= 3 (WCAG AA 正文 / 大字)。底按块平均另算一遍, 不复用 liuliFloor 的取样。
private const val W = 824
private const val H = 1830
private const val DIM = 0.35f
private const val GRID = 24
private const val MIN_TEXT = 4.5f
private const val MIN_TEXT2 = 3f
private const val OUT = "build/outputs/liuli-contrast.txt"

class LiuliContrastTest {
    // 模糊后的壁纸: 按块取平均, 块宽约 34px, 比 blur(18px) 的 2 倍图还窄, 留下的亮处只会更亮
    private fun blurred(img: ImageBitmap): List<Color> {
        val px = IntArray(img.width * img.height).also { img.readPixels(it) }
        val bw = img.width / GRID
        val bh = img.height / GRID
        return (0 until GRID * GRID).map { i ->
            val x0 = (i % GRID) * bw
            val y0 = (i / GRID) * bh
            var r = 0f; var g = 0f; var b = 0f
            for (y in y0 until y0 + bh) for (x in x0 until x0 + bw) {
                val p = px[y * img.width + x]
                r += (p shr 16 and 0xFF) / 255f; g += (p shr 8 and 0xFF) / 255f; b += (p and 0xFF) / 255f
            }
            val n = (bw * bh).toFloat()
            Color(r / n, g / n, b / n)
        }
    }

    // ColorMatrix.setToSaturation 的同一矩阵
    private fun saturate(c: Color, s: Float): Color {
        fun ch(v: Float) = v.coerceIn(0f, 1f)
        val (r, g, b) = Triple(c.red, c.green, c.blue)
        return Color(
            ch((0.213f + 0.787f * s) * r + 0.715f * (1 - s) * g + 0.072f * (1 - s) * b),
            ch(0.213f * (1 - s) * r + (0.715f + 0.285f * s) * g + 0.072f * (1 - s) * b),
            ch(0.213f * (1 - s) * r + 0.715f * (1 - s) * g + (0.072f + 0.928f * s) * b),
        )
    }

    @Test fun 玻璃上的字对比度() {
        val walls = mapOf("default" to liuliDefaultWallpaper(W, H), "warm" to warmWallpaper(W, H))
        val lines = mutableListOf("wall weight tier effective onGlass onGlass2 onGlass3")
        val fails = mutableListOf<String>()
        walls.forEach { (name, img) ->
            val p = liuliPalette(liuliSource(img))
            val floor = liuliFloor(Wallpaper(img, DIM, 0.dp), Liuli.base, p.acrylic, p.onGlass)
            val backs = blurred(img).map { saturate(Liuli.base.copy(alpha = DIM).compositeOver(it), Liuli.SATURATION) }
            LiuliWeight.entries.forEach { w ->
                val alpha = maxOf(w.alpha, floor)
                val bgs = backs.map { p.acrylic.copy(alpha = alpha).compositeOver(it) }
                val (c1, c2, c3) = listOf(p.onGlass, p.onGlass2, p.onGlass3).map { t -> bgs.minOf { contrastOf(t, it) } }
                lines += "$name ${w.name} ${w.alpha} ${"%.2f".format(alpha)} ${"%.2f".format(c1)} ${"%.2f".format(c2)} ${"%.2f".format(c3)}"
                if (c1 < MIN_TEXT || c2 < MIN_TEXT2) fails += "$name ${w.name}"
            }
        }
        File(OUT).apply { parentFile.mkdirs() }.writeText(lines.joinToString("\n") + "\n")
        println(lines.joinToString("\n"))
        assertTrue(fails.isEmpty(), "玻璃字对比度不够: $fails")
    }
}
