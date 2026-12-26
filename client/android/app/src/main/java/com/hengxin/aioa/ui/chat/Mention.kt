package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.MentionKind
import com.hengxin.aioa.proto.Mentions

/** @ 选择里的一项: token 是发给服务端的记号 (uid / agent:<keyId> / ctx:<id> / all), label 是插进输入框的名字, kind 决定分在哪一组。 */
data class MentionTarget(val token: String, val label: String, val sub: String, val kind: MentionKind = MentionKind.Member, val sid: String? = null, val avatar: String? = null, val face: com.hengxin.aioa.proto.AgentFace? = null) {
    val agent: Boolean get() = kind != MentionKind.All && kind != MentionKind.Member
}

/** @ 的纯运算: 候选列表, 输入框里的查询词, 发送时还留着的记号。 */
object MentionOps {
    const val ALL_LABEL = "全体成员"
    // "@" 要在开头或空白后, 免得输邮箱也弹
    private val QUERY = Regex("(?:^|[^A-Za-z0-9._%+-])[@＠]([^\\s@＠]{0,20})$")

    /** 先全体, 再 Agent, 再真人; 单聊没有全体与 Agent (#133), 自己不在里面。 */
    fun candidates(meta: ChatMeta?, members: List<RoomMember>, me: String?, polls: List<com.hengxin.aioa.proto.CtxPollAgent> = emptyList()): List<MentionTarget> {
        val dm = meta?.isDm == true
        val all = if (dm || meta == null || !meta.shared) emptyList() else listOf(MentionTarget(Mentions.ALL, ALL_LABEL, "${meta.members} 人", MentionKind.All, avatar = meta.avatar))
        // 群主有 meta.agents (带 keyId); 成员只有只读名单 polls (#601), 用 agentsrc:<sourceId>, 服务端换成 keyId (#1382)
        val owned = meta?.agents.orEmpty()
        val agents = if (dm) emptyList() else if (owned.isNotEmpty()) owned.map(::agentTarget) else polls.map(::pollTarget)
        val people = members.filter { it.id != me }.map { MentionTarget(it.id, it.display.ifEmpty { it.name }, roleLabel(it.role), sid = USER_PREFIX + it.id, avatar = it.avatar) }
        return all + agents + people
    }

    /** 云 Agent 的显示名: 主人起的别名 > 群资料里的名字 > keyId。 */
    fun agentName(a: ChatAgent): String = Senders.aliasOf(a.sourceId) ?: a.name.ifEmpty { a.keyId }

    fun pollTarget(p: com.hengxin.aioa.proto.CtxPollAgent): MentionTarget =
        MentionTarget(Mentions.agentSource(p.sourceId), Senders.aliasOf(p.sourceId) ?: p.name, AgentKinds.pollSub(p.taskTitle != null), MentionKind.Cloud, sid = p.sourceId, face = p.face)

    fun agentTarget(a: ChatAgent): MentionTarget = MentionTarget(Mentions.agent(a.keyId), agentName(a), AgentKinds.pollSub(AgentKinds.pollRelays(a.target)), MentionKind.Cloud, sid = a.sourceId)

    // 带空格的查询 (#661): 有候选名以它开头才算, 手打 "@Hark 2" 不在空格处收起
    private val SPACED = Regex("(?:^|[^A-Za-z0-9._%+-])[@＠]([^\\n@＠]{1,40})$")

    /** 光标前的 "@xx" 里的 xx; 没在输 @ 时为 null。names 是候选名, 有以它开头的时 xx 可以带空格。 */
    fun query(beforeCursor: String, names: List<String> = emptyList()): String? {
        QUERY.find(beforeCursor)?.let { return it.groupValues[1] }
        val q = SPACED.find(beforeCursor)?.groupValues?.get(1) ?: return null
        return q.takeIf { names.any { n -> n.length > q.length && n.startsWith(q, ignoreCase = true) } }
    }

    /** 输入框里的 @ 实体 (#661, 同 Web quote-mention.ts): 选过的与手打对上候选名的 "@名字"。 */
    fun tags(text: String, picked: List<MentionTarget>, candidates: List<MentionTarget>): List<String> {
        val all = (picked + candidates).map { "@${it.label}" }.distinct()
        return com.hengxin.aioa.kit.mentionRanges(text, all).map { text.substring(it.first, it.last + 1) }.distinct()
    }

