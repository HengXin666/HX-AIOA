package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionState
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// #2340 一件事一张卡 的分组与状态, 逐条照 Web client/web/src/ui/chat/onecard/model.check.ts;
// 样例 resources/onecard/sample.json 与 Web onecard/sample.json 同一份 (群 100008 线上 2026-12-29 的真实片段, 说明见文件头)
internal object OneFx {
    val FX = JSONObject(OneCardModelTest::class.java.getResource("/onecard/sample.json")!!.readText())
    val all: List<OneMsg> = FX.getJSONArray("messages").let { a -> (0 until a.length()).map { OneCards.parse(a.getJSONObject(it)) } }
    val rows: List<OneMsg> = OneCards.stream(all)
    val now: Long = all.maxOf { it.ts } + 60_000L
    val typing: List<OnePresence> = FX.getJSONArray("presence").let { a ->
        (0 until a.length()).map { i ->
            val p = a.getJSONObject(i)
            val w = p.getJSONObject("work")
            OnePresence(
                p.getString("id"), p.getString("name"),
                CtxWork(w.getString("state"), w.optString("reason").ifEmpty { null }, now + 600_000L, w.optString("live").ifEmpty { null }),
                topic = if (p.has("topic")) p.getLong("topic") else null,
                at = now - 30_000L,
            )
        }
    }
    val working: Set<Long> = typing.filter { it.topic != null && it.work?.state == CtxWork.WORKING }.mapNotNullTo(HashSet()) { it.topic }
    val out: List<OneRow> = OneCards.rows(rows, all, working = working)
    val latest: Map<String, Long> = OneCards.latestCards(out)

    fun deliveries(seq: Long): List<MentionDelivery>? = FX.getJSONObject("deliveries").optJSONArray(seq.toString())?.let { a ->
        (0 until a.length()).map { i ->
            val d = a.getJSONObject(i)
            MentionDelivery(d.getString("id"), d.getString("name"), MentionState.entries.first { it.wire == d.getString("state") }, d.optString("reason").ifEmpty { null })
        }
    }

    fun card(seq: Long): OneCardGroup? = out.filterIsInstance<OneRow.Card>().firstOrNull { it.g.anchor.seq == seq }?.g
    fun view(seq: Long): CardView = OneCards.view(card(seq)!!, deliveries(seq), typing, { latest[it] == seq }, now)
}

class OneCardModelTest {
    private val out = OneFx.out
    private fun view(seq: Long) = OneFx.view(seq)

    @Test
    fun 改后一件事一张卡行数变少() {
        assertTrue(OneFx.rows.size > out.size, "改后行数变少 (${OneFx.rows.size} -> ${out.size})")
        assertFalse(out.any { it is OneRow.Plain && it.m.seq == 34421L }, "补充 (引用锚的 @4B 是功能和样式) 收进卡, 不再单独一行")
        val folded = setOf(34564L, 34565L, 34445L, 34446L, 34603L, 34604L, 34630L)
        assertFalse(out.any { it is OneRow.Plain && it.m.seq in folded }, "出错回执, 回复, 补充都收进各自的卡")
    }

    @Test
    fun 投递失败但后来回了算已回复() {
        val a = view(34416)
        assertEquals("4B-Muse之王:Done:true,NekoPM总监:Done:false", a.lines.joinToString(",") { "${it.name}:${it.state}:${it.asked}" }, "被 @ 的在前, 跟进的在后, 都已回复")
        assertNull(a.block, "它问的那句 (还是三样式成品本身不对?) 主人已补充回答, 不再等你")
        assertTrue(a.process.any { it.kind == ProcKind.Delivery && it.text.startsWith("回到一半断了, 已自动重试") }, "mid-reply 英文报错写成人话, 收进过程")
        assertFalse(a.process.any { Regex("mid-reply|gateway", RegexOption.IGNORE_CASE).containsMatchIn(it.text) }, "过程里不出现上游英文原文")
        assertTrue(a.process.any { it.kind == ProcKind.Add && it.seq == 34421L }, "主人的补充进过程")
        // 进行中只跟 presence 且只在该 Agent 最新一张卡上: 更早的卡停在当时的结果
        assertEquals(CardState.Done, a.lines[0].state, "4B 更早的卡不跟 presence, 停在当时的结果")
    }

