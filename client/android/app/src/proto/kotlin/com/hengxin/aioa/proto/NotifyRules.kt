package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 提醒菜单的文案 (#259): 三态照 docs/api/chat.md "提醒", 外加 "跟随上一级" (发 mode: null)
const val NOTIFY_INHERIT_LABEL = "跟随上一级"
const val USER_SID_PREFIX = "user:"
const val CTX_SID_PREFIX = "ctx:"
// 服务端自己发言的来源: system 与 system:*
const val SYSTEM_SID = "system"

fun notifyLabel(mode: NotifyMode): String = when (mode) {
    NotifyMode.ALL -> "全部提醒"
    NotifyMode.DEFAULT -> "默认"
    NotifyMode.MUTE -> "免打扰"
}

fun notifyHint(mode: NotifyMode): String = when (mode) {
    NotifyMode.ALL -> "每条消息都提醒"
    NotifyMode.DEFAULT -> "只提醒 @我 与自己的 Agent"
    NotifyMode.MUTE -> "只提醒 @我 与 @全体"
}

/**
 * 本机的提醒判定输入 (#259): 界面进程按 ProjectsView, 群资料与设置拼好, 写成文件给 :link 进程响铃用, 界面的角标也用它。
 * modes 是群 channel 与 d:<域> 的设置, domains 是群 -> 域, outside 是在项目里但我未加入的群。
 */
data class NotifyRules(
    val uid: String? = null,
    val agents: Set<String> = emptySet(),
    val all: Boolean = false,
    val modes: Map<String, NotifyMode> = emptyMap(),
    val domains: Map<String, String> = emptyMap(),
    val outside: Set<String> = emptySet(),
) {
    /** 本群生效的模式: 群 > 域 > 全局。 */
    fun mode(channel: String): NotifyMode = effectiveNotify(modes[channel], domains[channel]?.let { modes[domainTarget(it)] }, all)

    /** 本群没设时跟的上一级: 域 > 全局。 */
    fun inherited(channel: String): NotifyMode = effectiveNotify(null, domains[channel]?.let { modes[domainTarget(it)] }, all)

    /** 域没设时跟的全局。 */
    val global: NotifyMode get() = effectiveNotify(null, null, all)

    /** 同 ProjectsView.notifies: 没有群照推, 未加入的项目里不推, 推送源按 pushNotifies, 其余按 notifyOf。 */
    fun notifies(channel: String?, by: String?, src: String?, mentions: List<String>, chatSource: Boolean = true, priority: String? = null, remind: Boolean = false): Boolean {
        if (channel == null) return true
        if (channel in outside) return false
        if (!chatSource) return pushNotifies(PushNotifyMsg(channel, domains[channel], priority, remind), NotifyPrefs(all, modes))
        val msg = NotifyMsg(channel, domains[channel], by, src, mentions)
        return notifyOf(msg, NotifyMe(uid.orEmpty(), agents), NotifyPrefs(all, modes))
    }

    /** 本机库里的一条 (没存来源类型与优先级): 系统发送者当推送源的普通消息, 其余当人与 Agent 说的话; 宁可少算不多响。 */
    fun notifiesStored(channel: String, sid: String?, mentions: List<String>): Boolean =
        notifies(channel, null, sid, mentions, chatSource = sid != null && !sid.startsWith(SYSTEM_SID))

    fun encode(): JSONObject = JSONObject()
        .put(K_UID, uid ?: JSONObject.NULL)
        .put(K_AGENTS, JSONArray(agents.toList()))
        .put(K_ALL, all)
        .put(K_MODES, JSONObject(modes.mapValues { it.value.wire }))
        .put(K_DOMAINS, JSONObject(domains))
        .put(K_OUTSIDE, JSONArray(outside.toList()))

    companion object {
        private const val K_UID = "uid"
        private const val K_AGENTS = "agents"
        private const val K_ALL = "all"
        private const val K_MODES = "modes"
        private const val K_DOMAINS = "domains"
        private const val K_OUTSIDE = "outside"

        /** chatModes 为各群 ChatMeta.notify, agents 为我的 Agent 来源 id。 */
        fun of(view: ProjectsView, chatModes: Map<String, NotifyMode>, all: Boolean, uid: String?, agents: Set<String>): NotifyRules {
            val places = view.projects.filter { it.id != DM_PROJECT_ID }.flatMap { p -> p.chats.map { p to it } }
            return NotifyRules(
                uid, agents, all,
                view.prefs(chatModes, all).modes,
                places.mapNotNull { (_, c) -> c.domain?.let { c.channel to it } }.toMap(),
                places.filter { (p, _) -> !p.joined }.map { it.second.channel }.toSet(),
            )
        }

        fun decode(o: JSONObject): NotifyRules {
            val modes = o.optJSONObject(K_MODES)
            val domains = o.optJSONObject(K_DOMAINS)
            return NotifyRules(
                if (o.isNull(K_UID)) null else o.optString(K_UID).ifEmpty { null },
                strings(o.optJSONArray(K_AGENTS)).toSet(),
                o.optBoolean(K_ALL),
                modes?.keys()?.asSequence()?.mapNotNull { k -> wireOf<NotifyMode>(modes.optString(k))?.let { k to it } }?.toMap().orEmpty(),
                domains?.keys()?.asSequence()?.associateWith { domains.optString(it) }?.filterValues { it.isNotEmpty() }.orEmpty(),
                strings(o.optJSONArray(K_OUTSIDE)).toSet(),
            )
        }

        private fun strings(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).map { a!!.optString(it) }.filter { it.isNotEmpty() }
    }
}

/** 一组群都在同一个项目域里时给出那个域 (列表里的域行据此设域提醒), 否则 null。 */
fun ProjectsView.sharedDomain(channels: Collection<String>): DomainView? {
    val ids = channels.map { domainOf(it) }.distinct()
    val id = ids.singleOrNull() ?: return null
    return projects.firstNotNullOfOrNull { p -> p.domains.firstOrNull { it.id == id } }
}

/** 能设提醒: 群在项目里要已加入 (单聊与视图里还没有的群收得到就能设), 域要是所在项目的成员; 否则服务端 403, 不显示菜单。 */
fun ProjectsView.canNotifyChat(channel: String): Boolean = notifyMember(channel)

fun ProjectsView.canNotifyDomain(domain: String): Boolean = projects.any { p -> p.joined && p.domains.any { it.id == domain } }

/** PUT /me/notify 的请求体: target 为群 channel 或 d:<域>, mode 为 null 时删掉这一层。 */
fun notifyPutBody(target: String, mode: NotifyMode?): JSONObject = JSONObject().put("target", target).put("mode", mode?.wire ?: JSONObject.NULL)

/**
 * 引用即 @ (#259): 回复一条消息时 @ 它的发送者; 自己的不带。
 * 真人发 uid, 外接机器人发 ctx:<id> (这样回复它会触发, 见 docs/api/ctx.md 第 5 节), 群 Agent 用 agentToken (agent:<keyId>)。
 */
fun quoteMention(sid: String?, me: String?, mine: Boolean, agentToken: String?): String? = when {
    mine || sid == null -> null
    sid.startsWith(USER_SID_PREFIX) -> sid.removePrefix(USER_SID_PREFIX).takeIf { it.isNotEmpty() && it != me }
    sid.startsWith(CTX_SID_PREFIX) -> sid
    else -> agentToken
}
