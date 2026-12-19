package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals

private const val GRID = "anime-grid"
private const val COLS = 6
private const val ROWS = 4
private const val CELL = 64

/** 二次元默认头像 (#757): 挑法与协议 animePick 逐条一致 (样例由 pnpm run gen:anime-face 从协议算出), 部件与协议 anime-face.json 同一份。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class AnimeFaceTest {
    private val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }

    @Test
    fun 同一个种子与协议挑得一样() {
        val doc = JSONObject(File(root, "protocol/fixtures/anime-face/picks.json").readText())
        val slots = doc.getJSONArray("slots").let { a -> List(a.length()) { a.getString(it) } }
        assertEquals(AnimeFaceParts.slots, slots, "槽位顺序与协议 ANIME_SLOTS 一致")
        val rows = doc.getJSONArray("rows")
        for (i in 0 until rows.length()) {
            val r = rows.getJSONObject(i)
            val seed = r.getString("seed")
            val want = r.getJSONArray("pick").let { a -> List(a.length()) { a.getInt(it) } }
            val got = AnimeFaces.pick(seed).let { p -> slots.map { p.getValue(it) } }
            assertEquals(want, got, "种子 \"$seed\" 挑的部件")
            val layers = AnimeFaces.layers(seed)
            assertEquals(r.getInt("layers"), layers.size, "种子 \"$seed\" 的图层数")
            assertEquals(r.getString("fill0"), layers.first().fill, "种子 \"$seed\" 的背景色")
        }
    }

    @Test
    fun 部件与协议同一份() {
        val parts = JSONObject(File(root, "protocol/src/v1/anime-face.json").readText()).getJSONObject("parts")
        val kt = mapOf("deco" to AnimeFaceParts.deco, "back" to AnimeFaceParts.back, "neck" to AnimeFaceParts.neck, "cloth" to AnimeFaceParts.cloth, "face" to AnimeFaceParts.face, "blush" to AnimeFaceParts.blush, "eyes" to AnimeFaceParts.eyes, "mouth" to AnimeFaceParts.mouth, "front" to AnimeFaceParts.front, "acc" to AnimeFaceParts.acc)
        for ((k, list) in kt) {
            val a = parts.getJSONArray(k)
            assertEquals(a.length(), list.size, "$k 的种数")
            for (i in list.indices) assertEquals(List(a.getJSONArray(i).length()) { a.getJSONArray(i).getJSONObject(it).getString("d") }, list[i].map { it.d }, "$k[$i] 的路径")
        }
    }

    @Test
    fun 不同的人不一样_路径都解析得了() {
        assertNotEquals(AnimeFaces.pick("u1"), AnimeFaces.pick("u2"))
        listOf("u1", "ctx:g1", "小明", "").forEach { assertEquals(AnimeFaces.layers(it).size, AnimeFaces.inks(it).size) }
    }

    @Test
    fun 预览截图() = runDesktopComposeUiTest(COLS * CELL + 16, ROWS * CELL + 16) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                Column(Modifier.testTag(GRID).padding(8.dp)) {
                    repeat(ROWS) { r -> Row { repeat(COLS) { c -> KitAvatar("seed-${r * COLS + c}", CELL.dp, Face.Person(null)) } } }
                }
            }
        }
        onNodeWithTag(GRID).captureRoboImage("build/outputs/roborazzi/anime_face_grid.png")
    }
}
