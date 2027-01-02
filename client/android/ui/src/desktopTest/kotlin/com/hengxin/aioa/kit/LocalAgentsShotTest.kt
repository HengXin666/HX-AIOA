package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.LocalAgentRow
import com.hengxin.aioa.ui.cloudagent.LocalAgentsSection
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 云 Agent 页 (人员池) 的本地 Agent 一组 (#2496, 失联行): 渲染 App 真画法 LocalAgentsSection (app/src/pages), 与 Web ?camock 同一份假数据 (状态句是协议 localLine 的输出); 亮暗各一张
private const val W = 412
private const val H = 640
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f
private val ROWS = listOf(
    LocalAgentRow("ctx_l1", "反重力", "claude", true, "工作中 · 写测试 · #2496 · 3/5", true, false),
    LocalAgentRow("ctx_l2", "克劳德", "claude", true, "阻塞 · 没额度 · 18:00 恢复", false, true, "阻塞 · 没额度"),
    LocalAgentRow("ctx_l3", "本机 Codex", "codex", true, "阻塞 · 要人: 要不要删旧迁移", false, true, "阻塞 · 要人"),
    LocalAgentRow("ctx_l4", "小夜", "codex", true, "在听", true, false),
    LocalAgentRow("ctx_l6", "台式机", "claude", true, "失联 · 最后心跳 17:00", false, false, "失联 (心跳超时)", lost = true),
    LocalAgentRow("ctx_l5", "旧笔记本", "other", false, "离线", false, false, "离线 (没有 ctx listen 长连)"),
)

class LocalAgentsShotTest {
    private fun shot(name: String, dark: Boolean) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                            LiuliPage { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { LocalAgentsSection(ROWS) } }
                        }
                    }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 人员池本地Agent() = listOf(true, false).forEach { shot("49-ca-local-agents", it) }
}
