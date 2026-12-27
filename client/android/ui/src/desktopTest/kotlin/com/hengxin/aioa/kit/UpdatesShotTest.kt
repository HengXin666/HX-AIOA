package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.parseReleaseNotes
import com.hengxin.aioa.ui.updates.UPDATES_TITLE
import com.hengxin.aioa.ui.updates.UpdatesBody
import com.hengxin.aioa.ui.updates.UpdatesState
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import kotlin.test.Test

// 我 → 更新 → 更新动态 (#1150): 渲染 App 的真画法 UpdatesBody (app/src/pages); 数据默认是下面造的 4 版,
// 给环境变量 UPDATES_JSON (一份部署生成的 release-notes.json) 时用它出图, 对照 Web 更新页; 出到 build/outputs/roborazzi/app/
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f
private const val BUILD = "安卓 0.1.60"

private const val SHOT_IMG = "https://raw.githubusercontent.com/HengXin666/hxoa-assets/4b8e8bd5daaa61c3a5dae828457a78441a48a4ee/HengXin666/HX-AIOA/2026-12/505a4388-14-reactions-light.png"

private fun item(area: String, text: String, kind: String, pr: Int, day: String, side: String? = null, topic: String? = null, img: String? = null) =
    JSONObject().put("area", area).put("text", text).put("kind", kind).put("pr", pr).put("merged", "${day}T20:00:00+08:00").apply {
        side?.let { put("side", it) }
        topic?.let { put("topic", it) }
        img?.let { put("img", it) }
    }

private fun sample(): String = JSONObject().put(
    "versions", listOf(
        "2026-12-24" to listOf(
            item("安卓", "更新动态能一路翻到最早的版本, 和 Web 同一份记录", "feat", 1151, "2026-12-24"),
            item("群聊", "议题结束时议题里的 Agent 一起回到群里", "feat", 1149, "2026-12-24", topic = "议题"),
            item("群聊", "长按消息贴表情, 气泡下显示表情和人数", "feat", 1019, "2026-12-24", topic = "表情", img = SHOT_IMG),
            item("群聊", "表情取消后人数立即更新", "fix", 1027, "2026-12-24", topic = "表情"),
            item("外观", "只给 Web 的一条, 安卓不显示", "fix", 1148, "2026-12-24", "web"),
            item("群聊", "回合卡不再重复", "fix", 1147, "2026-12-24", "android", topic = "工作中与进度"),
        ),
        "2026-12-23" to listOf(item("总览", "Bot 工作面板直连 VPS 读总览", "feat", 1141, "2026-12-23"), item("插件", "插件页的机器顺序可以上下调", "perf", 1130, "2026-12-23")),
        "2026-12-20" to listOf(item("云 Agent", "网关自动换 IP", "feat", 867, "2026-12-20")),
        "2026-12-19" to listOf(item("账号与设置", "侧栏底部新增更新动态入口", "feat", 801, "2026-12-19"), item("其他", "第一版更新说明", "other", 787, "2026-12-19")),
    ).map { (day, items) -> JSONObject().put("version", day.replace("-0", ".").replace("-", ".")).put("day", day).put("items", items) },
).toString()

private fun data() = parseReleaseNotes(System.getenv("UPDATES_JSON")?.let { File(it).readText() } ?: sample())

/** 同 App SettingsPageFrame: 顶栏 + 一列; 底部一张先滚到最底, 看得到最早的版本。 */
@Composable
private fun UpdatesShot(state: UpdatesState, bottom: Boolean) {
    PageFrame(UPDATES_TITLE, {}, scroll = false) {
        val scroll = rememberScrollState()
        if (bottom) LaunchedEffect(scroll.maxValue) { scroll.scrollTo(scroll.maxValue) }
        Column(Modifier.verticalScroll(scroll).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { UpdatesBody(state, BUILD) }
    }
}

class UpdatesShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        render(name, true, page)
        render(name, false, page)
    }

    /** 亮 / 暗各一张 (#2076: 更新绿字修改橙字在两种底上都要看得清)。 */
    private fun render(name: String, dark: Boolean, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 更新动态顶部() = shot("47-updates-top") { UpdatesShot(UpdatesState.Ready(data()), bottom = false) }
    @Test fun 更新动态最早() = shot("47-updates-bottom") { UpdatesShot(UpdatesState.Ready(data()), bottom = true) }
    @Test fun 更新动态读不到() = shot("47-updates-error") { UpdatesShot(UpdatesState.Failed("连不上服务端 (超时)"), bottom = false) }
}
