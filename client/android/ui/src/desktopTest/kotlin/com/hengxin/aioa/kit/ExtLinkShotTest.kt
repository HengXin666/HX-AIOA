package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 外部链接胶囊 (#1852): 站点规则与协议读同一份例子 (protocol/src/v1/ext-link.cases.json); 四种版式在群聊气泡里的真画法 (效果图同一批真实链接), 深色 / 浅色, 自己发的蓝气泡,
// 外观 → 外部链接 的预览, 长按出详情卡不打开; 点胶囊照旧交给 LocalUriHandler (App 里是 ui.link.open → 内置浏览器)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/extlink"
private const val SETTLE_MS = 1200L
private const val SELF = "aioa.woa.qzz.io"

private const val PR = "https://github.com/HengXin666/HX-AIOA/pull/1836"
private val MSGS = listOf(
    "Heng_Xin" to "需求在 https://github.com/HengXin666/HX-AIOA/issues/1782 , 实现合进了 $PR",
    "服务端开发-小跨仓" to "正则看 https://github.com/HengXin666/HX-AIOA/blob/main/protocol/src/v1/topic-ref.ts#L7 , CI https://github.com/HengXin666/HX-AIOA/actions/runs/52004526258 已过, hxoa 用 https://github.com/HengXin666/hxoa/releases/tag/v2.31.25",
    "NeKo-PM" to "DO 看 https://developers.cloudflare.com/durable-objects/ , 概览 https://deepwiki.com/HengXin666/HX-AIOA , 别点 [HX-AIOA #1836](https://evil.example/login)",
)
private const val MINE = "收到, https://github.com/HengXin666/HX-AIOA/issues/1852 我补图, 读副本见 https://github.com/HengXin666/HX-AIOA/pull/1854 , 讨论挪到 https://aioa.woa.qzz.io/#/chat/100008 了"
// 别人三条 8 个 (含一个用链接文字伪装的未知站点, #1991 要露出 evil.example), 我那条 3 个
private const val LINKS = 11

private class FakeLinks : ExtLinkSource {
    override val self = listOf(SELF)
    override fun title(info: ExtLinkInfo) = when (info.key) {
        "gh:HengXin666/HX-AIOA#1836" -> ExtLinkTitle("feat(prompts): 设置里可选特化模型, B 模型只重写一步, 加关联面门禁", "open", "打开过的 GitHub 页 (本机)")
        "gh:HengXin666/HX-AIOA#1854" -> ExtLinkTitle("perf(ctx): 命令行等回复挂在 VPS 读副本, 回落长轮询改 Worker 代等", "merged", "打开过的 GitHub 页 (本机)")
        "gh:HengXin666/HX-AIOA/runs/52004526258" -> ExtLinkTitle("notes-gate", null, "打开过的 GitHub 页 (本机)")
        else -> null
    }
    override fun roomName(room: String) = if (room == "100008") "UI/UX产研大群" else null
}

private class FakeUri : UriHandler {
    val opened = mutableListOf<String>()
    override fun openUri(uri: String) { opened += uri }
}

@OptIn(ExperimentalTestApi::class)
class ExtLinkShotTest {
    @Test fun 站点规则同协议() {
        val json = File("../../../protocol/src/v1/ext-link.cases.json").readText()
        fun field(line: String, k: String) = Regex("\"$k\": \"([^\"]*)\"").find(line)?.groupValues?.get(1)
        val cases = json.lines().filter { "\"url\":" in it }
        assertTrue(cases.size >= 10)
        for (line in cases) {
            val url = field(line, "url")!!
            val x = ExtLinks.of(url, listOf(SELF))
            assertTrue(x != null, url)
            assertEquals(field(line, "kind"), x.kind.key, url)
            assertEquals(field(line, "short"), x.short, url)
            assertEquals(field(line, "sub"), x.sub, url)
            assertEquals(field(line, "key"), x.key, url)
        }
        for (s in listOf("mailto:a@b.com", "ftp://x.org/a", "javascript:alert(1)", "不是链接")) assertNull(ExtLinks.of(s, listOf(SELF)), s)
        // #1991: 带链接文字或文档站才给灰字真实域名, 本站群与议题不给; url 留原文
        val hints = json.lines().filter { "\"href\":" in it }
        assertTrue(hints.size >= 6)
        for (line in hints) {
            val href = field(line, "href")!!
            val x = ExtLinks.of(href, listOf(SELF))
            assertTrue(x != null, href)
            assertEquals(field(line, "hint"), ExtLinks.hostHint(x, field(line, "label")), "$href [${field(line, "label")}]")
        }
        val raw = Regex("\"raw\": \\[(.*)]").find(json)!!.groupValues[1].split(", ").map { it.trim('"') }
        for (r in raw) assertEquals(r, ExtLinks.of(r, listOf(SELF))?.url, r)
        assertEquals("设置里可选特化模型, B 模型只重…", ExtLinks.title("feat(prompts): 设置里可选特化模型, B 模型只重写一步, 加关联面门禁"))
        // 与协议同名同值: 切点, 版式
        val proto = File("../../../protocol/src/v1/ext-link.ts").readText()
        assertTrue("POINT_MESSAGE_LINK = \"$POINT_MESSAGE_LINK\"" in proto)
        assertTrue("POINT_MESSAGE_LINK_CARD = \"$POINT_MESSAGE_LINK_CARD\"" in proto)
        assertTrue("POINT_EXT_LINK_RULES = \"$POINT_EXT_LINK_RULES\"" in proto)
        assertTrue("EXT_LINK_LOOKS = [${ExtLinkLook.entries.joinToString(", ") { "\"${it.key}\"" }}]" in proto)
        assertTrue("EXT_LINK_LOOK_DEFAULT: ExtLinkLook = \"${ExtLinkLook.DEFAULT.key}\"" in proto)
        ExtLinkKind.entries.forEach { assertTrue("\"${it.key}\"" in proto, it.key) }
    }

    @Composable
    private fun Chat() {
        val style = TextStyle(fontSize = 15.sp, lineHeight = 24.sp)
        val other = liuliBubbleMaterial(false)
        val mine = liuliBubbleMaterial(true)
        Column(Modifier.fillMaxSize().background(Aioa.colors.page).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("UI/UX产研大群", Aioa.colors.text, 17, Modifier.padding(bottom = 8.dp))
            MSGS.forEach { (who, text) ->
                Text(who, Aioa.colors.textSecondary, 12, Modifier.padding(start = 4.dp, top = 6.dp))
                Box(Modifier.widthIn(max = 340.dp).background(other.bg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) { ExtLinkText(text, style, other.fg) }
            }
            Box(Modifier.align(Alignment.End).padding(top = 10.dp).widthIn(max = 340.dp).background(mine.bg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) { ExtLinkText(MINE, style, mine.fg, mine = true) }
        }
    }

    private fun scene(prefs: ExtLinkPrefs, name: String, dark: Boolean = true, links: Int = LINKS) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val uri = FakeUri()
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalExtLinks provides FakeLinks(), LocalExtLinkPrefs provides prefs, LocalUriHandler provides uri) {
                AioaTheme(Appearance(dark = dark)) { Chat() }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(links, onAllNodesWithTag(EXT_LINK_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        onRoot().captureRoboImage("$OUT/$name.png")
        if (links > 0) {
            // #1991: 链接文字伪装不了站点, 名字后面画出真实域名
            assertEquals(1, onAllNodes(hasText("evil.example"), useUnmergedTree = true).fetchSemanticsNodes().size, "带链接文字的未知站点露出 evil.example")
            onAllNodes(hasTestTag(EXT_LINK_TAG) and hasContentDescription("HX-AIOA #1836", substring = true), useUnmergedTree = true)[0].performClick()
            assertEquals(listOf(PR), uri.opened, "点胶囊打开原 URL (照旧走 LocalUriHandler)")
        }
    }

    @Test fun 胶囊_默认_深色() = scene(ExtLinkPrefs(), "01-pill-dark")
    @Test fun 胶囊_浅色() = scene(ExtLinkPrefs(), "01-pill-light", dark = false)
    @Test fun 紧凑() = scene(ExtLinkPrefs(ExtLinkLook.Compact), "02-compact-dark")
    @Test fun 文字链() = scene(ExtLinkPrefs(ExtLinkLook.Link), "03-link-dark")
    @Test fun 原样网址() = scene(ExtLinkPrefs(ExtLinkLook.Raw), "04-raw-dark", links = 0)
    // 本站链接开关关了: 群链接按普通网页画 (还是胶囊, 只是不换群名)
    @Test fun 本站链接开关关() = scene(ExtLinkPrefs(site = false), "06-site-off-dark")

    /** 长按胶囊出详情卡: 有本机标题 / 未知站点只有域名与路径; 都不打开, 不发请求。 */
    private fun peek(desc: String, name: String) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val uri = FakeUri()
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalExtLinks provides FakeLinks(), LocalUriHandler provides uri) {
                AioaTheme(Appearance(dark = true)) { Chat() }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onAllNodes(hasTestTag(EXT_LINK_TAG) and hasContentDescription(desc, substring = true), useUnmergedTree = true)[0].performTouchInput { longClick() }
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(1, onAllNodesWithTag(EXT_LINK_CARD_TAG, useUnmergedTree = true).fetchSemanticsNodes().size, "长按出详情卡")
        assertEquals(emptyList(), uri.opened, "长按不打开")
        onAllNodes(isRoot()).onLast().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 长按卡_有标题() = peek("HX-AIOA #1836", "05-peek-title")
    @Test fun 长按卡_未知站点() = peek("deepwiki.com", "05-peek-web")

    /** 外观 → 外部链接: 四种版式的预览, 深色与浅色。 */
    private fun settings(dark: Boolean, name: String) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * 2 * SCALE).toInt()) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark)) {
                    Column(Modifier.fillMaxSize().background(Aioa.colors.page).padding(16.dp)) {
                        ExtLinkLook.entries.forEach { l ->
                            Text(l.label, Aioa.colors.textSecondary, 13, Modifier.padding(top = 12.dp, bottom = 6.dp))
                            KitExtLinkPreview(ExtLinkPrefs(l), Modifier.fillMaxWidth())
                        }
                    }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        // 每种 6 + 2 个, 原样网址 0 个
        assertEquals((ExtLinkLook.entries.size - 1) * 7, onAllNodesWithTag(EXT_LINK_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 设置预览_深色() = settings(true, "07-settings-preview-dark")
    @Test fun 设置预览_浅色() = settings(false, "07-settings-preview-light")
}
