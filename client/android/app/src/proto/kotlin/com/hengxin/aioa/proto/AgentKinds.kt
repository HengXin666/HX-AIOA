package com.hengxin.aioa.proto

/** 群里 @ 候选的种类; 分组顺序即声明顺序。 */
enum class MentionKind { All, Cloud, Local, Member }

/**
 * Agent 的两种接入 (#399, 主人 2026-12-05 定名, 与 Web ui/chat/agent-kinds.ts 同词): 云 Agent 是 Agent 助理模式, 群主用群密钥接入 (长期 key, chat-agent/next);
 * 本地 Agent 是成员在自己电脑上跑的 Codex, Claude Code 等, 用自己颁发的外接令牌 (临时令牌, hxaioa ctx listen)。令牌页仍叫 "外接令牌"。
 */
object AgentKinds {
    const val CLOUD = "云 Agent"
    const val LOCAL = "本地 Agent"
    const val MEMBERS = "成员"
    const val CLOUD_NOTE = "群主接入"
    const val MY_LOCAL = "我的$LOCAL"

    /** @ 选择的组头: 全体不画组头 (空串)。 */
    fun label(kind: MentionKind): String = when (kind) {
        MentionKind.All -> ""
        MentionKind.Cloud -> CLOUD
        MentionKind.Local -> LOCAL
        MentionKind.Member -> MEMBERS
    }

    /** 按种类分组, 组内保持原顺序, 空组去掉。 */
    fun <T> groups(items: List<T>, kind: (T) -> MentionKind): List<Pair<MentionKind, List<T>>> =
        MentionKind.entries.map { k -> k to items.filter { kind(it) == k } }.filter { it.second.isNotEmpty() }

    /** 本地 Agent 那一行的备注: 组头已写种类, 只写谁颁发。 */
    fun issuedBy(issuer: String): String = "$issuer 颁发"

    /** 消息上的身份标: "本地 Agent · 小明的"; 令牌没了认不出颁发人时只写种类。 */
    fun localTag(owner: String?): String = owner?.let { "$LOCAL · ${it}的" } ?: LOCAL

    /** 群顶的一行: "小明的助手 (本地 Agent, 小明 颁发), 小红的 Codex (本地 Agent, 小红 颁发) 在读"; 没有就是 null。 */
    fun readersLine(bots: List<Pair<String, String>>): String? =
        bots.takeIf { it.isNotEmpty() }?.joinToString(", ") { (name, issuer) -> "$name ($LOCAL, ${issuedBy(issuer)})" }?.let { "$it 在读" }

    /** 群资料 "我的本地 Agent" 一行的说明 (同 Web myExtLine): 我颁发的在读这个群就列名字; bots 是 (显示名, 颁发者 uid)。 */
    fun myLine(bots: List<Pair<String, String>>, me: String?): String {
        val mine = bots.filter { me != null && it.second == me }.map { it.first }
        return if (mine.isNotEmpty()) "${mine.joinToString(", ")} 在读这个群" else "颁发外接令牌, 让 Codex, Claude Code 读这个群, 被 @ 时回帖"
    }
}
