package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals

/** 编辑 Agent 快拨两下可读群 (#602): 回应乱序到达时, 状态停在最后一次的值上。 */
class AutoSaveTest {
    private val start = AutoSave("旧")

    @Test
    fun staleSuccessAfterLatestKeepsLatest() {
        val s = start.send("A").send("B").done("B", null).done("A", null)
        assertEquals(AutoSave("B"), s)
    }

    @Test
    fun staleFailureAfterLatestShowsNoError() {
        val s = start.send("A").send("B").done("B", null).done("A", "网络断了")
        assertEquals(AutoSave("B"), s)
    }

    @Test
    fun staleResponseBeforeLatestWaitsForLatest() {
        val s = start.send("A").send("B").done("A", null)
        assertEquals(AutoSave("旧", sending = "B"), s)
        assertEquals(AutoSave("旧", failed = "名称最多 32 字"), s.done("B", "名称最多 32 字"))
    }
}
