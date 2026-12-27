package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals

/** 按群调度统计 (#1159): 解码, 表格文字与在跑的本地数, 与协议 dispatch-stats.ts 逐字核对。 */
class DispatchStatsTest {
    private val sample = JSONObject("""{"since":1000,"now":1798086000000,"windowMs":259200000,"rooms":[
        {"room":"r1","name":"UI/UX产研大群","sent":12,"done":9,"failed":1,"timeout":1,"running":1,"queued":0},
        {"room":"r2","name":"","sent":3,"done":1,"failed":0,"timeout":0,"running":2,"queued":1}]}""")

    @Test fun 解码与表格() {
        val s = DispatchStats.parse(sample)
        assertEquals(listOf("群", "派活", "完成", "失败", "超时", "在跑"), DispatchStats.HEADERS)
        assertEquals(listOf(listOf("UI/UX产研大群", "12", "9 / 12 (75.0%)", "1", "1", "1"), listOf("r2", "3", "1 / 3 (33.3%)", "0", "0", "2 · 排队 1")), DispatchStats.rows(s), "没名字写群 id, 排队另写")
        assertEquals("0 · 排队 1", DispatchStats.rows(s, mapOf("r2" to 0))[1][5], "收到过推送的群用本地在跑数")
    }

    @Test fun 可比结论接在副标题后() {
        val o = JSONObject(sample.toString()).put("quant", org.json.JSONArray("""[{"key":"doneRate","text":"完成率 66.7% (40 次完成 / 60 次派活), 上一个 3 天 75.0% (45 次完成 / 60 次派活), 低 8.3 个点, 变差","verdict":"bad"}]"""))
        val s = DispatchStats.parse(o)
        assertEquals("近 3 天 · 截至 12:20 · 完成率 66.7% (40 次完成 / 60 次派活), 上一个 3 天 75.0% (45 次完成 / 60 次派活), 低 8.3 个点, 变差", DispatchStats.description(s, TimeZone.getTimeZone("Asia/Shanghai")))
        assertEquals(true, Quant.anyBad(s.quant))
        assertEquals("近 3 天 · 截至 12:20", DispatchStats.description(DispatchStats.parse(sample), TimeZone.getTimeZone("Asia/Shanghai")), "老服务端没有结论照旧")
    }

    @Test fun 截至时刻() {
        assertEquals("近 3 天 · 截至 12:20", DispatchStats.asOf(1798086000000, TimeZone.getTimeZone("Asia/Shanghai")))
    }

    @Test fun 在跑只数工作中的桥接Agent() {
        val now = 10_000L
        val typing = listOf(
            PresenceEntry("ctx:a", "A", 0L, CtxWork(CtxWork.WORKING, due = now + 1)),
            PresenceEntry("ctx:a", "A", 0L, CtxWork(CtxWork.WORKING)),
            PresenceEntry("ctx:b", "B", 0L, CtxWork(CtxWork.FAILED, "x")),
            PresenceEntry("ctx:c", "C", 0L, CtxWork(CtxWork.WORKING, due = now)),
            PresenceEntry("user:u", "人", 0L, null),
        )
        assertEquals(1, DispatchStats.runningOf(typing, now), "去重; 出错, 到点超时, 没 work 的人都不算")
    }

    @Test fun 列名与文案同协议() {
        val ts = File("../../../protocol/src/v1/dispatch-stats.ts").readText()
        DispatchStats.COLUMNS.forEach { (k, label) -> assert(ts.contains("{ key: \"$k\", label: \"$label\" }")) { "协议里没有 $k=$label" } }
        assert(ts.contains("DISPATCH_STATS_TITLE = \"${DispatchStats.TITLE}\""))
        assert(ts.contains("dispatchQueuedText = (n: number): string => (n ? `排队 \${n}` : \"\")"))
        assert(File("../../web/src/ui/cloudagent/DispatchStats.tsx").readText().contains(DispatchStats.EMPTY))
    }
}
