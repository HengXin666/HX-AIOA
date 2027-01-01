package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.MentionState
import com.hengxin.aioa.proto.TurnState
import com.hengxin.hxui.ChatLook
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

    /** 只换某位 Agent 的在线状态 work (#2403 三态: 确认中 / 等你确认 / 进行中), 其余照样例。 */
    fun withWork(seq: Long, id: String, work: CtxWork): CardView = OneCards.view(card(seq)!!, deliveries(seq), typing.map { if (it.id == id) it.copy(work = work) else it }, { latest[it] == seq }, now)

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
        assertEquals("4B-Muse之王", a.lines[0].name)
        assertEquals(CardState.Wait, a.lines[0].state, "4B 后来 13:03 问 等你贴门禁 (主人在那之后没补充): 卡头胶囊 等你确认")
        assertEquals("NekoPM总监:Done:false", a.lines.first { it.name == "NekoPM总监" }.let { "${it.name}:${it.state}:${it.asked}" }, "没被 @ 但回了的跟进, 已回复")
        assertTrue(a.system.any { it.kind == ProcKind.Delivery && it.text.startsWith("回到一半断了, 已自动重试") }, "mid-reply 英文报错写成人话, 收进系统")
        assertFalse(a.system.any { Regex("mid-reply|gateway", RegexOption.IGNORE_CASE).containsMatchIn(it.text) }, "系统里不出现上游英文原文")
        assertNull(a.error, "回过来了不算出错")
    }

    @Test
    fun 对话按时间整段可见_系统另收() {
        val a = view(34416)
        val conv = a.conversation
        assertEquals(conv.sortedBy { it.at }.map { it.seq }, conv.map { it.seq }, "对话按时间穿插")
        val add = conv.first { it.seq == 34421L }
        assertEquals(ConvKind.Add to true, add.kind to add.human, "主人的补充在对话里, 标 补充")
        assertEquals(listOf("4B-Muse之王"), add.to, "补充开头的 @ 拆成胶囊")
        assertEquals("是功能和样式，，，", add.text)
        val r = conv.first { it.seq == 34419L }
        assertEquals(ConvKind.Reply, r.kind)
        assertTrue(r.text.endsWith("不让你贴门禁文先。"), "Agent 的回复整段, 不只首行")
        assertTrue(r.text.contains("\n"), "多段原样保留")
        assertEquals(listOf("4B-Muse之王", "NekoPM总监"), conv.filter { it.seq in setOf(34419L, 34420L) }.map { it.who }, "多个 Agent 各一条")
        assertTrue(conv.none { "用时" in it.text || "已自动重试" in it.text }, "回执 / 重试不进对话")
        assertTrue(a.system.isNotEmpty(), "投递 / 重试在系统里")
    }

    @Test
    fun Agent派Agent收进同一回合卡() {
        assertNull(OneFx.card(34442), "4B 13:00 @前端 不再单开一张卡")
        assertFalse(out.any { it.seq == 34442L || it.seq == 34445L || it.seq == 34446L }, "派活, 被派的回复, 4B 的跟进都不单出")
        val a = view(34416)
        val d = a.conversation.first { it.seq == 34442L }
        assertEquals(ConvKind.Dispatch, d.kind)
        assertEquals("4B-Muse之王" to "ctx:ctx_93e415fec16ac870", d.who to d.id, "派活的气泡是 4B 自己的头像与名字")
        assertEquals(listOf("前端开发-信息流UI核验"), d.to, "被派的写成 @ 胶囊")
        assertTrue(d.text.startsWith("巡检13:00正式续推"), "正文去掉开头的 @")
        val rep = a.conversation.first { it.seq == 34445L }
        assertEquals("前端开发-信息流UI核验" to "ctx:ctx_b192c35e2263aa39", rep.who to rep.id, "被派的回复用它自己的头像与名字")
        assertFalse(rep.text.contains("已完成 · 用时") || rep.text.contains("已停下"), "回合卡尾巴上的回执段不进气泡 (落定写已停下, #2422)")
        assertTrue(rep.text.contains("只剩 ixd-gate"), "回合卡的几段都在")
        assertTrue(a.conversation.any { it.seq == 34446L && it.who == "4B-Muse之王" }, "4B 收到后的跟进也在卡里")
        assertTrue(a.lines.any { it.name == "前端开发-信息流UI核验" && it.state == CardState.Done }, "被派的进卡头, 已回复")
        // 同一 Agent 隔了好几小时的派活 (21:11 续派) 是另一回合, 单开一张
        assertNotNull(OneFx.card(34563))
    }

    @Test
    fun 出错要人出手() {
        val e = view(34563)
        val e9 = e.lines.firstOrNull { it.name == "产品调研-B站常驻续9" }
        assertEquals(CardState.Error, e9?.state, "出错是卡头胶囊")
        assertEquals("网关没送到", e9?.summary, "出错写人话")
        assertEquals("ctx:ctx_1f26236b4e2561ba", e.error?.retry?.id, "出错一行带 再 @")
        assertTrue(e.error!!.text.startsWith("网关没送到"))
        assertTrue(e.system.any { it.kind == ProcKind.Error && it.seq == 34564L }, "出错回执是系统条目")
        assertTrue(e.conversation.any { it.seq == 34565L && it.who == "4B-Muse之王" }, "4B 的跟进是对话")
        assertNull(e.wait)
    }

    @Test
    fun 等你确认() {
        val w = view(34416)
        assertTrue(Regex("等你贴门禁").containsMatchIn(w.wait!!.ask), "等你确认取那一句 (${w.wait?.ask})")
        assertEquals("4B-Muse之王", w.wait?.who, "等你 是 4B 说的, 胶囊在它名字旁")
        assertNull(w.error)
        assertNull(view(34602).wait, "4B 只回 收到, 不等你")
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
        assertEquals(SummaryKind.Doing, r.lines[0].summaryKind)
        val runIds = out.filterIsInstance<OneRow.Card>().flatMap { c -> OneFx.view(c.g.anchor.seq).lines.filter { it.state == CardState.Run }.map { it.id } }.toSet()
        val presRun = OneFx.typing.filter { it.work?.state == CtxWork.WORKING }.map { it.id }.toSet()
        assertTrue(presRun.containsAll(runIds), "卡上 进行中 的都在底部 工作中 里 ($runIds)")
    }

    // #2403 (同 Web model.check): 在线状态说问不清忙闲 (work.unsure) 写 确认中 (仍在跑, 不读成 已回复); 声明等人 (turn blocked) 写 等你确认
    @Test
    fun 回合三态跟在线状态() {
        val g = OneFx.card(34629)!!
        val who = g.agents[0].id
        val now = OneFx.now
        fun line(w: CtxWork) = OneFx.withWork(34629, who, w).lines[0]
        val unsure = line(CtxWork(CtxWork.WORKING, turn = TurnState.REPLYING, unsure = true, live = "跑单测"))
        assertEquals(CardState.Check, unsure.state, "问不清: 头行 确认中")
        assertEquals("确认中", unsure.state.text)
        assertTrue("31 分钟" in unsure.summary && unsure.summary.startsWith("跑单测"), "确认中 在做一行说此刻在做与最迟何时落定: ${unsure.summary}")
        assertEquals(SummaryKind.Doing, unsure.summaryKind)
        assertEquals(CardState.Check, line(CtxWork(CtxWork.WORKING, unsure = true)).state, "没给九态也认 unsure")
        assertEquals(CARD_CHECK_HINT, line(CtxWork(CtxWork.WORKING, unsure = true)).summary)
        assertEquals(CardState.Wait, line(CtxWork(CtxWork.WORKING, turn = TurnState.BLOCKED)).state, "声明等人: 等你确认")
        assertEquals(CardState.Run, line(CtxWork(CtxWork.WORKING, turn = TurnState.REPLYING)).state, "没问不清: 进行中")
        assertEquals(CardState.Error, line(CtxWork(CtxWork.WORKING, due = now - 1, unsure = true)).state, "等回调过了截止: 本机翻超时 (问不清也翻)")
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
    fun 接入失效重接没成给重接() {
        // #2415 (同 Web onecard model.check): 协议 relinkFailText 的原话写成人话, 出错一行带上那条投递给 重接
        assertEquals("接入失效, 自动重接没成: 网关没送到", OneCards.plainError("服务端开发-小享 的接入失效了, 自动重接没成: 网关没送到 [建对话] (502 upstream timeout)"))
        val anchor = out.filterIsInstance<OneRow.Card>().first().g.anchor
        val g = OneCardGroup(anchor, listOf(CardAgent("ctx:ctx_xx", "服务端开发-小享", true)), emptyList())
        val rl = MentionDelivery("ctx:ctx_xx", "服务端开发-小享", MentionState.FAILED, "服务端开发-小享 的接入失效了, 自动重接没成: 网关没送到 (502)", MentionDelivery.RELINK)
        val v = OneCards.view(g, listOf(rl), emptyList(), { false }, OneFx.now)
        assertEquals(rl, v.error?.relink, "重接没成的卡给 重接")
        assertTrue(v.error!!.text.startsWith("接入失效, 自动重接没成"), v.error!!.text)
        assertNull(OneCards.view(g, listOf(rl.copy(retry = null)), emptyList(), { false }, OneFx.now).error?.relink, "普通送达失败仍是 再 @")
    }

    @Test
    fun 急停拦下是已拦下不是已转发() {
        // #2577 (同 Web onecard model): 急停拦下的 @ 过程行写 已拦下 · 派活已暂停 (危险色), 卡不当进行中
        val anchor = out.filterIsInstance<OneRow.Card>().first().g.anchor
        val g = OneCardGroup(anchor, listOf(CardAgent("ctx:ctx_yun", "云助手", true)), emptyList())
        val v = OneCards.view(g, listOf(MentionDelivery("ctx:ctx_yun", "云助手", MentionState.PAUSED, "派活已暂停 (急停), 这条没转给它; 恢复派活后再 @ 一次")), emptyList(), { false }, OneFx.now)
        val row = v.system.single { it.key == "d:ctx:ctx_yun" }
        assertEquals("已拦下 · 派活已暂停", row.text)
        assertEquals(ProcTone.Danger, row.tone)
        assertEquals("已拦下 · 派活已暂停", v.error?.text, "卡上是拦下, 不是 已送达, 还没回")
        assertNull(v.error?.relink)
    }

    @Test
    fun 群流默认跟聊天样式() {
        assertEquals(OneCards.FLOW_EVENT, OneCards.flowOf(null, ChatLook.Still), "静 没选过群流是逐条, 一回合一行 (同 v5)")
        assertEquals(OneCards.FLOW_CARD, OneCards.flowOf(null, ChatLook.Qq), "QQ 没选过是 一件事一张卡 (#2340)")
        assertEquals(OneCards.FLOW_CARD, OneCards.flowOf(null, ChatLook.Multica))
        assertEquals(OneCards.FLOW_CARD, OneCards.flowOf("card", ChatLook.Still), "静下显式选过 一件事一张卡 的照旧")
        assertEquals(OneCards.FLOW_EVENT, OneCards.flowOf("x", ChatLook.Still))
        assertEquals(OneCards.FLOW_EVENT, OneCards.flowOf("event", ChatLook.Qq))
    }

    @Test
    fun 产出胶囊() {
        assertEquals(listOf("PR #2318", "issue #2340", "议题#34257"), OneCards.chips("合了 PR#2318, 跟 issue #2340, 见 议题#34257 与 议题#34479", skip = 34479))
        assertNotNull(OneCards.chips("").let { it.takeIf { l -> l.isEmpty() } })
        val refs = OneCards.refChips("见 https://github.com/HengXin666/HX-AIOA/pull/2320 与 议题#25810")
        assertEquals(OneCards.RefChip(OneCards.RefKind.Pr, 2320, "https://github.com/HengXin666/HX-AIOA/pull/2320"), refs[0], "PR 胶囊带它的链接")
        assertEquals(OneCards.RefKind.Topic, refs[1].kind)
    }
}
