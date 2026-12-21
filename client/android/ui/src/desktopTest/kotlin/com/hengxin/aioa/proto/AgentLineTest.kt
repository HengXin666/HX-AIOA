package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals

// 行的次行 (#877 盲审, 切点 ui.chat.agents.line): 与协议 agentLine / botTrigger / pollTrigger 同样的字
class AgentLineTest {
    @Test
    fun 接入人类型触发方式() {
        assertEquals("小红 接入 · 云 Agent · 桥接 · 主账号", AgentLine.of("小红", AgentKind.CLOUD_USER, AgentLine.botTrigger("bridge", true), "主账号"))
        assertEquals("我 接入 · 本地 Agent · @ 触发", AgentLine.of(AgentLine.ME, AgentKind.LOCAL, AgentLine.botTrigger(null, true)))
        assertEquals("只读", AgentLine.botTrigger(null, false))
        assertEquals("群主 接入 · 云 Agent · 定时巡群 · 即时收 @", AgentLine.of(AgentLine.OWNER, AgentKind.CLOUD_POLL, AgentLine.pollTrigger(true)))
        assertEquals("小雨 接入 · Agent", AgentLine.of("小雨", null, ""))
    }
}
