package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 云 Agent 群消息的两种版式 (#1835): 排版与协议 turnLayout 读同一份样例, 文案与切点同协议; 外观 → 云 Agent 消息 的设置预览出图 (照 #1826 TopicRefShotTest)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/turnlayout"
private const val SETTLE_MS = 1200L
private const val PROTO = "../../../protocol/src/v1/turn-layout.ts"
private const val CASES = "../../../protocol/fixtures/turn-layout/cases.json"

@OptIn(ExperimentalTestApi::class)
class TurnLayoutShotTest {
    @Test fun 排版同协议样例() {
        val cases = JSONObject(File(CASES).readText()).getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val rows = c.getJSONArray("rows").let { a ->
                (0 until a.length()).map { j ->
                    val r = a.getJSONObject(j)
                    val t = r.optJSONObject("turn")
                    TurnRowIn(r.getLong("seq"), r.getLong("ts"), r.getString("from"), t?.let { TurnSpan(it.getLong("start"), it.getLong("upd"), if (it.has("src")) it.getLong("src") else null) }, r.optBoolean("hidden"))
                }
            }
            for (l in TurnLayout.entries) {
                val want = c.getJSONObject(l.key)
                val out = turnLayout(rows, l)
                val slots = out.slots.map { s -> when (s) { is TurnSlot.Msg -> s.seq.toString(); is TurnSlot.Moved -> "${if (s.near) "near" else "moved"}:${s.card}" } }
                val ws = want.getJSONArray("slots").let { a -> (0 until a.length()).map { a.get(it).toString() } }
                assertEquals(ws, slots, "${c.getString("name")} · ${l.key}")
                val wl = want.getJSONArray("locate").let { a -> (0 until a.length()).associate { a.getJSONArray(it).getLong(0) to a.getJSONArray(it).getLong(1) } }
                assertEquals(wl, out.locate, "${c.getString("name")} · ${l.key} 定位")
                val wk = want.optJSONArray("link")?.let { a -> (0 until a.length()).associate { a.getJSONArray(it).getLong(0) to a.getJSONArray(it).getLong(1) } }.orEmpty()
                assertEquals(wk, out.link, "${c.getString("name")} · ${l.key} 虚线")
            }
        }
    }

    @Test fun 文案与切点同协议() {
        val proto = File(PROTO).readText()
        assertTrue("TURN_LAYOUTS = [${TurnLayout.entries.joinToString(", ") { "\"${it.key}\"" }}]" in proto)
        assertTrue("TURN_LAYOUT_DEFAULT: TurnLayout = \"${TurnLayout.DEFAULT.key}\"" in proto)
        TurnLayout.entries.forEach { l -> assertTrue("${l.key}: \"${l.label}\"" in proto, l.key); assertTrue("${l.key}: \"${l.note}\"" in proto, l.key) }
        assertTrue("TURN_LAYOUT_TITLE = \"${TurnLayouts.TITLE}\"" in proto)
        assertTrue("TURN_LAYOUT_POINT = \"${TurnLayouts.POINT}\"" in proto)
        assertTrue("TURN_LAYOUT_PREF_POINT = \"${TurnLayouts.PREF_POINT}\"" in proto)
        assertTrue("TURN_LOCATE = \"${TurnLayouts.LOCATE}\"" in proto)
        assertTrue("TURN_LAYOUT_RECOMMENDED = \"${TurnLayouts.RECOMMENDED}\"" in proto)
        assertTrue("TAIL_REPLIED = \"${TurnLayouts.REPLIED}\"" in proto)
        assertTrue("TURN_NEAR_ROWS = ${TurnLayouts.NEAR_ROWS};" in proto)
        assertTrue("`\${name} 的消息已移到最新 ↓ (\${time} 更新)`" in proto)
        assertTrue("`\${name} 工作中 · 跳到它的消息 ↓`" in proto)
        assertEquals("Hark 的消息已移到最新 ↓ (14:52 更新)", TurnLayouts.movedLine("Hark", "14:52"))
        assertEquals("Hark 工作中 · 跳到它的消息 ↓", TurnLayouts.pillLine("Hark"))
    }

    /** 外观 → 云 Agent 消息: 两个选项 (默认 顶到最新, 标推荐) 与两张示意预览, 选中的描边; 点另一张换过去 (同 App AppearancePage 的 TurnLayoutSection)。 */
    private fun settings(start: TurnLayout, name: String) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        var picked by mutableStateOf(start)
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true)) {
                    Column(Modifier.fillMaxSize().background(Aioa.colors.page).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(TurnLayouts.TITLE, Aioa.colors.text, 17)
                        Text("群里云 Agent 那条消息有新内容时怎么排, 只改本机。", Aioa.colors.textSecondary, 13)
                        KitRowGroup {
                            TurnLayout.entries.forEach { l ->
                                val label = if (l == TurnLayout.DEFAULT) "${l.label} (${TurnLayouts.RECOMMENDED})" else l.label
                                KitRow(label, lead = { GlassGlyph("message-square") }, end = { Box(Modifier.size(18.dp)) { if (l == picked) Icon("check", Aioa.colors.accent, 18.dp) } }, onClick = { picked = l })
                            }
                        }
                        TurnLayout.entries.forEach { l -> KitTurnLayoutPreview(l, l == picked, Modifier.fillMaxWidth().pointerTap { picked = l }) }
                    }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(2, onAllNodesWithTag(TURN_PREVIEW_TAG, useUnmergedTree = true).fetchSemanticsNodes().size, "两种版式都能预览")
        onNodeWithText("${TurnLayout.Latest.label} (${TurnLayouts.RECOMMENDED})").assertExists()
        onNodeWithText(TurnLayouts.movedLine("Hark", "14:52")).assertExists()
        onNodeWithText(TurnLayouts.pillLine("Hark")).assertExists()
        onRoot().captureRoboImage("$OUT/$name.png")
        val other = TurnLayout.entries.first { it != start }
        onAllNodesWithText(if (other == TurnLayout.DEFAULT) "${other.label} (${TurnLayouts.RECOMMENDED})" else other.label)[0].performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(other, picked, "点另一个选项换过去")
    }

    @Test fun 设置预览_顶到最新_默认() = settings(TurnLayout.DEFAULT, "01-settings-latest")
    @Test fun 设置预览_原位定位() = settings(TurnLayout.Locate, "02-settings-locate")
}
