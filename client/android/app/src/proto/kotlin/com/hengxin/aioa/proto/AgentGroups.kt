package com.hengxin.aioa.proto

import org.json.JSONObject

// 自助接入的分组 (#877): 照协议 agent-handoff.ts 的 CtxAgentGroup / agentGroups / agentGroupHead 移植;
// 两端群里的 Agent 列表按它折叠 (切点 ui.chat.agents.group), 与 Web agent-list.check.ts 同样的样子 (AgentGroupsTest)
data class CtxAgentGroup(val project: String, val purpose: String, val account: String) {
    val key: String get() = listOf(project, purpose, account).joinToString("\u0000")
    val label: String get() = listOf(project, purpose, account).joinToString(AgentGroups.SEP)
}

data class AgentGroupBlock<T>(val key: String, val label: String, val items: List<T>) {
    /** 同协议 agentGroupHead: "项目 · 用途 · 账号 (N)"。 */
    val head: String get() = "$label (${items.size})"
}

data class AgentGrouped<T>(val groups: List<AgentGroupBlock<T>>, val rest: List<T>)

object AgentGroups {
    const val POINT = "ui.chat.agents.group"
    const val SEP = " · "

    /** 群里在读名单每项的 group; 三段缺一或不是对象 (旧服务端) 时为 null。 */
    fun parse(o: JSONObject?): CtxAgentGroup? {
        o ?: return null
        val f = listOf("project", "purpose", "account").map { k -> o.optString(k).takeIf { o.has(k) && it.isNotEmpty() } ?: return null }
        return CtxAgentGroup(f[0], f[1], f[2])
    }

    /** 同协议 agentGroups: 按分组成块 (先出现的在前), 没分组的不加组头排在后面; 只有一组且没有未分组的不加组头。 */
    fun <T> of(items: List<T>, groupOf: (T) -> CtxAgentGroup?): AgentGrouped<T> {
        val blocks = LinkedHashMap<String, Pair<String, MutableList<T>>>()
        val rest = ArrayList<T>()
        for (t in items) {
            val g = groupOf(t)
            if (g == null) {
                rest += t
                continue
            }
            blocks.getOrPut(g.key) { g.label to ArrayList() }.second += t
        }
        val groups = blocks.map { (k, v) -> AgentGroupBlock(k, v.first, v.second.toList()) }
        if (groups.size == 1 && rest.isEmpty()) return AgentGrouped(emptyList(), groups[0].items)
        return AgentGrouped(groups, rest)
    }
}
