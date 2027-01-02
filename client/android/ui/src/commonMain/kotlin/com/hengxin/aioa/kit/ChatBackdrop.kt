// HX-UI: 无对应件。聊天页背景: 石墨底上一层冷色的顶部天光和极淡颗粒, 避免整面平涂的 "土"。
package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TileMode
import com.hengxin.hxui.*
import kotlin.random.Random

private const val GRAIN_PX = 128
private const val GRAIN_DOTS = 2600

/** 一块可平铺的颗粒图, 固定种子: 每次启动一样, 截图可复现。 */
private val grain: ImageBitmap by lazy {
    val img = ImageBitmap(GRAIN_PX, GRAIN_PX)
    val cv = Canvas(img)
    val r = Random(7)
    val light = Paint().apply { color = Color.White; strokeWidth = 1f; strokeCap = StrokeCap.Square }
    val dark = Paint().apply { color = Color.Black; strokeWidth = 1f; strokeCap = StrokeCap.Square }
    val pts = List(GRAIN_DOTS) { Offset(r.nextInt(GRAIN_PX).toFloat(), r.nextInt(GRAIN_PX).toFloat()) }
    cv.drawPoints(PointMode.Points, pts.take(GRAIN_DOTS / 2), light)
    cv.drawPoints(PointMode.Points, pts.drop(GRAIN_DOTS / 2), dark)
    img
}

/**
 * 背景三层: 竖向底色 (深色从井色到纯黑, 与页面底同一档), 左上一团冷灰蓝天光 + 右下一点紫, 再铺 3% 颗粒。
 * 天光只改明度不改色相太多, 气泡和文字的对比不受影响。
 */
@Composable
fun Modifier.chatBackdrop(): Modifier {
    val dark = Aioa.tokens.dark
    // 静 (#2578): 聊天底就是页底 page, 与首页, 数据页同一个令牌
    if (LocalChatLook.current == ChatLook.Still) { val page = Aioa.colors.page; return drawBehind { drawRect(page) } }
    // HX-UI-KT (有发丝边的实色皮): 聊天底与页面同一档底色, 不画天光与颗粒
    val solid = Aioa.colors.hairline.alpha > 0f
    val bg = Aioa.colors.background
    if (solid) return drawBehind { drawRect(bg) }
    return drawWithCache {
        val base = if (dark) Brush.verticalGradient(listOf(Graphite.g1, Graphite.g0))
        else Brush.verticalGradient(listOf(Color(0xFFF6F7F9), Color(0xFFEDEFF3)))
        val sky = Brush.radialGradient(
            listOf(if (dark) Color(0xFF2A3244).copy(alpha = .30f) else Color.White, Color.Transparent),
            Offset(size.width * .15f, -size.height * .04f), size.width * 1.1f,
        )
        val warm = Brush.radialGradient(
            listOf(if (dark) Color(0xFF2B2440).copy(alpha = .15f) else Color(0xFFE6E3F3).copy(alpha = .6f), Color.Transparent),
            Offset(size.width * 1.05f, size.height * .78f), size.width * .9f,
        )
        val noise = ShaderBrush(ImageShader(grain, TileMode.Repeated, TileMode.Repeated))
        onDrawBehind {
            drawRect(base)
            drawRect(sky)
            drawRect(warm)
            drawRect(noise, alpha = if (dark) .035f else .025f)
        }
    }
}
