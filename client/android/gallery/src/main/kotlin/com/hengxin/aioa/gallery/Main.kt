package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import com.hengxin.hxui.AioaShape
import androidx.compose.ui.window.WindowPlacement
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.hxui.AppScaffold
import com.hengxin.hxui.Appearance
import com.hengxin.hxui.AppearanceEditor
import com.hengxin.hxui.Chip
import com.hengxin.hxui.Group
import com.hengxin.hxui.NavItem
import com.hengxin.hxui.Text

/** 预览设备, 尺寸为逻辑分辨率 (dp)。 */
enum class Device(val title: String, val size: DpSize) {
    PHONE("手机", DpSize(390.dp, 844.dp)),
    TABLET_PORTRAIT("平板竖屏", DpSize(800.dp, 1280.dp)),
    TABLET_LANDSCAPE("平板横屏", DpSize(1280.dp, 800.dp)),
}

private val NAV = listOf(
    NavItem("overview", "总览", "gauge"),
    NavItem("chat", "消息", "message-circle"),
    NavItem("res", "资源", "server"),
    NavItem("me", "我的", "user"),
)
private val CONTROLS_W = 300.dp
private val GAP = 24.dp

fun main() = application {
    Window(
        onCloseRequest = ::exitApplication,
        title = "HX-AIOA 组件画廊",
        state = rememberWindowState(placement = WindowPlacement.Maximized),
    ) {
        var appearance by remember { mutableStateOf(Appearance(dark = true, radius = com.hengxin.aioa.kit.AIOA_RADIUS)) }
        var wall by remember { mutableStateOf(Wall.LIULI) }
        var page by remember { mutableStateOf(Page.STANDARD) }
        var device by remember { mutableStateOf(Device.PHONE) }
        var zoom by remember { mutableStateOf(screenZoom()) }
        val base = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(base.density * zoom, base.fontScale)) { AioaTheme(appearance) {
            Row(Modifier.fillMaxSize().background(Aioa.colors.surface).padding(GAP), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                Controls(appearance, { appearance = it }, wall, { wall = it }, page, { page = it }, device, { device = it }, zoom, { zoom = it })
                Stage(device) { Screen(appearance, wall) { page.content() } }
            }
        } }
    }
}

private const val BASE_DPI = 96f
private val ZOOMS = listOf(1f, 1.25f, 1.5f, 1.75f, 2f)

/** 高分屏放大倍数: -Dgallery.zoom 优先, 否则读 X 的 Xft.dpi (Java 在 X11 上不认小数缩放, 内容会按 96 dpi 画得很小)。 */
private fun screenZoom(): Float {
    System.getProperty("gallery.zoom")?.toFloatOrNull()?.let { return it }
    val dpi = runCatching {
        ProcessBuilder("xrdb", "-query").start().inputStream.bufferedReader().readLines()
            .firstOrNull { it.startsWith("Xft.dpi") }?.substringAfter(":")?.trim()?.toFloat()
    }.getOrNull() ?: BASE_DPI
    return (dpi / BASE_DPI).coerceIn(1f, ZOOMS.last())
}

/** 预览区: 按设备的真实逻辑分辨率排版, 窗口放不下时整体等比缩小; 只画一圈细边, 不画假手机壳。 */
@Composable
fun Stage(device: Device, content: @Composable () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        val scale = minOf(1f, maxWidth / device.size.width, maxHeight / device.size.height)
        val shape = RoundedCornerShape(AioaShape.overlay * scale)
        val outer = LocalDensity.current
        Box(Modifier.size(device.size * scale).clip(shape).border(1.dp, Aioa.colors.border, shape)) {
            CompositionLocalProvider(LocalDensity provides Density(outer.density * scale, outer.fontScale)) {
                content()
            }
        }
    }
}

/** 一屏: 琉璃底 (壁纸 + 取色 + LocalLiuli) 上的 App 骨架, 页面在可滚动的一列里。 */
@Composable
fun Screen(appearance: Appearance = Appearance(), wall: Wall = Wall.LIULI, content: @Composable () -> Unit) {
    var tab by remember { mutableStateOf(NAV.first().key) }
    LiuliStage(appearance, wall) {
        AppScaffold(NAV, tab, { tab = it }) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 20.dp)) {
                content()
            }
        }
    }
}

/** 左侧调节区: 壁纸, 主题色, 圆角, 密度, 页面。改动即时生效。 */
@Composable
private fun Controls(
    a: Appearance,
    set: (Appearance) -> Unit,
    wall: Wall,
    setWall: (Wall) -> Unit,
    page: Page,
    setPage: (Page) -> Unit,
    device: Device,
    setDevice: (Device) -> Unit,
    zoom: Float,
    setZoom: (Float) -> Unit,
) {
    val c = Aioa.colors
    Column(Modifier.width(CONTROLS_W).fillMaxHeight().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Text("组件画廊", c.text, 22)
        Group("页面") { Page.entries.forEach { Chip(it.title, it == page) { setPage(it) } } }
        Group("缩放") { ZOOMS.forEach { z -> Chip("${(z * 100).toInt()}%", kotlin.math.abs(z - zoom) < 0.13f) { setZoom(z) } } }
        Group("设备") { Device.entries.forEach { Chip(it.title, it == device) { setDevice(it) } } }
        // 只做暗色 (琉璃); 主色从壁纸取
        Group("壁纸") { Wall.entries.forEach { Chip(it.title, it == wall) { setWall(it) } } }
        AppearanceEditor(a, set)
        Text("改代码后窗口自动刷新 (热重载)。按住图表可看数值。", c.textSecondary, 12)
    }
}

