package com.hengxin.aioa.proto

import org.json.JSONObject

// 自助接入的分组 (#877): 照协议 agent-handoff.ts 的 CtxAgentGroup / agentGroups / agentGroupHead 移植;
// 两端列 Agent 的每个列表 (群资料 群里的 Agent, 成员与 Agent) 按它折叠 (切点 ui.chat.agents.group), 与 Web agent-list.check.ts 同样的样子 (AgentGroupsTest)
data class CtxAgentGroup(val project: String, val purpose: String, val account: String) {
    val key: String get() = listOf(project, purpose, account).joinToString("\u0000")
    /** 有效段: 去掉空与 "未注明"。 */
    val parts: List<String> get() = listOf(project, purpose, account).filter { it.isNotEmpty() && it != AgentGroups.NONE }
}

// count: 组头写的数目 (未分组含列表外另画的); more: 组头没写的段, 接在行的次行 (切点 ui.chat.agents.line)
data class AgentGroupBlock<T>(val key: String, val label: String, val items: List<T>, val count: Int = items.size, val more: String = "", val rest: Boolean = false) {
    /** 同协议 agentGroupHead: "HX-AIOA (2)" / "未分组 (1)"。 */
    val head: String get() = "$label ($count)"
}

data class AgentGrouped<T>(val groups: List<AgentGroupBlock<T>>, val rest: List<T>)

object AgentGroups {
    const val POINT = "ui.chat.agents.group"
    const val SEP = " · "
    const val NONE = "未注明"
    const val REST = "未分组"
    const val REST_KEY = "rest"

    /** 群里在读名单每项的 group; 三段缺一或不是对象 (旧服务端) 时为 null。 */
    fun parse(o: JSONObject?): CtxAgentGroup? {
        o ?: return null
        val f = listOf("project", "purpose", "account").map { k -> o.optString(k).takeIf { o.has(k) && it.isNotEmpty() } ?: return null }
        return CtxAgentGroup(f[0], f[1], f[2])
    }

    /**
     * 同协议 agentGroups: 按分组成块 (先出现的在前); 有分组时没分组的 (含列表外另画的 outside 个, 如定时巡群) 统一收进最后一组 "未分组 (N)";
     * 没有分组, 或只有一组且没有未分组的, 不加组头。组头只写区分得开的最短前缀 (先项目, 撞了再加用途, 账号), 缺的段省略, 其余进 more。
     */
    fun <T> of(items: List<T>, outside: Int = 0, groupOf: (T) -> CtxAgentGroup?): AgentGrouped<T> {
        val blocks = LinkedHashMap<String, Pair<List<String>, MutableList<T>>>()
        val rest = ArrayList<T>()
        for (t in items) {
            val g = groupOf(t)
            if (g == null) {
                rest += t
                continue
            }
            blocks.getOrPut(g.key) { g.parts to ArrayList() }.second += t
        }
        if (blocks.isEmpty() || (blocks.size == 1 && rest.isEmpty() && outside == 0)) return AgentGrouped(emptyList(), blocks.values.flatMap { it.second } + rest)
        val all = blocks.values.map { it.first }
        val groups = blocks.map { (k, v) ->
            val parts = v.first
            var n = 1
            while (n < parts.size && all.count { it.take(n) == parts.take(n) } > 1) n++
            AgentGroupBlock(k, parts.take(n).joinToString(SEP).ifEmpty { NONE }, v.second.toList(), more = parts.drop(n).joinToString(SEP))
        }.toMutableList()
        if (rest.isNotEmpty() || outside > 0) groups += AgentGroupBlock(REST_KEY, REST, rest.toList(), count = rest.size + outside, rest = true)
        return AgentGrouped(groups, emptyList())
    }
}
