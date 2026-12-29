package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvFeats
import com.hengxin.aioa.ui.pview.PvJson
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import java.net.URI
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.jetbrains.skia.Image
import org.json.JSONObject

// 插件界面富节点 (#2351) 亮暗手机宽截图: hero / rating / sheet, 海报 rail 与 rows + aux, 带数可点的 chips, 行 cover / stars, actions.block;
// 样例与协议单测, Web, 服务端同一份 (protocol/fixtures/plugin-view/media.json): view 是带 ?vf= 的新端拿到的, legacy 是旧端降级后的样子
private const val PHONE = 400
private const val SHOT_H = 2000
private const val TAG = "media"
private const val OUT = "build/outputs/roborazzi/media"
private const val SHEET_LABEL = "选集"
private const val SHEET_TITLE = "选集 · 全 12 话"
private const val BLOCK_LABEL = "看完第 13 话"
private const val CHIP_LABEL = "奇幻 518"
// 协议 VIEW_FEATS 里安卓还没做的 (乐观补丁等 #2351 u4)
private val LATER = setOf("optimistic")
private val FIXTURE = JSONObject(File("../../../protocol/fixtures/plugin-view/media.json").readText())

private object MediaHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = ""
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

// 先看 build/poster-covers/<文件名> (没网的机器上预先放好), 再联网取; 取不到画占位, 版面不变
private val COVERS = File("build/poster-covers")
private val NetImages = KitImageLoader { url ->
    runCatching {
        val local = File(COVERS, url.substringAfterLast('/'))
        Image.makeFromEncoded(if (local.isFile) local.readBytes() else URI(url).toURL().readBytes()).toComposeImageBitmap()
    }.getOrNull()
}

@OptIn(ExperimentalTestApi::class)
class KitMediaShotsTest {
    private val view = PvJson.view(FIXTURE.getJSONObject("view"))
    private val legacy = PvJson.view(FIXTURE.getJSONObject("legacy"))

    private inline fun <reified T : PvNode> List<PvNode>.one(): T = filterIsInstance<T>().first()

    private fun sectionNodes(title: String) = view.nodes.filterIsInstance<PvNode.Section>().first { it.title == title }.nodes

    @Test
    fun parsesFixture() {
        val hero = view.nodes.one<PvNode.Hero>()
        assertEquals("葬送的芙莉莲", hero.title)
        assertEquals("连载至 28 · 预定全 28 话", kitHeroFacts(hero.facts.map { KitFact(it.label, it.value.orEmpty()) }))
        assertEquals(PvRating(8.9f, 10, 1796, 617, 8, null, hero.rating?.action), hero.rating)
        assertEquals("rate", hero.rating?.action?.call)
        assertEquals(3, hero.actions.first().menu.size)
        val block = view.nodes.one<PvNode.Actions>()
        assertTrue(block.block)
        assertEquals(BLOCK_LABEL, block.items.first().label)
        val sheet = view.nodes.one<PvNode.Sheet>()
        assertEquals(SHEET_LABEL, sheet.label)
        assertEquals(SHEET_TITLE, sheet.title)
        assertEquals(12, (sheet.nodes.first() as PvNode.Grid).items.size)
        val chips = view.nodes.one<PvNode.Chips>()
        assertTrue(chips.counted())
        assertEquals(listOf(PvChip("奇幻", 518, chips.chips[0].action, true), PvChip("冒险", 432, chips.chips[1].action), PvChip("治愈")), chips.chips)
        val rail = sectionNodes("继续观看").one<PvNode.Posters>()
        assertEquals(PV_LAYOUT_RAIL, rail.layout)
        val rows = sectionNodes("在看").one<PvNode.Posters>()
        assertEquals(PV_LAYOUT_ROWS, rows.layout)
        assertEquals("detail", rows.items.first().aux?.call)
        // aux 只在 rows 画成按钮, 别的排法接在长按菜单最后
        assertEquals(3, posterMenu(rows.items.first(), rows = true).size)
        assertEquals("detail", posterMenu(rows.items.first(), rows = false).last().call)
        val review = sectionNodes("评价")
        assertEquals(PvRating(7.7f, 10, 1796, 617), review.one<PvNode.Rating>().body)
        val r1 = review.one<PvNode.Rows>().rows.first()
        assertEquals(PvRowCover("https://lain.bgm.tv/r/400/pic/cover/l/13/c5/400602_ZI8Y9.jpg", PV_COVER_ROUND), r1.cover)
        assertEquals(PvStars(9f, 10), r1.stars)
        assertEquals("8.9", kitScoreText(8.9f))
        assertEquals("8", kitScoreText(8f))
        assertEquals("1796 人评分 · #617", kitRatingMeta(1796, 617))
    }

