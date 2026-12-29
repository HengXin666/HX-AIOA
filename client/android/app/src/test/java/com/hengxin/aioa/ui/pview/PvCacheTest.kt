package com.hengxin.aioa.ui.pview

import org.json.JSONObject
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

// 插件界面秒开 (#2351 u4, 同 Web pview-cache.check.ts): 先画缓存, 带 ETag 校对, 断网显示上次
class PvCacheTest {
    private class Mem : PvStore {
        val m = HashMap<String, PvCached>()
        override fun get(key: String) = m[key]
        override fun put(key: String, v: PvCached) { m[key] = v }
    }

    private fun page(t: String) = JSONObject("""{"v":1,"title":"番剧","nodes":[{"t":"text","key":"ep","text":"$t"}]}""")
    private val etag = "W/\"a1\""

    private class Run(val frames: List<PvFrame>, val shown: PvSlot, val etags: List<String?>)

    private fun open(store: PvStore?, key: String, pull: (String?) -> PvFetched): Run {
        val frames = ArrayList<PvFrame>()
        val etags = ArrayList<String?>()
        var shown = PvSlot(loading = true)
        pvOpen(store, key, { e -> etags.add(e); pull(e) }, { f -> frames.add(f); shown = pvMerge(shown, f) })
        return Run(frames, shown, etags)
    }

    private fun textOf(s: PvSlot) = (s.view?.src as JSONObject).getJSONArray("nodes").getJSONObject(0).getString("text")

    @Test
    fun 缓存键同Web() {
        assertEquals(pvCacheKey("u1", "p", "home", "app.page", mapOf("b" to "2", "a" to "1")), pvCacheKey("u1", "p", "home", "app.page", mapOf("a" to "1", "b" to "2")), "ctx 键序不影响")
        assertNotEquals(pvCacheKey("u1", "p", "home"), pvCacheKey("u2", "p", "home"), "按账号分开")
        assertNotEquals(pvCacheKey("u1", "p", "home", "app.page", mapOf("path" to "x")), pvCacheKey("u1", "p", "home", "app.page", mapOf("path" to "y")), "按 ctx 分开")
        assertEquals("pview:u1:bgm/home:app.page:[[\"path\",\"a/b\"]]", pvCacheKey("u1", "bgm", "home", "app.page", mapOf("path" to "a/b")), "与 Web JSON.stringify 写法一致")
        assertEquals(mapOf("path" to "x"), pvCtxOf("{\"path\":\"x\"}"))
    }

    @Test
    fun 先画上次再校对() {
        val store = Mem()
        val key = pvCacheKey("u1", "bgm", "home", "app.page")
        val a = open(store, key) { PvFetched(200, page("看过 3 话"), etag) }
        assertEquals(PvFrom.NET, a.frames.single().from, "第一次没缓存, 第一帧来自网络 (此前画骨架)")
        assertNull(a.etags[0], "第一次不带 ETag")
        assertEquals(etag, store.m[key]?.etag, "取到的存进缓存")

        val b = open(store, key) { PvFetched(304, null, etag) }
        assertEquals(PvFrom.CACHE, b.frames[0].from, "二次进页首帧来自缓存")
        assertEquals(etag, b.etags[0], "带上次的 ETag 校对")
        assertEquals("看过 3 话", textOf(b.shown))
        assertFalse(b.shown.loading)
        assertNull(b.shown.error, "304 留着缓存那份")

        val c = open(store, key) { PvFetched(200, page("看过 4 话"), "W/\"a2\"") }
        assertEquals(PvFrom.CACHE, c.frames[0].from)
        assertEquals("看过 4 话", textOf(c.shown), "新的到了原地换上")
        assertEquals("看过 4 话", store.m[key]!!.view.getJSONArray("nodes").getJSONObject(0).getString("text"), "新的写回缓存")

        val d = open(store, key) { throw IllegalStateException("网络不通") }
        assertEquals("看过 4 话", textOf(d.shown), "断网显示上次")
        assertTrue(d.shown.error!!.startsWith(TXT_STALE), "断网时标出是上次的内容")

        val e = open(Mem(), key) { throw IllegalStateException("网络不通") }
        assertNull(e.shown.view)
        assertEquals("网络不通", e.shown.error, "没缓存又断网: 报错 (宿主给重试)")

        val f = open(null, key) { PvFetched(0, null, null, "超时") }
        assertEquals("超时", f.shown.error, "没账号不读不存, 只走网络")
    }

    @Test
    fun 页开着时旧缓存不盖新的() {
        val newer = PvJson.view(page("看过 5 话"))
        val cached = PvJson.view(page("看过 4 话"))
        val kept = pvMerge(PvSlot(newer), PvFrame(cached, PvFrom.CACHE, null, true))
        assertSame(newer, kept.view)
        assertFalse(kept.loading)
        val off = pvMerge(PvSlot(newer), PvFrame(cached, PvFrom.CACHE, "$TXT_STALE (x)", false))
        assertSame(newer, off.view, "重取失败留着手上的")
        assertTrue(off.error!!.startsWith(TXT_STALE))
    }

    @Test
    fun 磁盘存取() {
        val dir = Files.createTempDirectory("pview").toFile()
        val disk = PvDiskStore(dir)
        val key = pvCacheKey("u1", "bgm", "home")
        assertNull(disk.get(key))
        disk.put(key, PvCached(page("看过 1 话"), null, 7))
        val back = disk.get(key)!!
        assertNull(back.etag)
        assertEquals(7, back.at)
        disk.put(key, PvCached(page("看过 2 话"), etag, 8))
        assertEquals(etag, disk.get(key)!!.etag, "覆盖写")
        assertNull(PvDiskStore(dir).get(pvCacheKey("u2", "bgm", "home")), "别的账号读不到")
        dir.deleteRecursively()
    }
}
