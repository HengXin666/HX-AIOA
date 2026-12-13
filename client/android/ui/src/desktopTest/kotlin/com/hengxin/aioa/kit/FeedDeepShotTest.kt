package com.hengxin.aioa.kit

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

// 琉璃过渡层整张高图在 CI 上渲染要一分多钟, 默认 60s 不够
private val SHOT_TIMEOUT = 5.minutes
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

private class MemMarks(vararg on: Pair<String, String>) : FeedMarkStore {
    private val sets = mutableMapOf<String, MutableSet<String>>().apply { on.forEach { (s, k) -> getOrPut(s) { mutableSetOf() }.add(k) } }
    override var version by mutableIntStateOf(0)
        private set
    override fun has(set: String, key: String) = sets[set]?.contains(key) == true
    override fun toggle(set: String, key: String) {
        val s = sets.getOrPut(set) { mutableSetOf() }
        if (!s.remove(key)) s.add(key)
        version++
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

    @Test fun 详情节点都认得() {
        assertEquals(3, feedDetailView(FeedDeep.detail(feed(0).getJSONArray("items").getJSONObject(0).getJSONArray("detail")))?.nodes?.size)
    }
}
