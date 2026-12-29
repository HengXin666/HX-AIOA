package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.Constants
import org.json.JSONArray
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 插槽宿主 (#214): 挂载清单解析与按插槽筛, 批量接口查询参数, 一层轮询间隔, 总览卡片勾选偏好, 深链路由, 界面诊断
class PluginSlotTest {
    private val mountsJson = """
    [
      {"id":"cards","slot":"overview.card","view":"sum","title":"比价","plugin":"a.price","order":2},
      {"id":"board","slot":"app.page","view":"main","title":"看板","icon":"tag","summary":"全部监控","plugin":"a.price","order":1},
      {"id":"acct","slot":"plugin.detail","view":"acct","title":"账号","plugin":"a.price"},
      {"id":"logs","slot":"app.page","view":"logs","title":"日志","plugin":"b.log","order":1},
      {"id":"","slot":"app.page","view":"x","title":"缺 id","plugin":"b.log"}
    ]
    """.trimIndent()

    private val mounts = SlotJson.mounts(JSONArray(mountsJson))

    @Test
    fun mountListFeedsPageEntries() {
        assertEquals(4, mounts.size)
        val pages = mountsIn(mounts, SLOT_APP_PAGE)
        // 入口列表只来自挂载清单, 按 order 再按 id 排, 不带界面
        assertEquals(listOf("board", "logs"), pages.map { it.id })
        assertEquals("tag", pages[0].icon)
        assertEquals("全部监控", pages[0].summary)
        assertTrue(pages.all { it.seed == null && it.error == null })
        assertEquals(listOf("cards"), mountsIn(mounts, SLOT_OVERVIEW_CARD).map { it.id })
    }

    // entry (#1738): 只作子页的 app.page 不列入口, 跳转用的挂载清单里照样有
    @Test
    fun subPagesStayOutOfEntries() {
        val all = SlotJson.mounts(JSONArray("""
          [{"id":"board","slot":"app.page","view":"board","title":"看板","plugin":"a.todo","entry":false},
           {"id":"logs","slot":"app.page","view":"logs","title":"日志","plugin":"a.mon"}]
        """.trimIndent()))
        val pages = mountsIn(all, SLOT_APP_PAGE)
        assertEquals(listOf("board", "logs"), pages.map { it.id })
        assertEquals(listOf("logs"), pageEntries(pages).map { it.id })
    }

    @Test
    fun batchQuery() {
        val base = mapOf(Constants.QUERY_CLIENT to Constants.CLIENT_ANDROID, Constants.QUERY_CLIENT_BUILD to "300")
        val q = slotBatchQuery(base, emptyMap(), plugin = null, only = listOf("cards", "x"))
        assertEquals("cards,x", q["only"])
        assertNull(q["plugin"])
        assertNull(q[Constants.QUERY_SLOT_CTX])
        val d = slotBatchQuery(base, mapOf(SLOT_CTX_HOST to "h1"), plugin = "a.price")
        assertEquals("a.price", d["plugin"])
        assertEquals("h1", JSONObject(d.getValue(Constants.QUERY_SLOT_CTX)).getString(SLOT_CTX_HOST))
        assertEquals("300", d[Constants.QUERY_CLIENT_BUILD])
        // 新节点能力 (#2351): 插槽请求带 vf, 宿主据它降级
        assertEquals(PvFeats.ALL.joinToString(","), d[PvFeats.QUERY])
        // 不同的 plugin / only 各自缓存一份
        assertTrue(PluginSlots.key(SLOT_OVERVIEW_CARD, only = listOf("a")) != PluginSlots.key(SLOT_OVERVIEW_CARD, only = listOf("b")))
        assertTrue(PluginSlots.key(SLOT_PLUGIN_DETAIL, plugin = "a") != PluginSlots.key(SLOT_PLUGIN_DETAIL))
    }

    @Test
    fun slotItemsCarryView() {
        val reply = JSONObject("""{"slot":"overview.card","items":[
          {"id":"cards","slot":"overview.card","view":"sum","title":"比价","plugin":"a.price","view$":{"v":1,"refresh":{"everySec":30},"nodes":[]}},
          {"id":"bad","slot":"overview.card","view":"x","title":"坏","plugin":"b","error":"界面不合法"}]}""")
        val items = SlotJson.items(reply)
        assertEquals(30, items.first { it.id == "cards" }.seed?.everySec)
        assertEquals("界面不合法", items.first { it.id == "bad" }.error)
        // 一层轮询: 取界面里最小的 everySec, 不低于 60 秒; 都没写就不轮询
        assertEquals(OVERVIEW_MIN_POLL_S, slotPollSec(items, OVERVIEW_MIN_POLL_S))
        assertNull(slotPollSec(items.filter { it.id == "bad" }, OVERVIEW_MIN_POLL_S))
    }

    @Test
    fun overviewCardPrefs() {
        assertEquals(emptyList(), OverviewCardPrefs.decode(null))
        assertEquals(emptyList(), OverviewCardPrefs.decode("不是 JSON"))
        assertEquals(listOf("a", "b"), OverviewCardPrefs.decode("""["a",1,"b","a",""]"""))
        val on = OverviewCardPrefs.flip(OverviewCardPrefs.flip(emptyList(), "cards", true), "cards", true)
        assertEquals(listOf("cards"), on)
        assertEquals(on, OverviewCardPrefs.decode(OverviewCardPrefs.encode(on)))
        assertEquals(emptyList(), OverviewCardPrefs.flip(on, "cards", false))
        // 勾选过但挂载已撤掉的不显示
        assertEquals(listOf("cards"), OverviewCardPrefs.shown(listOf("gone", "cards"), mountsIn(mounts, SLOT_OVERVIEW_CARD)))
    }

    // pin (#1311): 声明了 pin 的卡片用户没取消过就显示, 取消后记下不再默认显示, 重新勾上就去掉取消记录
    @Test
    fun pinnedCardsShowUntilTurnedOff() {
        val list = SlotJson.mounts(JSONArray("""[
          {"id":"focus","slot":"overview.card","view":"focus","title":"重点","plugin":"a.todo","pin":true},
          {"id":"cards","slot":"overview.card","view":"sum","title":"比价","plugin":"a.price"}]"""))
        val focus = list.first { it.id == "focus" }
        assertTrue(focus.pin)
        assertEquals(listOf("focus"), OverviewCardPrefs.shown(emptyList(), list))
        assertEquals(listOf("cards", "focus"), OverviewCardPrefs.shown(listOf("cards"), list))
        val off = OverviewCardPrefs.flipOff(emptyList(), focus, false)
        assertEquals(listOf("focus"), off)
        assertEquals(emptyList(), OverviewCardPrefs.shown(emptyList(), list, off))
        assertEquals(emptyList(), OverviewCardPrefs.flipOff(off, focus, true))
        // 没声明 pin 的取消不记
        assertEquals(emptyList(), OverviewCardPrefs.flipOff(emptyList(), list.first { it.id == "cards" }, false))
    }

    @Test
    fun emptyViewIsQuiet() {
        val empty = PvJson.view(JSONObject("""{"v":1,"nodes":[{"t":"list","rows":[],"empty":"没有重点待办"}]}"""))
        assertTrue(pvEmpty(empty))
        val some = PvJson.view(JSONObject("""{"v":1,"nodes":[{"t":"text","text":"有"}]}"""))
        assertTrue(!pvEmpty(some))
    }

    @Test
    fun pageRoute() {
        val r = PluginPageNav.parse("#/plugins/a.price/board/item/42")
        assertEquals(PluginPageRoute("a.price", "board", "item/42"), r)
        assertNull(PluginPageNav.parse("settings/plugins"))
        assertEquals("board", findPage(mountsIn(mounts, SLOT_APP_PAGE), r!!)?.id)
        assertNull(findPage(mountsIn(mounts, SLOT_APP_PAGE), r.copy(plugin = "b.log")))
        assertEquals(mapOf(SLOT_CTX_PATH to "item/42"), pageCtx(r.path))
        assertEquals(emptyMap(), pageCtx(""))
        PluginPageNav.open("logs", "/x/")
        assertEquals(PluginPageRoute(null, "logs", "x"), PluginPageNav.take())
        assertNull(PluginPageNav.take())
    }

    @Test
    fun viewDiag() {
        val items = ViewDiagJson.parse(JSONObject("""{"plugin":"a","items":[
          {"view":"main","at":5,"errors":["缺 title"],"lint":["手搓卡片"]},
          {"view":"ok","at":6,"errors":[],"lint":[]}]}"""))
        assertEquals(listOf("main"), items.map { it.view })
        assertEquals("1 处错误, 1 处写法告警 (见 docs/api/plugin-ui.md)", ViewDiagJson.summary(items))
    }
}
