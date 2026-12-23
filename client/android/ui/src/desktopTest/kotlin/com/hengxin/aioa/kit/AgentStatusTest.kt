package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AgentStatusTest {
    @Test
    fun 正常一轮可以走完() {
        val path = listOf(
            AgentPhase.Idle, AgentPhase.Viewing, AgentPhase.Thinking, AgentPhase.Reading("a.kt"), AgentPhase.Reading("b.kt"),
            AgentPhase.Tool("grep"), AgentPhase.Writing, AgentPhase.Done, AgentPhase.Idle,
        )
        path.zipWithNext().forEach { (a, b) -> assertTrue(agentCanGo(a, b), "$a -> $b") }
    }

    @Test
    fun 乱序帧被丢掉() {
        assertFalse(agentCanGo(AgentPhase.Done, AgentPhase.Reading("late.kt")))
        assertFalse(agentCanGo(AgentPhase.Idle, AgentPhase.Writing))
        assertFalse(agentCanGo(AgentPhase.Viewing, AgentPhase.Tool("x")))
    }

    @Test
    fun 出错与空闲随时可进() {
        listOf(AgentPhase.Thinking, AgentPhase.Writing, AgentPhase.Tool("x")).forEach {
            assertTrue(agentCanGo(it, AgentPhase.Failed("boom")))
            assertTrue(agentCanGo(it, AgentPhase.Idle))
        }
    }
}
