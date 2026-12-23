package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val STEP_MS = 33L
private const val OUT = "build/outputs/roborazzi/app/motion-kit"

/** 推入页与会话的层 (同 App BusShell 的 BusLayer): 深度决定推入还是返回。 */
private data class ShotLayer(val name: String, override val depth: Int) : KitDepth

/**
 * #1107 动效录帧: 每个场景先停稳, 在同一帧里换状态, 再每 33ms 截一帧 (约 30fps), 出到 build/outputs/roborazzi/app/motion-kit/<场景>/。
 * 帧拼成动图给评审看 (tools/frames-to-gif), 截图测试只保证每个场景能渲染且终态与静态截图一致。
 */
class MotionShotTest {
    private fun <S> record(name: String, start: S, steps: List<Pair<S, Long>>, page: @Composable (S) -> Unit) {
        val out = File(OUT, name).apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val state: MutableState<S> = mutableStateOf(start)
        val scene: ImageComposeScene = appLiuliScene { page(state.value) }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        var frame = 0
        for ((next, ms) in steps) {
            Snapshot.withMutableSnapshot { state.value = next }
            val end = t + ms
            while (t <= end) {
                File(out, "%03d.png".format(frame++)).writeBytes(scene.render(t * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
                t += STEP_MS
            }
        }
        scene.close()
    }

    @Test
    fun 方向表() {
        assertEquals(KitStep.Push, kitStep(0, 1))
        assertEquals(KitStep.Pop, kitStep(2, 1))
        assertEquals(KitStep.Swap, kitStep(1, 1))
        assertEquals(KitStep.Push, kitStep(1, Int.MAX_VALUE))
    }

    @Test
    fun 推入与返回() {
        val home = ShotLayer("home", 0)
        val agents = ShotLayer("agents", 1)
        record("01-push-pop", home, listOf(agents to 700L, home to 700L)) { s ->
            KitPages(s, Modifier.fillMaxSize()) { l ->
                if (l.depth == 0) HomePage()
                else Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { CompositionLocalProvider(LocalLiuli provides true) { AgentTasksShot() } }
            }
        }
    }

    @Test
    fun 打开会话() {
        val home = ShotLayer("home", 0)
        val chat = ShotLayer("chat", Int.MAX_VALUE)
        record("02-open-chat", home, listOf(chat to 700L, home to 700L)) { s ->
            KitPages(s, Modifier.fillMaxSize()) { l ->
                if (l.depth == 0) HomePage() else Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { GroupChatPage() }
            }
        }
    }

    @Test
    fun 标签与芯片() {
        val tabs = listOf(TabItem("files", "文件", "folder"), TabItem("docker", "Docker", "box", badge = 3), TabItem("logs", "日志", "scroll-text"))
        val chips = listOf("全部", "进行中", "已完成")
        record("03-tabs-chips", 0, listOf(2 to 500L, 1 to 500L, 0 to 500L)) { i ->
            Column(Modifier.fillMaxSize().statusBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Tabs(tabs, tabs[i].id, {}, Modifier.fillMaxWidth())
                androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { chips.forEachIndexed { k, c -> Chip(c, k == i) {} } }
                KitTabs(listOf(KitTab("a", "概览"), KitTab("b", "成员"), KitTab("c", "设置")), listOf("a", "c", "b")[i], {}) { id ->
                    Card { Text(when (id) { "a" -> "3 个群, 12 位成员"; "b" -> "Heng_Xin, 听澜, 望舒, 归鸿"; else -> "通知: 跟随项目" }, Aioa.colors.text, 15) }
                }
            }
        }
    }

    @Test
    fun 输入框出错() {
        record("04-field-error", "", listOf("名称已被占用" to 600L, "" to 400L)) { err ->
            Column(Modifier.fillMaxSize().statusBarsPadding().padding(16.dp)) {
                Field("归鸿", {}, label = "Agent 名称", hint = "群里唯一", error = err)
            }
        }
    }

    @Test
    fun 卡片状态与数字() {
        record("05-card-state", CardState.Loading as CardState to 0, listOf((CardState.Ready to 128) to 600L, (CardState.Ready to 131) to 500L, (CardState.Error("拉取失败") to 131) to 500L)) { (st, v) ->
            Column(Modifier.fillMaxSize().statusBarsPadding().padding(16.dp)) {
                StatCard("message-square", "今日消息", v.toFloat(), "条", st, trend = listOf(80f, 96f, 110f, 104f, v.toFloat()), source = "群")
            }
        }
    }
}
