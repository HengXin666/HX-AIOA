package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 手机宽 412 dp, 2 倍出图, 浅色; 同 AppShotsTest 的 motion: 先停稳, 同一帧里改状态, 然后每 40ms 一帧, 出到 kit/motion/<名字>/NNN.png
private const val W = 412
private const val H = 360
private const val SCALE = 2f
private const val SETTLE_MS = 1200L
private const val FRAME_MS = 100L
private const val STEP_MS = 40L
private const val SPAN_MS = 400L
private const val OUT = "build/outputs/roborazzi/kit/motion"

/** Kit 基础件的动效帧 (#1107, docs/design/ui-spec/motion.md 第 2 节): 每个件从静止态切到另一态, 看中间帧在动, 末帧是终态。 */
class KitMotionShotTest {
    private fun motion(name: String, page: @Composable (Boolean) -> Unit) {
        val out = File(OUT, name).apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val on: MutableState<Boolean> = mutableStateOf(false)
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = false)) {
                    Box(Modifier.fillMaxSize().background(Aioa.colors.page).padding(16.dp)) { page(on.value) }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        Snapshot.withMutableSnapshot { on.value = true }
        var k = 0L
        while (k <= SPAN_MS) {
            File(out, "%03d.png".format(k)).writeBytes(scene.render((SETTLE_MS + k) * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
            k += STEP_MS
        }
        scene.close()
    }

    @Test fun 芯片选中() = motion("chip-select") { on ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("全部", !on) {}
            Chip("未读", on) {}
            Chip("提到我", false) {}
        }
    }

    @Test fun 开关切换() = motion("switch-toggle") { on -> FlatSwitch(on) {} }

    @Test fun 页签切换() = motion("tabs-switch") { on ->
        Tabs(listOf(TabItem("a", "文件"), TabItem("b", "Docker", badge = 2), TabItem("c", "日志")), if (on) "c" else "a", {}, Modifier.fillMaxWidth())
    }

    @Test fun 对话框打开() = motion("dialog-open") { on ->
        Text("页面内容", Aioa.colors.text, 15)
        if (on) AlertDialog({}, { TextButton({}) { Text("删除", Aioa.colors.danger, 15) } }, dismissButton = { TextButton({}) { Text("取消", Aioa.colors.text, 15) } },
            title = { Text("删除这个域?", Aioa.colors.text, 17) }, text = { Paragraph("域里的群会回到列表, 消息不受影响。", Aioa.colors.textSecondary, 14) })
    }

    @Test fun 菜单打开() = motion("menu-open") { on ->
        Box {
            Text("长按这一行", Aioa.colors.text, 15)
            KitMenu(on, {}, listOf(KitMenuItem("复制", "copy"), KitMenuItem("转发", "share"), KitMenuItem.Sep, KitMenuItem("删除", "trash-2", danger = true)))
        }
    }

    // KitFold 的开合记在自己里面 (rememberSaveable), 这里用同一套 KitRow open + detail 驱动: 箭头 snappy 转, 内容 kitRevealIn
    @Test fun 折叠展开() = motion("fold-expand") { on ->
        KitRowGroup {
            KitRow("最近一次部署", if (on) "" else "3 分钟前 · 成功", open = on, onClick = {}, detail = {
                Text("构建 2m14s", Aioa.colors.text, 13)
                Text("推送 12s", Aioa.colors.text, 13)
                Text("健康检查通过", Aioa.colors.text, 13)
            })
        }
    }

    @Test fun 角标出现() = motion("badge-appear") { on ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("会话", Aioa.colors.text, 15)
            PopBadge(if (on) 12 else 0)
        }
    }

    @Test fun 空状态出现() = motion("empty-appear") { on ->
        Column { if (on) KitQuiet("这里还没有内容, 新消息会出现在这里") }
    }

    @Test fun 数字变化() = motion("stat-number") { on ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatTile(null, if (on) "128" else "96", "在线", Modifier.weight(1f))
            StatTile(null, if (on) "3" else "7", "告警", Modifier.weight(1f))
        }
    }
}