    /** 手打的 @名字 对上的候选 (含空格的名字), 发送时当作选过。 */
    fun typed(text: String, candidates: List<MentionTarget>): List<MentionTarget> {
        val hit = com.hengxin.aioa.kit.mentionRanges(text, candidates.map { "@${it.label}" }).map { text.substring(it.first + 1, it.last + 1) }.toSet()
        return candidates.filter { it.label in hit }.distinctBy { it.token }
    }

    /** 整段删 (#661): 上一版到这一版只删了一个字, 且删在某个实体里或紧跟实体的空格上, 就把整个实体 (连同后面那个空格) 删掉; 不是返回 null。 */
    fun dropTag(prev: String, next: String, tags: List<String>): String? {
        if (next.length != prev.length - 1) return null
        val at = prev.indices.firstOrNull { it >= next.length || prev[it] != next[it] } ?: return null
        if (prev.removeRange(at, at + 1) != next) return null
        val r = com.hengxin.aioa.kit.mentionRanges(prev, tags).firstOrNull { at in it || (at == it.last + 1 && prev[at] == ' ') } ?: return null
        val end = if (r.last + 1 < prev.length && prev[r.last + 1] == ' ') r.last + 2 else r.last + 1
        return prev.removeRange(r.first, end)
    }

    fun filter(list: List<MentionTarget>, q: String): List<MentionTarget> =
        if (q.isEmpty()) list else list.filter { it.label.contains(q, ignoreCase = true) }

    /** 发送时: 选过且 "@名字" 还在正文里的才算。 */
    fun tokens(text: String, picked: List<MentionTarget>): List<String> {
        val present = com.hengxin.aioa.kit.mentionRanges(text, picked.map { "@${it.label}" }).map { text.substring(it.first + 1, it.last + 1) }.toSet()
        return picked.filter { it.label in present }.map { it.token }.distinct()
    }

    /** 一条消息里要整段高亮的名字 (#661): 按它的 mentions 对上候选名 (含带空格的), 再加全体; 没有 mentions 或一个都对不上时按全部候选名。 */
    fun namesOf(mentions: List<String>, candidates: List<MentionTarget>, all: List<String>): List<String> {
        val hit = candidates.filter { it.token in mentions }.map { it.label } + if (Mentions.ALL in mentions) listOf(ALL_LABEL) else emptyList()
        return if (hit.isEmpty()) all else hit.filter { it.isNotBlank() }.distinct().sortedByDescending { it.length }
    }

    /**
     * 气泡里 i 处的 "@名字" 有多长 (含 @, 0 = 不是): 全角 ＠ 同 @, 名字不分大小写, 紧跟的同名序号 "#2" (1 到 3 位) 算名字的一部分,
     * 英文名后面还接着英文字母数字是另一个词; 同服务端 textMentions 与 Web MessageText (#1781)。names 长的在前。
     */
    fun matchAt(src: String, i: Int, names: List<String>): Int {
        if (i >= src.length || (src[i] != '@' && src[i] != '＠')) return 0
        for (n in names) {
            if (n.isEmpty() || !src.regionMatches(i + 1, n, 0, n.length, ignoreCase = true)) continue
            var end = i + 1 + n.length
            val seq = SEQ_SUFFIX.find(src.substring(end))
            if (seq != null) end += seq.value.length
            if (end < src.length && isWord(n.last()) && isWord(src[end])) continue
            return end - i
        }
        return 0
    }

    private val SEQ_SUFFIX = Regex("^#\\d{1,3}(?!\\d)")
    private fun isWord(c: Char) = c == '_' || c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9'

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

/** 引用即补充 (#861, 同 Web quote-chain.ts): 沿引用链找桥接 Agent (MsgConv.chainAgent), 候选里有就用候选, 否则按它发过的消息上的名字; 没有给 null。 */
fun quoteChainTarget(msgs: List<com.hengxin.aioa.proto.ServerFrame.Msg>, seq: Long, bots: List<com.hengxin.aioa.proto.CtxChatBot>): MentionTarget? {
    val bySeq = msgs.associateBy { it.seq }
    val via = com.hengxin.aioa.proto.MsgConv.chainAgent(seq, { s -> bySeq[s]?.takeIf { it.deleted == null }?.let { com.hengxin.aioa.proto.ChainMsg(it.sid ?: it.src, it.mentions, it.reply?.seq) } }) ?: return null
    com.hengxin.aioa.ui.ctx.botTargets(bots).firstOrNull { it.token == via }?.let { return it }
    val said = msgs.lastOrNull { it.sid == via } ?: return null
    return quoteTarget(via, Names.of(said), via, said.agentKind)
}
