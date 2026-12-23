package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.time.Duration.Companion.minutes
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.ui.feed.FeedBubbleBody
import com.hengxin.aioa.ui.feed.FeedCardBody
import com.hengxin.aioa.ui.feed.FeedItem
import com.hengxin.aioa.ui.feed.FeedFacts
import com.hengxin.aioa.ui.feed.LABEL_NOISE
import com.hengxin.aioa.ui.feed.LABEL_USEFUL
import com.hengxin.aioa.ui.feed.MARK_STAR
import com.hengxin.aioa.ui.feed.MARK_USED
import com.hengxin.aioa.ui.feed.feedMenu
import com.hengxin.aioa.ui.feed.FeedTab
import com.hengxin.aioa.ui.feed.NOISE_ASK
import com.hengxin.aioa.ui.feed.NOISE_DESC
import com.hengxin.aioa.ui.feed.NOISE_FIELD
import com.hengxin.aioa.ui.feed.NOISE_HINT
import com.hengxin.aioa.ui.feed.NOISE_TITLE
import com.hengxin.aioa.ui.feed.NOISE_TOAST
import androidx.compose.foundation.layout.width
import com.hengxin.aioa.ui.feed.FeedMarkStore
import com.hengxin.aioa.ui.feed.FeedPeekActions
import com.hengxin.aioa.ui.feed.FeedPeekBody
import com.hengxin.aioa.ui.feed.LocalFeedTags
import com.hengxin.aioa.ui.feed.feedDetailView
import com.hengxin.aioa.ui.feed.feedItemOf
import com.hengxin.aioa.ui.feed.parseFeedTags
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

// 信息流条目 (#666) 的真件截图: 卡片 (FeedCardBody), 点开后的过渡层 (FeedPeekBody 放进 Sheet 同款 SheetSurface, 后面是变暗的信息流),
// 聊天里的推送卡 (FeedBubbleBody 在群聊里), 详情图片看大图 (KitImageViewer) 与取不到时退回的链接行; 条目取协议样例 protocol/fixtures/feed/cards.json;
// 412 dp 宽 2 倍, 暗色铺内置壁纸, 亮色对照; README 图是 Glance 仓库 README 截图的缩小版 (resources/feed, 截图不联网)
private const val W = 412
private const val PHONE_H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/feed"
private const val SETTLE_MS = 1600L
private const val TOAST_SETTLE_MS = 400L

// 琉璃过渡层整张高图在 CI 上单张超过 60 秒; 只管内层, 外层 runTest 的超时在 ui/build.gradle.kts
private val SHOT_TIMEOUT = 10.minutes
private const val WALL_DIM = 0.35f
private val FX = JSONObject(File("../../../protocol/fixtures/feed/cards.json").readText())
private val TAGS = parseFeedTags(FX.getJSONArray("tags"))
private fun feed(f: Int) = FX.getJSONArray("feeds").getJSONObject(f)
private fun items(f: Int): List<FeedItem> = feed(f).let { o -> o.getJSONArray("items").let { a -> (0 until a.length()).mapNotNull { feedItemOf(a.getJSONObject(it), o.getString("source"), FX.getLong("base"), f.toLong()) } } }
private val GLANCE: ImageBitmap = org.jetbrains.skia.Image.makeFromEncoded(File("src/desktopTest/resources/feed/glance-readme.jpg").readBytes()).toComposeImageBitmap()
private val IMAGES = KitImageLoader { GLANCE }
private val NO_IMAGES = KitImageLoader { null }
private val SHEET_SHAPE = androidx.compose.foundation.shape.RoundedCornerShape(Liuli.radius)
private val NO_ACTIONS = FeedPeekActions(browse = {}, copy = {}, close = {})

internal class MemMarks(vararg on: Pair<String, FeedFacts>) : FeedMarkStore {
    private val map = mutableMapOf(*on)
    override var version by mutableIntStateOf(0)
        private set
    override fun facts(key: String) = map[key] ?: FeedFacts()
    override val moved = HashSet<String>()
    override fun set(key: String, to: FeedFacts, done: (String?) -> Unit) {
        map[key] = to
        version++
        done(null)
    }
}