    @Test
    fun 出错要人出手() {
        val e = view(34563)
        val e9 = e.lines.firstOrNull { it.name == "产品调研-B站常驻续9" }
        assertEquals(CardState.Error, e9?.state)
        assertEquals("网关没送到", e9?.summary, "出错一行写人话")
        assertEquals(BlockTone.Error, e.block?.tone)
        assertEquals("ctx:ctx_1f26236b4e2561ba", e.block?.retry?.id, "出错要人出手: 卡点带 再 @ 一次")
    }

    @Test
    fun 等你确认() {
        val w = view(34442)
        assertEquals(BlockTone.Wait, w.block?.tone)
        assertTrue(Regex("等你贴门禁").containsMatchIn(w.block!!.text), "等你确认的卡点取那一句 (${w.block?.text})")
        assertEquals("4B-Muse之王", w.block?.who, "等你 是派活的 4B 说的 (卡点写它)")
        assertTrue(w.lines.all { it.state == CardState.Done }, "被 @ 的那位已回复")
    }

    @Test
    fun 插进回合卡的补充收进同一张卡() {
        assertTrue(OneFx.card(34602)?.folded?.any { it.seq == 34603L } == true)
    }

    @Test
    fun 进行中只跟presence() {
        val r = view(34629)
        assertEquals(CardState.Run, r.lines[0].state)
        assertTrue(r.lines[0].summary.startsWith("正在逐个派活"), "最新一张卡跟 presence: 进行中 + 此刻在做")
        val runIds = out.filterIsInstance<OneRow.Card>().flatMap { c -> OneFx.view(c.g.anchor.seq).lines.filter { it.state == CardState.Run }.map { it.id } }.toSet()
        val presRun = OneFx.typing.filter { it.work?.state == CtxWork.WORKING }.map { it.id }.toSet()
        assertTrue(presRun.containsAll(runIds), "卡上 进行中 的都在底部 工作中 里 ($runIds)")
    }

    @Test
    fun 议题变化一行() {
        val deltas = out.filterIsInstance<OneRow.TopicLine>().map { it.d }
        assertEquals(1, deltas.count { it.topic.id == 34479L }, "议题已结 + 改卡 只留一行")
        val end = deltas.first { it.topic.id == 34479L }
        assertEquals("进行中" to "已结", end.from to end.to, "结单写 进行中 -> 已结")
        val probe = deltas.filter { it.topic.id == 34257L }
        assertEquals("等你确认", probe.getOrNull(0)?.to, "探针议题 两次快照: ${probe.map { "${it.from ?: ""}->${it.to}" }}")
        assertEquals("等你确认" to "在干", probe.getOrNull(1)?.let { it.from to it.to })
        assertEquals("已放弃", OneCards.topicState(probe[1].topic.copy(status = TopicStatus.Dropped)), "放弃的议题")
    }

    @Test
    fun 报错写人话() {
        assertEquals("回到一半断了", OneCards.plainError("Muse gateway did not recover mid-reply"))
        assertEquals("网关没送到", OneCards.plainError("网关没送到 (云端 POST /accounts/x/projects/y), 请接入它的人看下网关后再 @"), "带接口路径的原因去掉路径")
        assertEquals("它只读群消息, 不收 @", OneCards.plainError("它只读群消息, 不收 @"), "中文原因原样")
        assertEquals("网关没送到", OneCards.plainError("ECONNRESET socket hang up"))
        assertEquals("上游出错", OneCards.plainError("weird upstream thing"), "纯英文不认识的给一句中文")
    }

    @Test
    fun 外观默认逐条() {
        assertEquals(OneCards.FLOW_EVENT, OneCards.flowOf(null), "群流没选过是 逐条 (#2340 一件事一张卡确认前默认关)")
        assertEquals(OneCards.FLOW_CARD, OneCards.flowOf("card"))
        assertEquals(OneCards.FLOW_EVENT, OneCards.flowOf("x"))
    }

    @Test
    fun 产出胶囊() {
        assertEquals(listOf("PR #2318", "issue #2340", "议题#34257"), OneCards.chips("合了 PR#2318, 跟 issue #2340, 见 议题#34257 与 议题#34479", skip = 34479))
        assertNotNull(OneCards.chips("").let { it.takeIf { l -> l.isEmpty() } })
    }
}
