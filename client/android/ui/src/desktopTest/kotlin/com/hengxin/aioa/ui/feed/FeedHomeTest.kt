package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.proto.FeedRels
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// #732 首屏按事分组: 与 Web / 服务端单测同一份样例 protocol/fixtures/feed/home.json 的 expect
private val FX = JSONObject(File("../../../protocol/fixtures/feed/home.json").readText())
private const val MIN = 60_000L

/** 样例里的推送按新到旧, 同信息流顺序; 返回 (条目, 每批的 heads)。 */
internal fun homeFixture(): Pair<List<FeedItem>, List<List<Pair<String, String>>>> {
    val base = FX.getLong("base")
    val feeds = FX.getJSONArray("feeds").let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.sortedBy { it.getInt("agoMin") }
    val items = feeds.flatMapIndexed { i, f ->
        val ts = base - f.getInt("agoMin") * MIN
        f.getJSONArray("items").let { a -> (0 until a.length()).mapNotNull { feedItemOf(a.getJSONObject(it), f.getString("source"), ts, (feeds.size - i).toLong()) } }
    }
    return items to feeds.map { FeedRels.heads(it.optJSONArray("heads")) }
}

internal fun homeSince(): Long = FX.getLong("base") - FX.getInt("sinceMin") * MIN
internal val HOME_TAGS: JSONArray get() = FX.getJSONArray("tags")

private fun JSONArray.strings() = (0 until length()).map { getString(it) }

class FeedHomeTest {
    @Test fun 分组与样例一致() {
        val (items, batches) = homeFixture()
        val cases = FX.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val wrong = c.getJSONArray("wrong").strings().toSet()
            val heads = if (c.optBoolean("noHeads")) emptyMap() else feedHeadsOf(batches)
            val h = feedHome(items, homeSince(), heads) { it in wrong }
            val e = c.getJSONObject("expect")
            val name = c.getString("name")
            assertEquals(e.getInt("total"), h.total, name)
            assertEquals(e.getInt("fresh"), h.fresh, name)
            assertEquals(e.getJSONArray("interrupts").strings(), h.interrupts.map { it.key }, name)
            val eg = e.getJSONArray("groups").let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
            assertEquals(eg.map { listOf(it.getString("goal"), it.getString("kind"), it.getJSONArray("keys").strings(), it.getInt("fresh"), it.getString("line")) }, h.groups.map { listOf(it.goal, it.kind, it.items.map { x -> x.key }, it.fresh, it.line) }, name)
            assertEquals(e.getJSONArray("aside").strings(), h.aside.map { it.key }, name)
            assertEquals(e.getJSONArray("counts").strings(), h.counts, name)
        }
    }

    @Test fun 强弱_平铺_上次打开() {
        val (items, _) = homeFixture()
        assertTrue(items.first { it.key == "gh:ntfy" }.rel!!.strong)
        assertEquals(FeedRels.WEAK, FeedRels.strength(items.first { it.key == "news:hynix-hbm" }.rel!!))
        assertNull(FeedRels.rel(JSONObject("""{"goal":"x","kind":"team","because":"y","basis":[{"kind":"src","label":"z"}]}""")), "认不出的种类不画胶囊")
        val flat = feedHome(items.filter { it.rel == null || !it.rel!!.strong }, 0)
        assertEquals(0, flat.groups.size)
        assertEquals("共 ${flat.total} 条", flat.sinceText("x"))
        assertEquals("上次打开 12-16 22:40 之后新增 7 条", feedHome(items, homeSince()).sinceText("12-16 22:40"))
        assertEquals(0L to 100L, feedSeenNext(null, 100))
        assertEquals(0L to 100L, feedSeenNext(0L to 100L, 100 + FEED_SEEN_SAME_MS - 1))
        assertEquals(100L to 100 + FEED_SEEN_SAME_MS, feedSeenNext(0L to 100L, 100 + FEED_SEEN_SAME_MS))
    }
}
