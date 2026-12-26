package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 消息正文里 议题#号 (#1782): 识别规则与协议同一批例子; 群聊气泡里三种版式的真画法, 外观 → 议题引用 的预览; 点胶囊交给 TopicRefSource.open
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/topicref"
private const val SETTLE_MS = 1200L

private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified, role = "群主")
private val BOT = Who("bot", "小明的助手", WhoKind.Agent, Color.Unspecified, role = "本地 Agent · 小明 接入")
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val REFS = listOf(
    TopicRefInfo(24890, "100008", "议题引用可点击跳转+状态图标·格式先图例", TopicRefStatus.Open),
    TopicRefInfo(24685, "100008", "Agent 工作中控件统一", TopicRefStatus.Done),
    TopicRefInfo(24102, "g2", "旧版待办同步", TopicRefStatus.Dropped),
).associateBy { it.id }
private val MSGS = listOf(
    ChatMsg("t1", LIN, "这个先看 议题#24890, 跟 议题#24685 是一类问题; 议题#24102 已经放弃了", "18:54", divider = "今天 18:54"),
    ChatMsg("t2", BOT, "不认的: #24924 是消息号, `议题#24890` 在代码里, 议题#24890.3 是下级编号, 议题#99999 你看不到", "18:55"),
    ChatMsg("t3", ME, "收到, 议题#24890 图例今晚出", "18:56"),
)

private class FakeRefs : TopicRefSource {
    val opened = mutableListOf<Long>()
    override fun info(id: Long) = REFS[id]
    override fun want(id: Long) = Unit
    override fun open(info: TopicRefInfo) { opened += info.id }
}

@OptIn(ExperimentalTestApi::class)
class TopicRefShotTest {
    @Test fun 识别规则同协议() {
        fun ids(s: String) = TopicRefs.find(s).map { it.id }
        assertEquals(listOf(24890L), ids("议题#24890"))
        assertEquals(listOf(24890L), ids("议题 #24890"))
        assertEquals(listOf(24890L, 24685L), ids("这个先看议题#24890, 跟议题#24685是一类问题"))
        assertEquals(listOf(24890L), ids("(这句话在议题 #24890「议题引用可点击跳转」里)"))
        assertEquals(listOf(TopicRefHit(2, 6, 7)), TopicRefs.find("看 议题#7 吧"))
        assertEquals(listOf(123456789L), ids("议题#123456789"))
        for (s in listOf("#24924", "#1782 PR #1615", "议题#24890.3", "议题#24890-2", "议题#0", "议题#0123", "v0.9.58 2. (b) 第 2 点", "议题#24890abc", "议题#24890_x", "议题#1234567890", "议题  #24890", "议题＃24890"))
            assertEquals(emptyList(), ids(s), s)
        assertEquals("议题引用可点击跳转+状态图标…", TopicRefs.title("议题引用可点击跳转+状态图标·格式先图例"))
        // 与协议同一条正则, 切点与版式同名同值
        val proto = File("../../../protocol/src/v1/topic-ref.ts").readText()
        assertTrue("/议题 ?#([1-9]\\d{0,8})(?![A-Za-z0-9_]|[.-]\\d)/g" in proto)
        assertTrue("POINT_MESSAGE_TOPICREF = \"$POINT_MESSAGE_TOPICREF\"" in proto)
        assertTrue("TOPIC_REF_LOOKS = [${TopicRefLook.entries.joinToString(", ") { "\"${it.key}\"" }}]" in proto)
    }

    private fun scene(look: TopicRefLook, name: String, refs: FakeRefs = FakeRefs(), body: @Composable () -> Unit) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalTopicRefs provides refs, LocalTopicRefLook provides look) {
                AioaTheme(Appearance(dark = true)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        // 进行中, 已结, 放弃三个胶囊, 我那条一个; 不认的与看不到的不画
        assertEquals(4, onAllNodesWithTag(TOPIC_REF_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        onRoot().captureRoboImage("$OUT/$name.png")
        onAllNodesWithTag(TOPIC_REF_TAG, useUnmergedTree = true)[0].performClick()
        assertEquals(listOf(24890L), refs.opened, "点胶囊进那个议题")
    }

    @Composable
    private fun Chat() {
        val room = remember { ChatRoomState(ME) { "18:57" }.apply { MSGS.forEach { append(it, animate = false) }; names = true; subtitle = "5 人在线" } }
        val handler = remember {
            object : ChatRoomHandler {
                override suspend fun send(msg: ChatMsg) = true
                override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            }
        }
        ChatRoom(room, handler, "UI/UX产研大群", count = 5)
    }

    @Test fun 胶囊_默认() = scene(TopicRefLook.Pill, "01-chat-pill") { Chat() }
    @Test fun 紧凑() = scene(TopicRefLook.Compact, "02-chat-compact") { Chat() }
    @Test fun 文字链() = scene(TopicRefLook.Link, "03-chat-link") { Chat() }

    /** 外观 → 议题引用: 三种版式的预览 (设置页里按选中的画一份)。 */
    @Test fun 设置预览() = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true)) {
                    Column(Modifier.fillMaxSize().background(Aioa.colors.page).padding(16.dp)) {
                        TopicRefLook.entries.forEach { l ->
                            Text(l.label, Aioa.colors.textSecondary, 13, Modifier.padding(top = 12.dp, bottom = 6.dp))
                            KitTopicRefPreview(l, Modifier.fillMaxWidth())
                        }
                    }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(12, onAllNodesWithTag(TOPIC_REF_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        onRoot().captureRoboImage("$OUT/04-settings-preview.png")
    }
}
