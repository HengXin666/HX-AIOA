package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import org.jetbrains.skia.Bitmap
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test
import kotlin.math.abs
import kotlin.test.assertTrue

private const val W = 412
private const val H = 520
private const val SCALE = 2f
private const val WALL_DIM = 0.35f
private const val SETTLE_MS = 400L
private const val OUT = "build/outputs/roborazzi/overlay"
// 角外取样点离外接矩形角的距离 (px), 在圆角 14 dp 之外
private const val PROBE = 3
// 允许的亮度差 (0..255): 页面是亮色实底, 露出的壁纸底暗得多
private const val TOLERANCE = 4

/** 弹出物窗口里的琉璃 (WindowGlass): 圆角卡四角外只能是遮罩, 不能露出直角的壁纸底。 */
class OverlayCornerTest {
    private fun render(name: String?, content: @Composable () -> Unit): Bitmap {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { content() }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += 100L }
        val img = scene.render(SETTLE_MS * 1_000_000)
        if (name != null) { File(OUT).mkdirs(); File(OUT, "$name.png").writeBytes(img.encodeToData(EncodedImageFormat.PNG)!!.bytes) }
        scene.close()
        return Bitmap.makeFromImage(img)
    }

    @Composable
    private fun Page() = Box(Modifier.fillMaxSize().background(Aioa.colors.text))

    @Composable
    private fun Scrim(alpha: Float) = Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = alpha)))

    // 只有浮层投影 (WindowGlass 画在卡外的那部分), 当作四角外应有的样子
    @Composable
    private fun ShadowOnly(bounds: Rect, shape: Shape) {
        val d = LocalDensity.current
        Box(
            Modifier.offset { IntOffset(bounds.left.toInt(), bounds.top.toInt()) }
                .size(with(d) { bounds.width.toDp() }, with(d) { bounds.height.toDp() })
                .liuliShadow(shape, float = true),
        )
    }

    private fun luma(b: Bitmap, x: Int, y: Int): Int {
        val c = b.getColor(x, y)
        return (((c shr 16) and 0xff) * 299 + ((c shr 8) and 0xff) * 587 + (c and 0xff) * 114) / 1000
    }

    private fun check(name: String, weight: LiuliWeight, scrim: Float) {
        val bounds = Rect(16f * SCALE, 300f * SCALE, (W - 16f) * SCALE, (H - 16f) * SCALE)
        val shape = RoundedCornerShape(Liuli.radius)
        val ref = render(null) { Box(Modifier.fillMaxSize()) { Page(); Scrim(scrim); ShadowOnly(bounds, shape) } }
        val shot = render(name) { Box(Modifier.fillMaxSize()) { Page(); Scrim(scrim); WindowGlass(bounds, shape, weight) } }
        val corners = listOf(
            bounds.left.toInt() + PROBE to bounds.top.toInt() + PROBE,
            bounds.right.toInt() - PROBE to bounds.top.toInt() + PROBE,
            bounds.left.toInt() + PROBE to bounds.bottom.toInt() - PROBE,
            bounds.right.toInt() - PROBE to bounds.bottom.toInt() - PROBE,
        )
        for ((x, y) in corners) {
            val got = luma(shot, x, y)
            val want = luma(ref, x, y)
            assertTrue(abs(got - want) <= TOLERANCE, "$name 角 ($x, $y) 亮度 $got, 只有遮罩时 $want: 圆角外露出了直角底")
        }
    }

    @Test fun 抽屉四角外只有遮罩() = check("corner-sheet", OverlayTier.sheet, Liuli.SCRIM)
    @Test fun 对话框四角外只有遮罩() = check("corner-dialog", OverlayTier.dialog, Liuli.DIALOG_SCRIM)
    @Test fun 菜单四角外只有页面() = check("corner-menu", OverlayTier.menu, 0f)
}
