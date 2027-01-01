package com.hengxin.aioa.proto

import org.json.JSONObject

/** @ 提醒 (#131) 的记号: 真人写 uid, Agent 写 agent:<keyId>, 全体写 all。纯数据, :link 进程也用。 */
object Mentions {
    const val ALL = "all"
    const val AGENT_PREFIX = "agent:"

    // 成员拿不到 keyId (#601), @ 群密钥 Agent 写 agentsrc:<sourceId>, 服务端按本群名单换成 agent:<keyId> 再存 (#1382, 同协议 MENTION_AGENT_SOURCE_PREFIX)
    const val AGENT_SOURCE_PREFIX = "agentsrc:"

    fun agent(keyId: String) = AGENT_PREFIX + keyId
    fun agentSource(sourceId: String) = AGENT_SOURCE_PREFIX + sourceId

    fun hits(mentions: List<String>, uid: String?): Boolean = ALL in mentions || (uid != null && uid in mentions)
}

// @ 投递状态 (#661, 切点 agent.mention.status): GET /chats/{ch}/mentions/{seq} 的解码与文字, 照协议 ctx.ts 的 MentionDelivery / mentionStatusLine 移植 (MentionDeliveryTest 逐字核对)
enum class MentionState(val wire: String, val label: String) {
    DELIVERED("delivered", "已送达"),
    WAITING("waiting", "等它来取"),
    FORWARDED("forwarded", "已转发"),
    REPLIED("replied", "已回复"),
    FAILED("failed", "送达失败"),
    // 急停 (dispatch.paused) 拦下没转 (#2577), 同协议 MENTION_STATE_LABEL.paused; 两端危险色
    PAUSED("paused", "已拦下 · 派活已暂停"),
}

// retry (#2415, 同协议): "relink" 是接入失效且自动重接没成, 这一行给 "重接" 按钮; "resend" (#2605) 是急停或预算拦下的, 给 "重发" 按钮 (急停还开着时禁用)
data class MentionDelivery(val id: String, val name: String, val state: MentionState, val reason: String? = null, val retry: String? = null) {
    /** 同协议 mentionName (#671): 令牌结束后服务端给空, 或老服务端给回令牌 id 时显示 "已结束的 Agent"。 */
    val shown: String get() = if (name.isEmpty() || "ctx:$name" == id) ENDED_NAME else name

    /** 能一键重接 (#2415): 失败且服务端给了 retry=relink。 */
    val relinkable: Boolean get() = state == MentionState.FAILED && retry == RELINK

    /** 能重发 (#2605): 服务端给了 retry=resend (急停拦下是 paused, 预算拦下是 failed)。 */
    val resendable: Boolean get() = retry == RESEND

    companion object {
        /** 同协议 MENTION_ENDED_NAME (#671)。 */
        const val ENDED_NAME = "已结束的 Agent"
        /** 同协议 MentionDelivery.retry 与 RELINK_ACTION (#2415)。 */
        const val RELINK = "relink"
        const val RELINK_ACTION = "重接"
        /** 同协议 MentionDelivery.retry, RESEND_ACTION, RESEND_PAUSED 与 PATH_CTX_GRANT_RESEND (#2605)。 */
        const val RESEND = "resend"
        const val RESEND_ACTION = "重发"
        const val RESEND_PAUSED = "暂停所有派活还开着, 关掉后再重发"
    }
    /** 同协议 mentionStatusLine: 失败带原因, 其余只写状态。 */
    val line: String get() = if (reason != null && state == MentionState.FAILED) "${state.label}: $reason" else state.label
}

/** 群成员栏里 Agent 的状态 (#661, 同 Web RailAgents): 没接入 > 工作中 (同协议 CTX_WORK_LABEL, #681) > 在线 > 离线。 */
enum class RailState(val label: String) { NOT_JOINED("未接入"), BUSY(CtxWork.LABEL.getValue(CtxWork.WORKING)), ONLINE(GatewayOnline.LABEL.getValue(GatewayOnline.STANDBY)), OFFLINE(GatewayOnline.LABEL.getValue(GatewayOnline.OFFLINE)), RELINK(GatewayOnline.LABEL.getValue(GatewayOnline.RELINK)) }