/** 信息流页上的卡片, 上面盖着过渡层 (同 Sheet: 遮罩 + SheetSurface; 有壁纸时面下垫琉璃, 同 Sheet 的 WindowGlass)。 */
@Composable
private fun PeekScene(feedAt: Int, item: Int, glass: Boolean = true) {
    val marks = remember { MemMarks() }
    val list = items(feedAt)
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            list.forEach { FeedCardBody(it, marks, Modifier.fillMaxWidth()) {} }
        }
        Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = Liuli.SCRIM)))
        SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 48.dp, bottom = 8.dp).then(if (glass) Modifier.overlayGlass(SHEET_SHAPE, OverlayTier.sheet) else Modifier)) {
            FeedPeekBody(list[item], marks, null, NO_ACTIONS, now = { FX.getLong("base") })
        }
    }
}

/** 反馈菜单 (#678): 开源群第一条已收藏且带原帖链接, 第二条标了有用; 长按第一条弹出的菜单 (GlassMenu 是弹窗, 场景里同窗口摆菜单内容) */
@Composable
private fun MenuScene(glass: Boolean = true) {
    val list = items(1)
    val marks = remember { MemMarks(list[0].key to FeedFacts(state = MARK_STAR), list[1].key to FeedFacts(label = LABEL_USEFUL)) }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            list.forEach { FeedCardBody(it, marks, Modifier.fillMaxWidth()) {} }
        }
        val menu: @Composable () -> Unit = { kitMenuShown(feedMenu(marks, list[0].key, list[0].url, {})).forEach { m -> if (m.sep) GlassMenuDivider() else CheckItem(m.label, m.checked == true, {}, icon = m.icon) } }
        val at = Modifier.align(Alignment.TopEnd).padding(top = 160.dp, end = 24.dp).width(200.dp)
        if (glass) Column(at.overlayGlass(SHEET_SHAPE, OverlayTier.sheet).padding(6.dp)) { menu() } else Card(at) { menu() }
    }
}

/** 选 "噪音…" 后的理由框 (TextDialog 的卡, 文案同 Web, 空着也能提交) */
@Composable
private fun NoiseScene() = Box(Modifier.fillMaxSize().padding(16.dp), contentAlignment = Alignment.Center) {
    SheetSurface(Modifier.fillMaxWidth().overlayGlass(SHEET_SHAPE, OverlayTier.sheet)) {
        TextDialogBody(NOISE_TITLE, "", {}, {}, {}, label = NOISE_FIELD, placeholder = NOISE_HINT, confirmLabel = NOISE_TITLE, description = NOISE_DESC, allowEmpty = true)
    }
}

/** 全部页: 标了噪音的条目已移走, 底部 toast "会少推这类" 带撤销 */
@Composable
private fun NoiseListScene(marks: FeedMarkStore, list: List<FeedItem>) {
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        list.filter { marks.inTab(it, FeedTab.ALL, 0) }.forEach { FeedCardBody(it, marks, Modifier.fillMaxWidth()) {} }
    }
}

private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val PRICE = Who("price", "价格 Agent", WhoKind.Agent, Color.Unspecified, role = "仅推送")
private val MSGS = listOf(
    ChatMsg("m1", ME, "@价格 Agent 帮我盯 DDR5 32G 6000 和 SN850X 2T, 到 900 左右告诉我", "09:02", divider = "今天 09:02"),
    ChatMsg("m2", PRICE, "推送卡", "09:12", bare = true),
)

/** 聊天里的推送卡: 价格群里一条 feed 消息, 每条是同一张卡片, 点了出上面的过渡层。 */
@Composable
private fun BubbleRoom() {
    val marks = remember { MemMarks() }
    val room = remember { ChatRoomState(ME) { "09:13" }.apply { MSGS.forEach { append(it, animate = false) }; names = true; subtitle = "仅推送" } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = if (msg.id == "m2") ({ _: Color -> FeedBubbleBody(items(0), {}) { FeedCardBody(it, marks, Modifier.fillMaxWidth()) {} } }) else null
        }
    }
    ChatRoom(room, handler, "价格盯梢", count = 2)
}

