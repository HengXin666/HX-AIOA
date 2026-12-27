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

    @Test
    fun 子类表与协议一致() {
        val json = JSONObject(File(root(), "protocol/src/v1/release-topics.json").readText())
        val topics = json.getJSONObject("topics")
        val fromJson = topics.keys().asSequence().associateWith { a -> topics.getJSONArray(a).let { arr -> (0 until arr.length()).map { arr.getJSONObject(it).getString("name") } } }
        assertEquals(fromJson, RELEASE_TOPICS)
        assertEquals(json.getString("fallback"), RELEASE_TOPIC_FALLBACK)
    }

    @Test
    fun 子类_亮点_去重_同类编号升序() {
        val img = "https://raw.githubusercontent.com/HengXin666/hxoa-assets/abc/x.png"
        fun x(pr: Int, kind: String, topic: String?, extra: JSONObject.() -> Unit = {}) =
            item(pr, area = "插件").put("kind", kind).apply { topic?.let { put("topic", it) } }.apply(extra)
        val v = parseReleaseNotes(file("2026-12-20" to listOf(
            x(930, "fix", "番剧记录"), x(919, "feat", "番剧记录") { put("img", "https://evil.example/x.png"); put("href", "javascript:1") },
            x(912, "feat", "番剧记录") { put("img", img) }, x(1276, "feat", "GitHub") { put("href", "#/res/gh") },
            x(900, "perf", "火星子类"), x(912, "feat", "番剧记录") { put("img", img) }, item(850),
        ))).single()
        assertEquals(6, v.items.size, "同 PR 同区同一句去重")
        val by = v.items.associateBy { it.pr }
        assertEquals(img, by.getValue(912).img)
        assertEquals(null, by.getValue(919).img)
        assertEquals(null, by.getValue(919).href)
        assertEquals(null, by.getValue(900).topic)
        assertTrue(by.getValue(1276).star && by.getValue(1276).openUrl == null)
        val g = releaseGrouped(v.items)
        assertEquals(listOf("群聊", "插件"), g.map { it.area })
        assertEquals(listOf("番剧记录", "GitHub", RELEASE_TOPIC_FALLBACK), g[1].topics.map { it.topic })
        assertEquals(listOf(912, 919, 930), g[1].topics[0].items.map { it.pr }, "子类内先更新再修改, 同大类 PR 号从小到大")
        assertEquals(ReleaseTally(2, 1), g[1].topics[0].tally)
        assertEquals(setOf(930, 900), filterVersions(listOf(v), ReleaseFilter(cls = ReleaseClass.Change)).single().items.map { it.pr }.toSet())
        assertEquals(setOf(912, 1276), filterVersions(listOf(v), ReleaseFilter(star = true)).single().items.map { it.pr }.toSet())
        assertTrue(filterVersions(listOf(v), ReleaseFilter(cls = ReleaseClass.Change, area = "群聊")).isEmpty())
    }
}
