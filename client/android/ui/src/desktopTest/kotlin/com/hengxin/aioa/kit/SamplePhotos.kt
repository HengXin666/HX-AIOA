package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Paint

private const val SIDE = 64f
private const val HUES = 12
private val photos = HashMap<Int, ImageBitmap>()

/** 截图里的假真头像 (#469): 程序画的色块 + 圆, 一眼看得出是照片位而不是吉祥物或人形, 不写字; 同一个 i 同一张。 */
fun samplePhoto(i: Int): ImageBitmap = photos.getOrPut(i.mod(HUES)) {
    val k = i.mod(HUES)
    val hue = k * 360f / HUES
    ImageBitmap(SIDE.toInt(), SIDE.toInt()).also { img ->
        val c = Canvas(img)
        c.drawRect(0f, 0f, SIDE, SIDE, Paint().apply { color = Color.hsv(hue, 0.55f, 0.85f) })
        c.drawRect(0f, SIDE * 0.6f, SIDE, SIDE, Paint().apply { color = Color.hsv((hue + 150f) % 360f, 0.5f, 0.6f) })
        c.drawCircle(Offset(SIDE * 0.5f, SIDE * 0.42f), SIDE * (0.16f + k % 3 * 0.04f), Paint().apply { color = Color.hsv((hue + 60f) % 360f, 0.25f, 0.98f) })
    }
}
