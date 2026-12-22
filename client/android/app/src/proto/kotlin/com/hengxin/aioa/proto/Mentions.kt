package com.hengxin.aioa.proto

import org.json.JSONObject

/** @ 提醒 (#131) 的记号: 真人写 uid, Agent 写 agent:<keyId>, 全体写 all。纯数据, :link 进程也用。 */
object Mentions {
    const val ALL = "all"
    const val AGENT_PREFIX = "agent:"

    fun agent(keyId: String) = AGENT_PREFIX + keyId

    fun hits(mentions: List<String>, uid: String?): Boolean = ALL in mentions || (uid != null && uid in mentions)
}

// @ 投递状态 (#661, 切点 agent.mention.status): GET /chats/{ch}/mentions/{seq} 的解码与文字, 照协议 ctx.ts 的 MentionDelivery / mentionStatusLine 移植 (MentionDeliveryTest 逐字核对)
enum class MentionState(val wire: String, val label: String) {
    DELIVERED("delivered", "已送达"),
    WAITING("waiting", "等它来取"),
    FORWARDED("forwarded", "已转发"),
    REPLIED("replied", "已回复"),
    FAILED("failed", "送达失败"),
}

data class MentionDelivery(val id: String, val name: String, val state: MentionState, val reason: String? = null) {
    /** 同协议 mentionName (#671): 令牌结束后服务端给空, 或老服务端给回令牌 id 时显示 "已结束的 Agent"。 */
    val shown: String get() = if (name.isEmpty() || "ctx:$name" == id) ENDED_NAME else name

    companion object {
        /** 同协议 MENTION_ENDED_NAME (#671)。 */
        const val ENDED_NAME = "已结束的 Agent"
    }
    /** 同协议 mentionStatusLine: 失败带原因, 其余只写状态。 */
    val line: String get() = if (reason != null && state == MentionState.FAILED) "${state.label}: $reason" else state.label
}

/** 群成员栏里 Agent 的状态 (#661, 同 Web RailAgents): 没接入 > 工作中 (同协议 CTX_WORK_LABEL, #681) > 在线 > 离线。 */
enum class RailState(val label: String) { NOT_JOINED("未接入"), BUSY(CtxWork.LABEL.getValue(CtxWork.WORKING)), ONLINE(GatewayOnline.LABEL.getValue(GatewayOnline.STANDBY)), OFFLINE(GatewayOnline.LABEL.getValue(GatewayOnline.OFFLINE)) }

object MentionDeliveries {
    const val SEG = "mentions"
    // 等它来取时隔多久再问一次, 最多问几次 (同 Web MentionDelivery.tsx)
    const val POLL_MS = 4000L
    const val POLL_MAX = 8
    const val CTX_PREFIX = "ctx:"
    const val OPEN_FULL = "打开完整对话"
    // 临时对话没嵌对话时的一句说明, 同协议 AGENT_CHAT_NOTE / agentChatNote: 送达失败时不写 (空串), 先照失败原因处理
    const val NO_GROUP_AT = "它不收群里的 @, 只接接入它的人在对话里说的需求。"
    const val GATEWAY_CHAT = "群里 @ 它的消息经网关以接入它的人的身份转给它, 回复发回本群; 能 @ 它的群成员可在回合卡的执行记录里看网关里这个对话的完整记录。"
    const val GROUP_CHAT = "它在群里回复, 没有单独的对话。"
    const val ASK_IN_GROUP = "在群里 @ 它说事。"
    // 定时巡群接了网关账号 (#754, 同协议 pollTaskChat / pollChatNote): @ 转进它建定时任务的对话, 对话名同提示词 "关于<title>的任务"
    fun taskChat(title: String): String = "「关于${title}的任务」"
    fun pollNote(title: String, delivered: Boolean): String =
        if (delivered) "已转进它的${taskChat(title)}对话, 它会在群里回复。" else "群里 @ 它的消息会马上转进它的${taskChat(title)}对话, 它在群里回复。"

    /** canMention 为 null: 不是外接令牌 (定时巡群), 当收 @ 算。 */
    fun note(canMention: Boolean?, target: Boolean, failed: Boolean): String =
        if (failed) "" else if (target) GATEWAY_CHAT else if (canMention == false) NO_GROUP_AT else GROUP_CHAT + ASK_IN_GROUP

    // 同协议 MENTION_ECHO / mentionEcho: 从投递状态打开时回显被点的那条群消息
    const val ECHO = "你在群里 @ 它说的"
    const val ECHO_MAX = 80

    fun echo(text: String): String {
        val t = text.replace(Regex("\\s+"), " ").trim()
        return "$ECHO: " + if (t.length > ECHO_MAX) t.take(ECHO_MAX) + "…" else t
    }

    /** 临时对话次行: 种类与谁接入, 嵌了对话再写网关账号 (同 Web AgentChat 的 description)。 */
    fun sub(base: String, account: String?, title: String): String = base + (account?.takeIf { it != title }?.let { " · 网关账号 $it" } ?: "")

    fun parse(o: JSONObject): List<MentionDelivery> {
        val a = o.optJSONArray("items") ?: return emptyList()
        return (0 until a.length()).mapNotNull { i ->
            val x = a.optJSONObject(i) ?: return@mapNotNull null
            val state = MentionState.entries.firstOrNull { it.wire == x.optString("state") } ?: return@mapNotNull null
            val id = x.optString("id").ifEmpty { return@mapNotNull null }
            MentionDelivery(id, x.optString("name").ifEmpty { id }, state, x.optString("reason").ifEmpty { null })
        }
    }

    /** 消息上 @ 到的外接 Agent (ctx:<id>) 与定时巡群 (agent:<keyId>, #752); 自己发的有这些才查投递状态。 */
    fun tracked(mentions: List<String>): List<String> = mentions.filter { it.startsWith(CTX_PREFIX) || it.startsWith(Mentions.AGENT_PREFIX) }

    /** 还有会变的 (等它来取 / 已转发, 同协议 mentionPending), 且没问满次数时再问。 */
    fun again(items: List<MentionDelivery>, asked: Int): Boolean = asked < POLL_MAX && items.any { it.state == MentionState.WAITING || it.state == MentionState.FORWARDED }

    /** 成员栏的状态 (#861): 判定是 GatewayOnline (同协议 ctxOnlineOf), 这里只换成枚举。 */
    fun rail(joined: Boolean, o: CtxOnline): RailState = when {
        !joined -> RailState.NOT_JOINED
        o.state == GatewayOnline.WORKING -> RailState.BUSY
        o.state == GatewayOnline.STANDBY -> RailState.ONLINE
        else -> RailState.OFFLINE
    }

    fun rail(joined: Boolean, busy: Boolean, online: Boolean): RailState = when {
        !joined -> RailState.NOT_JOINED
        busy -> RailState.BUSY
        online -> RailState.ONLINE
        else -> RailState.OFFLINE
    }
}
