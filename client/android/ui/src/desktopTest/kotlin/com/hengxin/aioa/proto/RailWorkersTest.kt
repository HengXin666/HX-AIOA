package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 切点 ui.chat.topic.rail (#1282, #30230): 议题列表 "N 个在干活" 与 Web RailWorkers.tsx workersOf / agentGlance 同口径
private const val NOW = 1765500000000L
private const val TOPIC = 4512L
private const val MIN = 60_000L

private val PEOPLE = listOf("hong" to "小红", "ctx:bot" to "小明的助手", "ctx:idle" to "歇着的")
private fun working(id: String, name: String, live: String? = null) = PresenceEntry(id, name, NOW + MIN, CtxWork(CtxWork.WORKING, due = NOW + 10 * MIN, live = live))

class RailWorkersTest {
    @Test fun 默认收起() = assertFalse(RailWorkers.OPEN)

    @Test fun 文案() = assertEquals("2 个在干活", RailWorkers.label(2))

    // presence 工作中的参与者算, 歇着的与真人不算; 名字先取在读名单
    @Test fun 只列在干活的参与者() {
        val bots = listOf(RailBot("ctx:bot", "助手(在读名)"), RailBot("ctx:idle", "歇着的"))
        val list = RailWorkers.of(TOPIC, PEOPLE, bots, listOf(working("ctx:bot", "助手", live = "跑单测"), working("hong", "小红")), emptyList(), NOW)
        assertEquals(listOf("ctx:bot"), list.map { it.id })
        val w = list.single()
        assertEquals("助手(在读名)", w.name)
        assertEquals("工作中", w.state.text)
        assertEquals("跑单测", w.line)
        assertNull(w.work)
        assertTrue(w.live)
    }

    // 范围在这个议题的 Agent 不在参与者里也算; hxoa 心跳有进度就算, 不要 presence; 别的议题的不算
    @Test fun 议题范围与心跳() {
        val beat = AgentProgress("working", 831, "登录页白屏", step = ProgressStep(1, 4, "写复现用例"), at = NOW - MIN)
        val bots = listOf(RailBot("ctx:scoped", "范围内", topic = TOPIC, progress = beat), RailBot("ctx:other", "别的议题", topic = 9L, progress = beat))
        val list = RailWorkers.of(TOPIC, emptyList(), bots, emptyList(), emptyList(), NOW)
        assertEquals(listOf("ctx:scoped"), list.map { it.id })
        assertEquals("第 2/4 步 · 写复现用例", list.single().line)
        assertEquals(0.5f, list.single().work?.fill)
    }

    // 卡住时写卡点, 状态需要你看, 不呼吸
    @Test fun 卡住写卡点() {
        val card = ProgressCard(831, "小明的助手", "blocked", step = ProgressStep(2, 4, "等审批"), blocker = "要主人批推送权限", at = NOW - MIN)
        val list = RailWorkers.of(TOPIC, PEOPLE, listOf(RailBot("ctx:bot", "小明的助手", card = card)), listOf(working("ctx:bot", "小明的助手", live = "等")), emptyList(), NOW)
        val w = list.single()
        assertEquals("需要你看", w.state.text)
        assertEquals("warning", w.state.tone)
        assertEquals("第 3/4 步 · 等审批 · 要主人批推送权限", w.line)
        assertFalse(w.live)
    }

    @Test fun 没人在干活为空() = assertTrue(RailWorkers.of(TOPIC, PEOPLE, emptyList(), emptyList(), emptyList(), NOW).isEmpty())
}
