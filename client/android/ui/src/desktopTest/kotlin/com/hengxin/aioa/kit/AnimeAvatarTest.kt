package com.hengxin.aioa.kit

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** 内置二次元头像 (#757): 种子 -> 图序号与协议 animeAvatarIndex 逐条一致 (样例 protocol/fixtures/anime-avatar/index.json), 张数与协议同值, 图都在。 */
@OptIn(ExperimentalTestApi::class)
class AnimeAvatarTest {
    private val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
    private val doc = JSONObject(File(root, "protocol/fixtures/anime-avatar/index.json").readText())

    @Test
    fun 同一个种子与协议选同一张() {
        assertEquals(doc.getInt("count"), ANIME_AVATAR_COUNT, "张数与协议 ANIME_AVATAR_COUNT 一致")
        val rows = doc.getJSONArray("rows")
        for (i in 0 until rows.length()) {
            val r = rows.getJSONObject(i)
            assertEquals(r.getInt("index"), animeAvatarIndex(r.getString("seed")), "种子 ${r.getString("seed")}")
        }
    }

    @Test
    fun 每张图都在() {
        val dir = File(root, "client/android/ui/src/commonMain/composeResources/drawable")
        for (i in 1..ANIME_AVATAR_COUNT) assertTrue(File(dir, "anime_avatar_%02d.webp".format(i)).exists(), "第 $i 张")
    }

    @Test
    fun Agent没图画二次元头像() = runDesktopComposeUiTest(120, 120) {
        setContent { AioaTheme(Appearance(dark = true)) { KitAvatar("ctx:g1", 48.dp, Face.Agent(null)) } }
        onNodeWithTag(ANIME_TAG, useUnmergedTree = true).assertExists()
    }
}
