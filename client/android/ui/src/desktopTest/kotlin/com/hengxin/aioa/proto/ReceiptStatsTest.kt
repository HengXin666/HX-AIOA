package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/** 回执监听 (#1222): 解码, 表格文字, 合计行与漏发, 与协议 turn-receipt.ts 和 Web ReceiptStats.tsx 逐字核对。 */
class ReceiptStatsTest {
    private val sample = JSONObject("""{"since":1798093481000,"now":1798095000000,"windowMs":259200000,"agents":[
        {"agent":"ctx:a","name":"Codex 桥","room":"r1","roomName":"HX-AIOA 开发","turns":5,"receipts":4,"missed":[812],"savedMs":4470000,"live":1,
         "listeners":[{"id":"u1","name":"衡笙","via":"receipt","receipts":4},{"id":"ctx:pm","name":"PM","via":"sub","receipts":0}]},
        {"agent":"ctx:b","name":"Claude 桥","room":"r2","roomName":"UI/UX产研大群","turns":2,"receipts":2,"missed":[],"savedMs":29000,"live":0,
         "listeners":[{"id":"u1","name":"衡笙","via":"receipt","receipts":2}]},
        {"agent":"ctx:c","name":"闲着","room":"r3","roomName":"羊毛情报","turns":0,"receipts":0,"savedMs":0,"live":0,"listeners":[]}]}""")

    @Test fun 解码与表格() {
        val s = ReceiptStats.parse(sample)
        assertEquals(listOf("Agent", "群", "谁在听", "回执", "应回执", "省下等待", "在线订阅"), ReceiptStats.HEADERS)
        assertEquals(listOf(
            listOf("Codex 桥", "HX-AIOA 开发", "衡笙 (4), PM (订阅中)", "4 (漏 1)", "5", "1 时 15 分", "1"),
            listOf("Claude 桥", "UI/UX产研大群", "衡笙 (2)", "2", "2", "0 分", "0"),
            listOf("闲着", "羊毛情报", "-", "0", "0", "0 分", "0"),
        ), ReceiptStats.rows(s), "订阅中另标, 漏发写在回执格, 没人听写 -; 没 missed 字段当空")
        assertEquals(listOf(812L), s.agents[0].missed)
    }

    @Test fun 合计行听的人去重() {
        assertEquals("合计: 2 个在听 · 回执 6 / 应回执 7 · 省下等待 1 时 15 分 · 在线订阅 1", ReceiptStats.totalText(ReceiptStats.parse(sample).agents))
        assertEquals("合计: 0 个在听 · 回执 0 / 应回执 0 · 省下等待 0 分 · 在线订阅 0", ReceiptStats.totalText(emptyList()))
        val given = ReceiptStats.parse(JSONObject(sample.toString()).put("totals", JSONObject("""{"receipts":166,"turns":166,"savedMs":0,"live":0,"listeners":3}""")))
        assertEquals("合计: 3 个在听 · 回执 166 / 应回执 166 · 省下等待 0 分 · 在线订阅 0", ReceiptStats.totalText(given), "服务端给了合计就用它 (#1736 单一口径)")
        val unjudged = ReceiptStats.parse(JSONObject(sample.toString()).put("totals", JSONObject("""{"receipts":40,"turns":41,"savedMs":0,"live":0,"listeners":3,"unjudged":125}""")))
        assertEquals("合计: 3 个在听 · 回执 40 / 应回执 41 · 省下等待 0 分 · 在线订阅 0 · 另有 125 回合落定早于判定记录, 不计", ReceiptStats.totalText(unjudged), "落定早于判定记录的回合只在合计后写明, 不进分母 (#1736 二期)")
    }

    @Test fun 只剩没判定的回合时空态写明不计() {
        val only = ReceiptStats.parse(JSONObject("""{"since":0,"now":0,"windowMs":259200000,"agents":[],"totals":{"receipts":0,"turns":0,"savedMs":0,"live":0,"listeners":0,"unjudged":888}}"""))
        assertEquals("近 3 天的 888 个桥接回合都落定在判定记录上线前, 不计入回执覆盖率; 之后落定的回合才起算。", ReceiptStats.emptyText(only), "部署判定后窗口里全是老回合, 不能说成没有回合 (#1736 二期)")
        assertEquals(ReceiptStats.EMPTY, ReceiptStats.emptyText(ReceiptStats.parse(JSONObject("""{"since":0,"now":0,"windowMs":259200000,"agents":[]}"""))))
    }

    @Test fun 省下等待同协议取整() {
        assertEquals("0 分", ReceiptStats.savedText(29_999))
        assertEquals("1 分", ReceiptStats.savedText(30_000), "半分进一, 同 JS Math.round")
        assertEquals("59 分", ReceiptStats.savedText(3_569_999))
        assertEquals("1 时 0 分", ReceiptStats.savedText(3_570_000))
        assertEquals("26 时 5 分", ReceiptStats.savedText(93_900_000))
    }

    @Test fun 列名与文案同协议() {
        val ts = File("../../../protocol/src/v1/turn-receipt.ts").readText()
        ReceiptStats.COLUMNS.forEach { (k, label) -> assert(ts.contains("{ key: \"$k\", label: \"$label\" }")) { "协议里没有 $k=$label" } }
        assert(ts.contains("RECEIPT_STATS_TITLE = \"${ReceiptStats.TITLE}\""))
        assert(ts.contains("PATH_RECEIPT_STATS = `\${API_V1}/receipts/stats`") && ReceiptStats.PATH == "api/v1/receipts/stats")
        assert(ts.contains("`\${l.name} (订阅中)`") && ts.contains("`\${l.name} (\${l.receipts})`") && ts.contains(".join(\", \") || \"-\""))
        assert(ts.contains("`\${m} 分`") && ts.contains("`\${Math.floor(m / HOUR_MIN)} 时 \${m % HOUR_MIN} 分`"))
        val web = File("../../web/src/ui/cloudagent/ReceiptStats.tsx").readText()
        assert(web.contains(ReceiptStats.EMPTY)) { "Web 空态文案变了" }
        assert(web.contains(ReceiptStats.NOTE)) { "Web 说明文案变了" }
        assert(web.contains("cols={[\"Agent\", \"群\", ...RECEIPT_STATS_COLUMNS"))
        assert(web.contains("`\${a.receipts} (漏 \${a.missed.length})`"))
        // 合计行文字在协议 receiptTotalText (#1736 单一口径), Web 只调它
        assert(ts.contains("`合计: \${t.listeners} 个在听 · 回执 \${t.receipts} / 应回执 \${t.turns} · 省下等待 \${receiptSavedText(t.savedMs)} · 在线订阅 \${t.live}\${receiptUnjudgedText(t.unjudged)}`"))
        assert(ts.contains("(n ? ` · 另有 \${n} 回合落定早于判定记录, 不计` : \"\")") && ReceiptStats.unjudgedText(2) == " · 另有 2 回合落定早于判定记录, 不计") { "unjudged 文案与协议 receiptUnjudgedText 不一致" }
        assert(web.contains("receiptTotalText(data)"))
        assert(ts.contains("`近 3 天的 \${n} 个桥接回合都落定在判定记录上线前, 不计入回执覆盖率; 之后落定的回合才起算。`")) { "协议里没有 unjudged 空态文案" }
        assert(web.contains("receiptUnjudgedEmptyText(data.totals.unjudged) : EMPTY"))
        assert(web.contains("title=\"回执监听取不到\""))
    }
}
