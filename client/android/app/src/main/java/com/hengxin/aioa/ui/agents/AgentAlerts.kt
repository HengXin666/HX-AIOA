package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.ChatMeta

/** "系统" 会话里一条要本人动手的 Agent 问题: 哪个群的哪个 Agent, 标题是 agentAccess 的问题原文。 */
data class AgentAlert(val channel: String, val group: String, val agent: ChatAgent, val title: String)

/** 系统会话只收 agentAccess 的 ERROR 级问题: pending 是 INFO 级 "不用你做什么", 进了就是噪音 (#1149)。 */
fun agentAlerts(metas: Collection<ChatMeta>, now: Long, listening: (String) -> Set<String> = { emptySet() }): List<AgentAlert> =
    metas.filter { it.deleted == 0L }.flatMap { m ->
        val on = listening(m.channel)
        m.agents.mapNotNull { a ->
            agentAccess(a, now, a.keyId in on, m.channel).issues.firstOrNull { it.level == AccessLevel.ERROR }
                ?.let { AgentAlert(m.channel, m.title ?: m.channel, a, it.title) }
        }
    }
