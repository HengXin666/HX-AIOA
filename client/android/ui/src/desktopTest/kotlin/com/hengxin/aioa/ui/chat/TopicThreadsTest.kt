package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.AgentWork
import com.hengxin.aioa.proto.FaceTag
import org.json.JSONObject
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals

// 协作线程弹层 (#2559): 交接包里的验收, 约束, 轮数上限与截止读出来, 写成新稿 v5 的副行与约束标签; 在干活一行的第几步写法
class TopicThreadsTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    // 2026-01-01 00:08 东八区
    private val now = 1767197280000L

    private fun thread(packet: String) = TopicThreads.list(JSONObject("""{"threads":[{"id":"t1","fromName":"Codex","toName":"Claude Code","mode":"delegate","state":"working","round":2,"seq":48221,"packet":$packet}]}""")).threads.single()

    @Test fun 交接包读出约束标签与上限() {
        val t = thread("""{"goal":"安卓议题卡显示 owner","acceptance":["a","b"],"constraints":["只改 client/android"," "],"budget":{"turns":6,"until":1767207600000}}""")
        assertEquals(listOf("验收 2 条", "只改 client/android", "今天 03:00 前"), TopicThreads.chips(t, now, zone))
        assertEquals("委派 · #2423 · 第 2 轮，上限 6 轮", TopicThreads.sheetSub(t, 2423))
    }

    @Test fun 没写的就不出() {
        val t = thread("""{"goal":"只读复核"}""")
        assertEquals(emptyList(), TopicThreads.chips(t, now, zone))
        assertEquals("委派 · #2423 · 第 2 轮", TopicThreads.sheetSub(t, 2423))
    }

    @Test fun 截止取回复时限并截断长约束() {
        val t = thread("""{"goal":"g","constraints":["这是一条特别特别特别特别特别特别长的约束说明文字"],"reply_by":1767387600000}""")
        assertEquals(listOf("这是一条特别特别特别特别特别特别长的…", "1月3日 05:00 前"), TopicThreads.chips(t, now, zone))
    }

    @Test fun 升级给我只给开着且没升级的线程() {
        // #2567: 结束 (接受, 关闭, 评审驳回) 与已升级的不出
        val t = thread("""{"goal":"g"}""")
        assertEquals(true, TopicThreads.canEscalate(t))
        assertEquals(listOf(false, false, false), listOf("accepted", "closed", "escalated").map { TopicThreads.canEscalate(t.copy(state = it)) })
        assertEquals(false, TopicThreads.canEscalate(t.copy(mode = "review", state = "rejected")))
        assertEquals(true, TopicThreads.canEscalate(t.copy(state = "rejected")))
    }

    @Test fun 在干活一行写成第几步共几步() {
        val w = AgentWork("#789 安卓窗口", "blocked", FaceTag("需要你看", "warning"), "", now, issue = 789, step = "第 4/6 步 · 画胶囊弹层", fill = 0.66f)
        val r = workerOf(WorkPillRow("ctx:codex", "Codex", "Codex: 画胶囊弹层", w, true), null)
        assertEquals("第 4 步，共 6 步", r.step)
        assertEquals("画胶囊弹层", r.now)
        assertEquals("#789 安卓窗口", r.task)
        assertEquals(true, r.needsYou)
    }
}
