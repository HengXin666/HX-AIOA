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
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 消息正文里 议题#号 (#1782; #1838 分类 + 短标题, 长按议题卡): 识别规则与分类 / 短标题与协议同一批例子; 群聊气泡里各版式的真画法 (效果图同一批真实标题), 外观 → 议题引用 的预览; 点胶囊交给 TopicRefSource.open, 长按出卡不发请求
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/topicref"
private const val SETTLE_MS = 1200L

private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified, role = "群主")
private val BOT = Who("bot", "小明的助手", WhoKind.Agent, Color.Unspecified, role = "本地 Agent · 小明 接入")
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val REFS = listOf(
    TopicRefInfo(25914, "100008", "议题引用胶囊优化·悬浮看标题状态·分类Tag自定义·不悬浮加载", TopicRefStatus.Open, roomName = "UI/UX产研大群"),
    TopicRefInfo(24890, "100008", "feat(topic): 议题引用聊天里可点击跳转+状态图标, 输入格式防冲突先出图例", TopicRefStatus.Done, goal = "聊天里提到议题能一眼看懂并点开", now = "已合入 #1826", roomName = "UI/UX产研大群"),
    TopicRefInfo(23241, "100008", "perf(ctx): 命令行等回复移到 VPS 读副本等, 不再每次连断主 DO", TopicRefStatus.Open, roomName = "UI/UX产研大群"),
    TopicRefInfo(25102, "100008", "fix(web): 群聊与云 Agent 消息单个换行被吞, 长消息挤成一段", TopicRefStatus.Done, roomName = "UI/UX产研大群"),
    TopicRefInfo(25407, "100008", "约束规章共享沉淀: 群绑定活规章 skill, 更新必重载, 版本回执 (调研+图例, 待点头实现)", TopicRefStatus.Open, roomName = "UI/UX产研大群"),
    TopicRefInfo(25311, "100008", "连不上工作区: 取消重开不再被议题/待命状态拦, 存量没带工作区的旧接入自动补接并标出", TopicRefStatus.Done, tag = "体验", roomName = "UI/UX产研大群"),
    TopicRefInfo(25702, "g2", "hxoad 推送移出主 Hub: 推送效果都落在主 Hub, 方案待定", TopicRefStatus.Dropped, roomName = "后端群"),
).associateBy { it.id }
private val MSGS = listOf(
    ChatMsg("t1", LIN, "这个跟 议题#24890 是一回事, 先看完 议题#25914 的图再说", "18:54", divider = "今天 18:54"),
    ChatMsg("t2", LIN, "后端那边 议题#23241 还没合, 议题#25702 已经放弃了; 换行问题 议题#25102 修好了", "18:54"),
    ChatMsg("t3", BOT, "不认的: #24924 是消息号, `议题#24890` 在代码里, 议题#24890.3 是下级编号, 议题#99999 你看不到; 议题#25311 已结", "18:55"),
    ChatMsg("t4", ME, "收到, 我先接 议题#25407, 再看 议题#25914", "18:56"),
)
private const val REF_COUNT = 8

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
        assertTrue("TOPIC_REF_BODIES = [${TopicRefBody.entries.joinToString(", ") { "\"${it.key}\"" }}]" in proto)
        assertTrue("POINT_MESSAGE_TOPICREF_CARD = \"$POINT_MESSAGE_TOPICREF_CARD\"" in proto)
    }

    /** 分类与短标题 (#1838): 与协议 topicTagOf / topicShortTitle 同一批真实标题 (server/test/topic-tag-1838.test.ts)。 */
    @Test fun 分类与短标题同协议() {
        assertEquals("新增", TopicTags.of("feat(topic): 议题引用聊天里可点击跳转+状态图标", null).name)
        assertEquals("改进", TopicTags.of("perf(ctx): 命令行等回复移到 VPS 读副本等", null).name)
        assertEquals("改进", TopicTags.of("refactor(notify): 推送规范化: 执行日志不推给人", null).name)
        assertEquals("修复", TopicTags.of("fix(web): 群聊与云 Agent 消息单个换行被吞", null).name)
        assertEquals("调研", TopicTags.of("research: 评审件机制, 先出效果图不实现", null).name)
        assertEquals("调研", TopicTags.of("约束规章共享沉淀: 群绑定活规章 skill (调研+图例, 待点头实现)", null).name)
        assertEquals("改进", TopicTags.of("议题引用胶囊优化·悬浮看标题状态", null).name)
        assertEquals(TopicTag(TopicTags.NONE, TopicTagTone.Muted, auto = true), TopicTags.of("连不上工作区: 取消重开", null))
        assertEquals(TopicTag("新增", TopicTagTone.Primary), TopicTags.of("fix: 随便", "新增"))
        assertEquals(TopicTags.of("x", "文档").tone, TopicTags.of("y", "文档").tone)
        assertEquals("议题引用胶囊优化", TopicTags.short("议题引用胶囊优化·悬浮看标题状态·分类Tag自定义·不悬浮加载"))
        assertEquals("推送规范化", TopicTags.short("refactor(notify): 推送规范化: 执行日志不推给人, 推送机器人收成一个 (notice.emit 三档)"))
        assertEquals("命令行等回复移到 VPS 读副本…", TopicTags.short("perf(ctx): 命令行等回复移到 VPS 读副本等, 不再每次连断主 DO (#23241)"))
        assertEquals("hxoad 推送移出主 Hub", TopicTags.short("hxoad 推送移出主 Hub: 推送效果都落在主 Hub, 方案待定"))
        assertEquals("API: 不是类型前缀", TopicTags.short("API: 不是类型前缀"))
        assertEquals("议题引用", TopicTags.full("feat(topic): 议题引用"))
        assertEquals(TopicRefLook.Tag, TopicRefLook.DEFAULT)
    }

    private fun scene(look: TopicRefLook, name: String, refs: FakeRefs = FakeRefs(), body: @Composable () -> Unit) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalTopicRefs provides refs, LocalTopicRefLook provides look) {
                AioaTheme(Appearance(dark = true)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        // 别人三条里 6 个, 我那条 2 个; 不认的与看不到的不画
        assertEquals(REF_COUNT, onAllNodesWithTag(TOPIC_REF_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        onRoot().captureRoboImage("$OUT/$name.png")
        onAllNodes(hasTestTag(TOPIC_REF_TAG) and hasContentDescription("议题 #24890 ", substring = true), useUnmergedTree = true)[0].performClick()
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

    @Test fun 分类块_默认() = scene(TopicRefLook.Tag, "00-chat-tag") { Chat() }
    @Test fun 分类点() = scene(TopicRefLook.Dot, "00-chat-dot") { Chat() }
    @Test fun 胶囊() = scene(TopicRefLook.Pill, "01-chat-pill") { Chat() }

    /** 长按胶囊出议题卡 (#1838): 只看标题与状态 / 显示目标与现在 (本地有) / 本地没有时 点一下加载; 都不发请求。 */
    private fun peek(body: TopicRefBody, id: Long, name: String) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val refs = FakeRefs()
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalTopicRefs provides refs, LocalTopicRefLook provides TopicRefLook.Tag, LocalTopicRefBody provides body) {
                AioaTheme(Appearance(dark = true)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { Chat() } }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onAllNodes(hasTestTag(TOPIC_REF_TAG) and hasContentDescription("议题 #$id ", substring = true), useUnmergedTree = true)[0].performTouchInput { longClick() }
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(1, onAllNodesWithTag(TOPIC_REF_CARD_TAG, useUnmergedTree = true).fetchSemanticsNodes().size, "长按出议题卡")
        assertEquals(emptyList(), refs.opened, "长按不打开")
        // 卡在 KitOverlay 弹层里, 是第二个根; 截弹层那一层 (遮罩 + 底部卡)
        onAllNodes(isRoot()).onLast().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 长按卡_只看标题() = peek(TopicRefBody.Off, 25914, "05-peek-off")
    @Test fun 长按卡_内容() = peek(TopicRefBody.Local, 24890, "05-peek-local")
    @Test fun 长按卡_点一下加载() = peek(TopicRefBody.Local, 25914, "05-peek-load")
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
        assertEquals(TopicRefLook.entries.size * 5, onAllNodesWithTag(TOPIC_REF_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        onRoot().captureRoboImage("$OUT/04-settings-preview.png")
    }
}
