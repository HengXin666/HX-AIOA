package com.hengxin.aioa.kit

import androidx.compose.foundation.background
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
import com.hengxin.aioa.ui.chat.ThreadEsc
import com.hengxin.aioa.ui.chat.ThreadEscRead
import com.hengxin.aioa.ui.chat.ThreadRow
import com.hengxin.aioa.ui.chat.TopicThreadList
import com.hengxin.aioa.ui.chat.TopicThreads
import com.hengxin.aioa.ui.chat.TopicThreadsView
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

// 议题卡 "协作" 分段的升级行 (#2545): 多收件人升级带收件人, 已读与接手 (#2582 起单独第二行, 不再被省略号截掉); 渲染 App 真画法 TopicThreadsView (app/src/pages), 文字与协议 thread-view.ts threadEscRcpts / threadEscClaim 同口径; 亮暗各一张
private const val W = 412
private const val H = 520
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f
private const val NOW = 1_700_000_600_000L
private val LIST = TopicThreadList(
    listOf(ThreadRow("t9a1", "小码", "小测", "consult", "escalated", 4, "查清登录页白屏的根因", 7)),
    listOf(
        ThreadEsc(12, "pingpong", 2051, 1, "t9a1", false, NOW - 180_000, listOf(ThreadEscRead("总调度甲", true), ThreadEscRead("总调度乙", true), ThreadEscRead("总调度丙", false)), "总调度乙"),
        ThreadEsc(11, "wait_cycle", 2040, 1, "t9a1", false, NOW - 420_000, listOf(ThreadEscRead("总调度甲", false), ThreadEscRead("总调度乙", true))),
        ThreadEsc(10, "hop", 2011, 5, "t9a1", true, NOW - 900_000),
    ),
)

class TopicThreadsEscShotTest {
    private fun shot(name: String, dark: Boolean) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                            LiuliPage { Column(Modifier.padding(16.dp)) { TopicThreadsView(LIST, 2011L, NOW, { emptyList() }) } }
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

    @Test fun 升级收件人与接手() = listOf(true, false).forEach { shot("50-topic-threads-esc", it) }

    @Test fun 升级行文字同协议() {
        val (claimed, open, shadow) = LIST.escalations
        assertEquals("收件人: 总调度甲 已读 · 总调度乙 已读 · 总调度丙 未读", TopicThreads.escRcpts(claimed))
        assertEquals("总调度乙 接手", TopicThreads.escClaim(claimed))
        assertEquals("待接手", TopicThreads.escClaim(open))
        assertEquals("", TopicThreads.escClaim(shadow))
        assertEquals("#2011 接力第 5 层 · 线程 t9a1", TopicThreads.escSub(shadow))
        // 第二行 (#2582): 收件人与接手单独一行, 首行不再带
        assertEquals("#2051 接力第 1 层 · 线程 t9a1", TopicThreads.escSub(claimed))
        assertEquals("收件人: 总调度甲 已读 · 总调度乙 已读 · 总调度丙 未读 · 总调度乙 接手", TopicThreads.escWho(claimed))
        assertEquals("收件人: 总调度甲 未读 · 总调度乙 已读 · 待接手", TopicThreads.escWho(open))
        assertEquals("", TopicThreads.escWho(shadow))
        val parsed = TopicThreads.list(JSONObject("""{"threads":[],"escalations":[{"id":3,"why":"rounds","seq":9,"hop":1,"thread":"t1","shadow":false,"at":1,"to":"ctx:a","rcpts":["ctx:a","ctx:b"],"reads":[{"id":"ctx:a","name":"甲","read":true},{"id":"ctx:b","name":"乙","read":false}],"claim":{"by":"a","name":"甲","at":2}}]}""")).escalations.single()
        assertEquals(listOf(ThreadEscRead("甲", true), ThreadEscRead("乙", false)), parsed.reads)
        assertEquals("甲", parsed.claim)
    }
}