    // 旧端降级后只剩老节点; 新端带的能力 = 协议全部能力 - 还没做的
    @Test
    fun legacyAndFeats() {
        fun walk(ns: List<PvNode>): List<PvNode> = ns.flatMap { n -> listOf(n) + if (n is PvNode.Section) walk(n.nodes) else emptyList() }
        val all = walk(legacy.nodes)
        assertTrue(all.none { it is PvNode.Hero || it is PvNode.Rating || it is PvNode.Sheet })
        assertTrue(all.filterIsInstance<PvNode.Posters>().all { it.layout == PV_LAYOUT_WALL })
        val feats = FIXTURE.getJSONArray("feats").let { a -> (0 until a.length()).map { a.getString(it) } }
        assertEquals(feats.filter { it !in LATER }, PvFeats.ALL)
    }

    @Test
    fun light() = shot("media-light", view, dark = false)

    @Test
    fun dark() = shot("media-dark", view, dark = true)

    // 同一份界面降级给旧端的样子, 对照看新节点替掉了什么
    @Test
    fun legacyDark() = shot("media-legacy-dark", legacy, dark = true)

    // 底部弹层: 页上按钮点开, 集数格在弹层里
    @Test
    fun sheetOpen() = shot("media-sheet-dark", view, dark = true) {
        onAllNodesWithText(SHEET_LABEL).onFirst().performClick()
        waitForIdle()
        onNodeWithText(SHEET_TITLE).assertExists()
    }

    // 点评分, 带数标签, 全宽按钮各执行自己的动作
    @Test
    fun actionsRun() {
        val calls = mutableListOf<String>()
        val host = object : PvHost by MediaHost {
            override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) {
                calls += action.call
                done(true)
            }
        }
        runDesktopComposeUiTest(PHONE, SHOT_H) {
            setContent { Body(view, dark = false, host = host) }
            waitForIdle()
            onNodeWithText(CHIP_LABEL).performClick()
            onNodeWithText(BLOCK_LABEL).performClick()
            onNodeWithText("8.9").performClick()
            waitForIdle()
            assertEquals(listOf("tag", "watched", "rate"), calls)
        }
    }

    @androidx.compose.runtime.Composable
    private fun Body(v: PluginView, dark: Boolean, host: PvHost = MediaHost) {
        AioaTheme(Appearance(dark = dark)) {
            CompositionLocalProvider(LocalKitImages provides NetImages) {
                Adaptive(Modifier) {
                    Column(Modifier.width(PHONE.dp).background(Aioa.colors.background).padding(16.dp).testTag(TAG)) { PluginViewBody(v, host) }
                }
            }
        }
    }

    private fun shot(name: String, v: PluginView, dark: Boolean, step: ComposeUiTest.() -> Unit = {}) = runDesktopComposeUiTest(PHONE, SHOT_H) {
        setContent { Body(v, dark) }
        waitForIdle()
        Thread.sleep(3000)
        waitForIdle()
        step()
        waitForIdle()
        Thread.sleep(800)
        waitForIdle()
        File(OUT).mkdirs()
        // 弹层是另一个根, 打开时取最上层的根截 (同 KitBgmDetailShotsTest)
        if (name.contains("sheet")) onAllNodes(isRoot()).onLast().captureRoboImage("$OUT/$name.png")
        else onNodeWithTag(TAG).captureRoboImage("$OUT/$name.png")
    }
}
