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
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.ui.feed.FeedDetailView
import com.hengxin.aioa.ui.feed.FeedSeriesMini
import com.hengxin.aioa.ui.feed.FeedVerdictTag
import com.hengxin.aioa.ui.feed.feedDetailView
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

// 信息流条目的依据 (#666): 卡片 (判词标签, 迷你走势) 与过渡层里的展开区 (判词提示, 折线, 只读详情), 条目取协议样例 protocol/fixtures/feed/cards.json;
// 412 dp 宽 2 倍, 暗色铺内置壁纸; 详情里的 https 图片由假加载器给色块 (截图不联网)
private const val W = 412
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/feed"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private const val WIDE_W = 640
private const val WIDE_H = 360
private const val WIDE_PAD = 16f
private val FX = JSONObject(File("../../../protocol/fixtures/feed/cards.json").readText())
private fun item(feed: Int, i: Int) = FX.getJSONArray("feeds").getJSONObject(feed).getJSONArray("items").getJSONObject(i)

private object FeedShotHost : PvHost {
    override fun now() = FX.getLong("base")
    override fun local(ts: Long, fmt: String) = "12-13"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(false)
    override fun open(url: String) = Unit
}

// README 截图一类的横图: 两块色带
private val WIDE: ImageBitmap = ImageBitmap(WIDE_W, WIDE_H).also { img ->
    val c = Canvas(img)
    c.drawRect(0f, 0f, WIDE_W.toFloat(), WIDE_H.toFloat(), Paint().apply { color = Color.hsv(220f, 0.35f, 0.25f) })
    c.drawRect(WIDE_PAD, WIDE_PAD, WIDE_W / 3f, WIDE_H - WIDE_PAD, Paint().apply { color = Color.hsv(220f, 0.3f, 0.4f) })
    c.drawRect(WIDE_W / 3f + WIDE_PAD, WIDE_PAD, WIDE_W - WIDE_PAD, WIDE_H / 2f, Paint().apply { color = Color.hsv(160f, 0.4f, 0.5f) })
}
private val IMAGES = KitImageLoader { WIDE }

@Composable
private fun FeedDeepPage(o: JSONObject) {
    val c = Aioa.colors
    val series = FeedDeep.series(o.optJSONObject("series"))
    val verdict = FeedDeep.verdict(o.optJSONObject("verdict"))
    val detail = feedDetailView(FeedDeep.detail(o.optJSONArray("detail")))
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Card(Modifier.fillMaxWidth()) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(o.optString("site"), c.textSecondary, 12)
                verdict?.let { FeedVerdictTag(it) }
            }
            Paragraph(o.getString("title"), c.text, 15, modifier = Modifier.padding(top = 6.dp))
            Paragraph(o.optString("summary"), c.textSecondary, 13, maxLines = 4, modifier = Modifier.padding(top = 4.dp))
            series?.let { FeedSeriesMini(it, verdict, Modifier.padding(top = 8.dp)) }
        }
        SheetSurface(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                Text("点开卡片后", c.text, 15, weight = FontWeight.SemiBold)
                CompositionLocalProvider(LocalKitImages provides IMAGES) {
                    FeedDetailView(series, verdict, detail, FeedShotHost, Modifier.padding(top = 12.dp, bottom = 16.dp))
                }
            }
        }
    }
}

@OptIn(ExperimentalTestApi::class)
class FeedDeepShotTest {
    private fun shot(o: JSONObject, h: Int, name: String, test: androidx.compose.ui.test.DesktopComposeUiTest.() -> Unit = {}) = runDesktopComposeUiTest((W * SCALE).toInt(), (h * SCALE).toInt()) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { FeedDeepPage(o) } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        test()
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 价格_暗色() = shot(item(0, 0), 1040, "feed-price-dark") {
        onNodeWithText("建议: 等").assertExists()
        onNodeWithText("为什么这么判断").assertExists()
    }

    @Test fun 开源_暗色() = shot(item(1, 0), 1010, "feed-oss-dark") {
        onNodeWithText("同类对比").assertExists()
    }

    @Test fun 详情节点都认得() {
        assertEquals(3, feedDetailView(FeedDeep.detail(item(0, 0).getJSONArray("detail")))?.nodes?.size)
    }
}