/**
 * 按注意力分层的卡片 (#710): 一个群 "全部" 页的卡片列表 (信息流页同款), [pin] 让第一条的迷你走势固定读一个点 (按住的样子);
 * 本人信号与 Web ?mock=feed 同一份: 第一条收藏, 第二条有用, 第四条噪音 (不在全部页), 两端截图卡片数一致
 */
@Composable
private fun ShapesScene(feedAt: Int, pin: Int? = null) {
    val list = items(feedAt)
    val marks = remember { MemMarks(*listOfNotNull(list.getOrNull(0)?.let { it.key to FeedFacts(state = MARK_STAR) }, list.getOrNull(1)?.let { it.key to FeedFacts(label = LABEL_USEFUL) }, list.getOrNull(3)?.let { it.key to FeedFacts(label = LABEL_NOISE, note = "早就知道了") }).toTypedArray()) }
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 同信息流页 (FeedView): 打断卡排最前
        list.filter { marks.inTab(it, FeedTab.ALL, 0) }.sortedByDescending { it.shape == FeedDeep.SHAPE_ALERT }.forEachIndexed { i, it -> FeedCardBody(it, marks, Modifier.fillMaxWidth(), sparkPin = pin.takeIf { i == 0 }) {} }
    }
}

@OptIn(ExperimentalTestApi::class)
class FeedDeepShotTest {
    private fun shot(name: String, h: Int, dark: Boolean = true, images: KitImageLoader = IMAGES, test: DesktopComposeUiTest.() -> Unit = {}, body: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (h * SCALE).toInt(), EmptyCoroutineContext, EmptyCoroutineContext, SHOT_TIMEOUT) {
            val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
            setContent {
                CompositionLocalProvider(LocalReduceMotion provides true, LocalDensity provides Density(SCALE), LocalKitImages provides images, LocalFeedTags provides TAGS) {
                    if (dark) {
                        AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                            WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
                        }
                    } else {
                        AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            onRoot().captureRoboImage("$OUT/$name.png")
        }

    @Test fun 价格过渡层_暗色() = shot("feed-peek-price-dark", 1480, test = {
        onNodeWithText("建议: 等").assertExists()
        onNodeWithText("为什么这么判断").assertExists()
    }) { PeekScene(0, 0) }

    @Test fun 价格过渡层_亮色() = shot("feed-peek-price-light", 1480, dark = false) { PeekScene(0, 0, glass = false) }

    @Test fun 开源过渡层_暗色() = shot("feed-peek-oss-dark", 1800, test = {
        onNodeWithText("同类对比").assertExists()
        onNodeWithText("看大图").assertExists()
        onNodeWithText("Homepage").assertExists()
    }) { PeekScene(1, 0) }

    @Test fun 关照过渡层_暗色() = shot("feed-peek-care-dark", 1000, test = {
        onNodeWithText("为什么推给你").assertExists()
    }) { PeekScene(2, 0) }

    @Test fun 聊天推送卡_暗色() = shot("feed-bubble-dark", PHONE_H, test = { onNodeWithText("价格 Agent · 2 条").assertExists() }) { BubbleRoom() }

    @Test fun 聊天推送卡_亮色() = shot("feed-bubble-light", PHONE_H, dark = false) { BubbleRoom() }

    @Test fun 详情图片看大图() = shot("feed-image-viewer-dark", PHONE_H) { KitImageViewerBody(listOf(KitImage(GLANCE, "Glance README 截图")), onClose = {}) }

    @Test fun 详情图片取不到() = shot("feed-image-fail-dark", 120, images = NO_IMAGES, test = { onNodeWithText("图片: Glance README 截图").assertExists() }) {
        SheetSurface(Modifier.fillMaxWidth().overlayGlass(SHEET_SHAPE, OverlayTier.sheet)) {
            KitMedia("https://raw.githubusercontent.com/glanceapp/glance/main/docs/images/readme-main-image.png", {}, Modifier.padding(horizontal = 16.dp), alt = "Glance README 截图")
        }
    }

    @Test fun 反馈菜单_暗色() = shot("feed-menu-dark", 900, test = {
        assertEquals(2, onAllNodesWithText("有用").fetchSemanticsNodes().size, "卡上的标签与菜单里的勾选项")
        onNodeWithText(NOISE_ASK).assertExists()
        onNodeWithText("复制链接").assertExists()
    }) { MenuScene() }

    @Test fun 反馈菜单_亮色() = shot("feed-menu-light", 900, dark = false) { MenuScene(glass = false) }

    @Test fun 噪音理由_暗色() = shot("feed-noise-dark", 400, test = { onNodeWithText(NOISE_DESC).assertExists() }) { NoiseScene() }

    @Test fun 噪音理由_亮色() = shot("feed-noise-light", 400, dark = false) { NoiseScene() }

    @Test fun 噪音后提示_暗色() {
        val list = items(0)
        val marks = MemMarks(list[0].key to FeedFacts(state = MARK_STAR))
        shot("feed-noise-toast-dark", PHONE_H, test = {
            runOnIdle { marks.noise(list[1].key, "") }
            mainClock.advanceTimeBy(TOAST_SETTLE_MS)
            onNodeWithText(NOISE_TOAST).assertExists()
            onNodeWithText("撤销").assertExists()
        }) { NoiseListScene(marks, list) }
        KitToastState.current = null
    }

    @Test fun 菜单条目两端一致() {
        val m = MemMarks()
        val labels = { url: String? -> kitMenuShown(feedMenu(m, "k", url, {})).map { it.label } }
        assertEquals(listOf("有用", NOISE_ASK, "", "收藏", "用过了", "标失效"), labels(null), "没链接不出打开 / 复制")
        assertEquals(listOf("有用", NOISE_ASK, "", "收藏", "用过了", "标失效", "", "打开原帖", "复制链接"), labels("https://x"))
        m.toggle(MARK_STAR, "k")
        m.toggle(MARK_USED, "k")
        assertEquals(MARK_USED, m.facts("k").state, "三选一")
        m.noise("k", "  广告  ")
        assertEquals(FeedFacts(MARK_USED, LABEL_NOISE, "广告"), m.facts("k"))
        assertEquals(NOISE_TOAST, KitToastState.current?.text)
        assertEquals(false, m.inTab(FeedItem("k", "t", null, null, "x", null, null, null, null, null, emptyList(), "s", 0, 0), FeedTab.ALL, 0), "噪音从全部移走")
        m.toggleLabel(LABEL_USEFUL, "k")
        assertEquals(null, m.facts("k").note, "理由只跟着噪音")
        assertEquals("撤销", KitToastState.current?.action, "成功 toast 带撤销")
        KitToastState.current?.onAction?.invoke()
        assertEquals(FeedFacts(MARK_USED, LABEL_NOISE, "广告"), m.facts("k"), "撤销回到改之前")
        // toast 是全局的, 别留到后面的截图里
        KitToastState.current = null
    }

    // #710: 关照群一屏里 打断 / 深读 / 一眼 三种版式; 开源群 判断卡 (判词大字) 与带金句的一眼卡; 价格群迷你走势按住读数
    @Test fun 分层_关照_暗色() = shot("feed-shapes-care-dark", 1500, test = {
        onNodeWithText("要你处理").assertExists()
        onNodeWithText("读原文").assertExists()
        onNodeWithText("23 楼 · 呼吸科医生").assertExists()
        onNodeWithText("冬季进补", substring = true).assertDoesNotExist()
    }) { ShapesScene(2) }

    @Test fun 分层_关照_亮色() = shot("feed-shapes-care-light", 1500, dark = false) { ShapesScene(2) }

    @Test fun 分层_开源_暗色() = shot("feed-shapes-oss-dark", 1100, test = { onNodeWithText("楼主补充 · 9 楼").assertExists() }) { ShapesScene(1) }

    @Test fun 分层_开源_亮色() = shot("feed-shapes-oss-light", 1100, dark = false) { ShapesScene(1) }

    @Test fun 迷你走势按住读数_暗色() = shot("feed-spark-hold-dark", 760) { ShapesScene(0, pin = 60) }

    @Test fun 迷你走势按住读数_亮色() = shot("feed-spark-hold-light", 760, dark = false) { ShapesScene(0, pin = 60) }

    @Test fun 详情节点都认得() {
        assertEquals(3, feedDetailView(FeedDeep.detail(feed(0).getJSONArray("items").getJSONObject(0).getJSONArray("detail")))?.nodes?.size)
    }
}
