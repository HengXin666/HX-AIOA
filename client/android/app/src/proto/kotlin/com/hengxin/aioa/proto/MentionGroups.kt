package com.hengxin.aioa.proto

// @ 选择的分组 (#351 #399, 同 Web ui/chat/mention-groups.ts): 全体在最上面不带组头, 然后 云 Agent, 本地 Agent, 成员按工作区 (一人多工作区各出现一次), 不在任何工作区的进 "其他成员"

/** 一个工作区与它的成员 uid, 只为 @ 分组用。 */
data class WsMembers(val id: String, val name: String, val members: Set<String>)

/** label 为空的组不画组头 (全体); key 在一组里唯一。 */
data class MentionGroup<T>(val key: String, val label: String, val items: List<T>)

object MentionGroups {
    const val OTHERS = "其他成员"
    private const val PER_GROUP = 6

    /** 已按输入过滤的候选分组; 空组去掉, 每组最多 PER_GROUP 个。工作区还没读到 (null) 或没有时成员合成一组。uid: 成员的账号 id。 */
    fun <T> of(items: List<T>, kind: (T) -> MentionKind, uid: (T) -> String, workspaces: List<WsMembers>?): List<MentionGroup<T>> {
        val by = { k: MentionKind -> items.filter { kind(it) == k } }
        val people = by(MentionKind.Member)
        val groups = MentionKind.entries.filter { it != MentionKind.Member }.map { MentionGroup(it.name, AgentKinds.label(it), by(it)) }.toMutableList()
        if (workspaces.isNullOrEmpty()) groups += MentionGroup(MentionKind.Member.name, AgentKinds.MEMBERS, people)
        else {
            workspaces.forEach { w -> groups += MentionGroup(w.id, w.name, people.filter { uid(it) in w.members }) }
            groups += MentionGroup(OTHERS, OTHERS, people.filter { p -> workspaces.none { uid(p) in it.members } })
        }
        return groups.filter { it.items.isNotEmpty() }.map { it.copy(items = it.items.take(PER_GROUP)) }
    }
}
