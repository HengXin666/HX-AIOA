package com.hengxin.aioa.proto

// @ 选择的分组 (#661, 同 Web ui/chat/mention-groups.ts): 只列本群, 分三段: 全体在最上面不带组头, Agent (本群收 @ 的, 与成员栏同一批, 规则见 AgentKinds.mentionable; 云 / 本地写在备注), 群成员 (按账号 id 去重);
// 不按部门, 项目或工作区分组, 同一个人只出现一次

/** label 为空的组不画组头 (全体); key 在一组里唯一。 */
data class MentionGroup<T>(val key: String, val label: String, val items: List<T>)

object MentionGroups {
    // 同协议 MENTION_AGENTS_LABEL
    const val AGENTS = "Agent"
    const val MEMBERS = "群成员"
    /** 具名切点 (同协议 POINT_MENTION_CANDIDATES): 候选来源, 分段, 去重, 排除只读; 本对象与 CtxModel.botTargets 是它的 core: 实现。 */
    const val POINT = "ui.chat.mention.candidates"
    private const val PER_GROUP = 6
    private val AGENT_KINDS = listOf(MentionKind.Cloud, MentionKind.Agent, MentionKind.Local)

    /** 已按输入过滤的候选分组; 空组去掉, 每组最多 PER_GROUP 个。id: 候选的记号 (成员是账号 id), 同 id 只留第一个。 */
    fun <T> of(items: List<T>, kind: (T) -> MentionKind, id: (T) -> String): List<MentionGroup<T>> {
        val groups = listOf(
            MentionGroup("all", "", items.filter { kind(it) == MentionKind.All }),
            MentionGroup("agents", AGENTS, AGENT_KINDS.flatMap { k -> items.filter { kind(it) == k } }.distinctBy(id)),
            MentionGroup("members", MEMBERS, items.filter { kind(it) == MentionKind.Member }.distinctBy(id)),
        )
        return groups.filter { it.items.isNotEmpty() }.map { it.copy(items = it.items.take(PER_GROUP)) }
    }
}
