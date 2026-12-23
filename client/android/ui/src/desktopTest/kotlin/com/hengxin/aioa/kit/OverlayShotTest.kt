package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 手机宽 412 dp, 2 倍出图; 只有深色, 铺内置壁纸并按壁纸取色 (同 AppShotsTest 的琉璃场景)
private const val W = 412
private const val H = 520
private const val SCALE = 2f
private const val WALL_DIM = 0.35f
private const val SETTLE_MS = 800L
private const val OUT = "build/outputs/roborazzi/overlay"

/** 弹出物的琉璃档 (#281): 对话框卡 (OverlayTier.dialog), 抽屉 (OverlayTier.sheet, 里面的输入框是薄涂 liuliWash), 菜单 (OverlayTier.menu)。 */
class OverlayShotTest {
    private fun shot(name: String, content: @Composable BoxScope.() -> Unit) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize()) { content() } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += 100L }
        File(OUT).mkdirs()
        File(OUT, "$name.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test
    fun 确认对话框() = shot("confirm-dialog") {
        Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            KitConfirmPreview("删除域 \"开发\"?", "域里的群会回到列表, 消息不受影响。", "删除", true)
        }
    }

    @Test
    fun 底部抽屉() = shot("sheet") {
        val shape = RoundedCornerShape(Liuli.radius)
        SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).overlayGlass(shape, OverlayTier.sheet)) {
            SheetHeader("新建域")
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Field("开发", {}, Modifier.fillMaxWidth(), label = "名字")
                Field("", {}, Modifier.fillMaxWidth(), placeholder = "例如 开发")
            }
            QuickMenu(listOf(QuickAction("a", "layers", "移到域"), QuickAction("b", "tag", "标签")), {}, Modifier.padding(bottom = 12.dp))
        }
    }

    @Test
    fun 长按菜单() = shot("menu") {
        GlassMenuPreview(Modifier.align(Alignment.TopEnd).padding(16.dp), width = 200.dp) {
            GlassMenuItem("复制链接", {}, "copy")
            GlassMenuItem("用其他应用打开", {}, "external-link")
            GlassMenuDivider()
            GlassMenuItem("删除", {}, "trash-2", danger = true)
        }
        Box(Modifier.align(Alignment.BottomCenter).padding(24.dp)) {
            Field("搜索", {}, Modifier.fillMaxWidth(), placeholder = "页面上的输入框")
        }
    }
}
