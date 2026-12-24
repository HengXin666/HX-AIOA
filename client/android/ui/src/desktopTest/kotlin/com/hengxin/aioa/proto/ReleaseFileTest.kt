package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** 更新动态 (#1150): 安卓读 Web 同一份 release-notes.json, 规则同协议 parseReleaseFile (release-notes.check.ts 的用例)。 */
class ReleaseFileTest {
    private fun root(): File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }

    private fun item(pr: Int, side: String? = null, area: String = "群聊", merged: String = "2026-12-20T10:00:00+08:00") =
        JSONObject().put("area", area).put("text", "第 $pr 条").put("kind", "feat").put("pr", pr).put("merged", merged).apply { side?.let { put("side", it) } }

    private fun file(vararg versions: Pair<String, List<JSONObject>>) = JSONObject().put("versions", versions.map { (day, items) ->
        JSONObject().put("version", day.replace("-", ".")).put("day", day).put("items", items)
    }).toString()

    @Test
    fun 功能区表与协议一致() {
        val json = JSONObject(File(root(), "protocol/src/v1/release-areas.json").readText())
        val areas = json.getJSONArray("areas").let { a -> (0 until a.length()).map { a.getString(it) } }
        assertEquals(areas, RELEASE_AREAS)
        assertEquals(json.getString("other"), RELEASE_AREA_OTHER)
    }

    @Test
    fun 只留给安卓的条目() {
        val v = parseReleaseNotes(file("2026-12-20" to listOf(item(900, "web"), item(901, "android"), item(902))))
        assertEquals(listOf(901, 902), v.single().items.map { it.pr })
    }

    @Test
    fun 坏条目跳过_认不出的归其他() {
        val bad = JSONObject().put("area", "群聊").put("text", " ").put("pr", 1).put("merged", "2026-12-20T10:00:00+08:00")
        val v = parseReleaseNotes(file("2026-12-20" to listOf(bad, item(3, area = "火星"), item(4, merged = "昨天")), "2026-12-19" to listOf(item(5, merged = "昨天"))))
        assertEquals(1, v.size)
        assertEquals(RELEASE_AREA_OTHER, v[0].items.single().area)
        assertEquals(ReleaseKind.Feat, v[0].items.single().kind)
        assertTrue(parseReleaseNotes("""{"items":[{"id":1}]}""").isEmpty() && parseReleaseNotes("坏的").isEmpty())
    }

    @Test
    fun 全部版本新到旧_按月与功能区() {
        val days = (1..40).map { "2026-%02d-%02d".format(1 + (it - 1) / 28, 1 + (it - 1) % 28) }
        val v = parseReleaseNotes(file(*days.mapIndexed { i, d -> d to listOf(item(100 + i, merged = "${d}T10:00:00+08:00")) }.shuffled().toTypedArray()))
        assertEquals(40, v.size)
        assertEquals("2026-01-01", v.last().day)
        assertEquals("2026 年 1 月", v.last().month)
        assertEquals(1, v.last().dayOfMonth)
        val mixed = parseReleaseNotes(file("2026-12-20" to listOf(item(1, area = RELEASE_AREA_OTHER), item(2, area = "安卓"), item(3), item(4))))
        assertEquals(listOf("群聊" to 2, "安卓" to 1, RELEASE_AREA_OTHER to 1), mixed[0].byArea.map { it.first to it.second.size })
    }
}