object MentionDeliveries {
    const val SEG = "mentions"
    const val CTX_PREFIX = "ctx:"
    const val OPEN_FULL = "打开完整对话"
    // 临时对话没嵌对话时的一句说明, 同协议 AGENT_CHAT_NOTE / agentChatNote: 送达失败时不写 (空串), 先照失败原因处理
    const val NO_GROUP_AT = "它不收群里的 @, 只接接入它的人在对话里说的需求。"
    const val GATEWAY_CHAT = "群里 @ 它的消息经网关以接入它的人的身份转给它, 回复续在本群它的那条消息里。"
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

    // 一次问多条 (#1578, 同协议 PATH_CHAT_MENTION_STATUSES): GET chats/{ch}/mentions?seqs=1,2,3, 回 { at: { "<seq>": [...] } }, 问不到的 seq 不给
    const val SEQS = "seqs"
    const val BATCH_MAX = 50

    fun parseAt(o: JSONObject): Map<Long, List<MentionDelivery>> {
        val at = o.optJSONObject("at") ?: return emptyMap()
        return at.keys().asSequence().mapNotNull { k -> k.toLongOrNull()?.let { seq -> seq to parse(JSONObject().put("items", at.optJSONArray(k))) } }.toMap()
    }

    fun parse(o: JSONObject): List<MentionDelivery> {
        val a = o.optJSONArray("items") ?: return emptyList()
        return (0 until a.length()).mapNotNull { i -> a.optJSONObject(i)?.let(::item) }
    }

    /** 一项投递状态; mention_status 帧 (#1169) 的 item 同形。 */
    fun item(x: JSONObject): MentionDelivery? {
        val state = MentionState.entries.firstOrNull { it.wire == x.optString("state") } ?: return null
        val id = x.optString("id").ifEmpty { return null }
        return MentionDelivery(id, x.optString("name").ifEmpty { id }, state, x.optString("reason").ifEmpty { null }, x.optString("retry").ifEmpty { null })
    }

    /** 消息上 @ 到的外接 Agent (ctx:<id>) 与定时巡群 (agent:<keyId>, #752); 自己发的有这些才查投递状态。 */
    fun tracked(mentions: List<String>): List<String> = mentions.filter { it.startsWith(CTX_PREFIX) || it.startsWith(Mentions.AGENT_PREFIX) }

    /** 还会变的 (等它来取 / 已转发, 同协议 mentionPending): 变了服务端推 mention_status (#1169), 端上不再定时问。 */
    fun pending(d: MentionDelivery): Boolean = d.state == MentionState.WAITING || d.state == MentionState.FORWARDED

    /** items 为 null 是还没读到; refetch 为要不要再取一次。 */
    data class Push(val items: List<MentionDelivery>?, val refetch: Boolean)

    /** 收到 mention_status (同 Web useMentionDeliveries): 本条的直接替换; 同一 Agent 更晚那条变了 (送达游标前移, 一回合一起落定) 而本条还在等, 重取一次。 */
    fun onPush(items: List<MentionDelivery>?, seq: Long, at: Long, item: MentionDelivery): Push {
        val had = items?.firstOrNull { it.id == item.id }
        val next = if (at == seq) items?.map { if (it.id == item.id) item else it } else items
        return Push(next, at > seq && had != null && pending(had))
    }

    /** 长连接重连后 (断线期间的帧收不到): 没读到过或还有在等的才补取一次。 */
    fun onReconnect(items: List<MentionDelivery>?): Boolean = items == null || items.any(::pending)

    /** 取的途中推来的更新盖在读到的上面 (读到的可能早于推送)。 */
    fun merge(read: List<MentionDelivery>, pushed: Map<String, MentionDelivery>): List<MentionDelivery> = read.map { pushed[it.id] ?: it }

    /** 成员栏的状态 (#861): 判定是 GatewayOnline (同协议 ctxOnlineOf), 这里只换成枚举。 */
    fun rail(joined: Boolean, o: CtxOnline): RailState = when {
        !joined -> RailState.NOT_JOINED
        o.state == GatewayOnline.WORKING -> RailState.BUSY
        o.state == GatewayOnline.STANDBY -> RailState.ONLINE
        o.state == GatewayOnline.RELINK -> RailState.RELINK
        else -> RailState.OFFLINE
    }

    fun rail(joined: Boolean, busy: Boolean, online: Boolean): RailState = when {
        !joined -> RailState.NOT_JOINED
        busy -> RailState.BUSY
        online -> RailState.ONLINE
        else -> RailState.OFFLINE
    }
}
