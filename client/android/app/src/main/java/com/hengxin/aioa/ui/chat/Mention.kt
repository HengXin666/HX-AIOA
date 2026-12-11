package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.MentionKind
import com.hengxin.aioa.proto.Mentions

/** @ 选择里的一项: token 是发给服务端的记号 (uid / agent:<keyId> / ctx:<id> / all), label 是插进输入框的名字, kind 决定分在哪一组。 */
data class MentionTarget(val token: String, val label: String, val sub: String, val kind: MentionKind = MentionKind.Member, val sid: String? = null, val avatar: String? = null) {
    val agent: Boolean get() = kind != MentionKind.All && kind != MentionKind.Member
}

/** @ 的纯运算: 候选列表, 输入框里的查询词, 发送时还留着的记号。 */
object MentionOps {
    const val ALL_LABEL = "全体成员"
    // "@" 要在开头或空白后, 免得输邮箱也弹
    private val QUERY = Regex("(?:^|\\s)@([^\\s@]{0,20})$")

    /** 先全体, 再 Agent, 再真人; 单聊没有全体与 Agent (#133), 自己不在里面。 */
    fun candidates(meta: ChatMeta?, members: List<RoomMember>, me: String?): List<MentionTarget> {
        val dm = meta?.isDm == true
        val all = if (dm || meta == null || !meta.shared) emptyList() else listOf(MentionTarget(Mentions.ALL, ALL_LABEL, "${meta.members} 人", MentionKind.All, avatar = meta.avatar))
        val agents = if (dm) emptyList() else meta?.agents.orEmpty().map(::agentTarget)
        val people = members.filter { it.id != me }.map { MentionTarget(it.id, it.display.ifEmpty { it.name }, roleLabel(it.role), sid = USER_PREFIX + it.id, avatar = it.avatar) }
        return all + agents + people
    }

    /** 云 Agent 的显示名: 主人起的别名 > 群资料里的名字 > keyId。 */
    fun agentName(a: ChatAgent): String = Senders.aliasOf(a.sourceId) ?: a.name.ifEmpty { a.keyId }

    fun agentTarget(a: ChatAgent): MentionTarget = MentionTarget(Mentions.agent(a.keyId), agentName(a), AgentKinds.CLOUD_NOTE, MentionKind.Cloud, sid = a.sourceId)

    /** 光标前的 "@xx" 里的 xx; 没在输 @ 时为 null。 */
    fun query(beforeCursor: String): String? = QUERY.find(beforeCursor)?.groupValues?.get(1)

    fun filter(list: List<MentionTarget>, q: String): List<MentionTarget> =
        if (q.isEmpty()) list else list.filter { it.label.contains(q, ignoreCase = true) }

    /** 发送时: 选过且 "@名字" 还在正文里的才算。 */
    fun tokens(text: String, picked: List<MentionTarget>): List<String> =
        picked.filter { "@${it.label}" in text }.map { it.token }.distinct()

    /** 气泡里要高亮的名字, 长的先匹配。 */
    fun names(candidates: List<MentionTarget>): List<String> = (candidates.map { it.label } + ALL_LABEL).filter { it.isNotBlank() }.distinct().sortedByDescending { it.length }

    fun roleLabel(role: String?): String = when (role) {
        ROLE_OWNER -> "群主"
        ROLE_ADMIN -> "管理员"
        else -> ROLE_MEMBER_LABEL
    }

    const val USER_PREFIX = "user:"
}

/** 引用即 @ 时候选里没有的 Agent (令牌已撤, 资料没拉到): ctx:<id> 按消息上盖的种类 (agentKind, 认不出进 Agent 组), 其余是定时巡群的云 Agent。 */
fun quoteTarget(token: String, label: String, sid: String?, agentKind: String? = null): MentionTarget {
    val ctx = com.hengxin.aioa.proto.Ctx.isCtxSource(token)
    val kind = AgentKinds.mentionKind(AgentKinds.sourceKind(if (ctx) AgentKinds.SOURCE_CTX else AgentKinds.SOURCE_AGENT, agentKind))
    return MentionTarget(token, label, AgentKinds.label(kind), kind, sid = sid)
}
