package com.hengxin.aioa.ui.ctx

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.AgentConnect
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.ConnectWorkspace
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxFilter
import com.hengxin.aioa.proto.CtxMention
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxGrantIssued
import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.proto.CtxInstance
import com.hengxin.aioa.proto.CtxJson
import com.hengxin.aioa.proto.CtxKeys
import com.hengxin.aioa.proto.CtxRoomBots
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val API = ApiPaths.API_V1
private const val HTTP_CONFLICT = 409
private const val GET = "GET"
private const val DELETE = "DELETE"
private const val SEG_SETTINGS = "settings"
private const val SEG_WORKSPACE = "workspace"

/** 设置页的外接令牌与过滤器接口 (账号登录态, 主人与子号各管各的); 明文令牌只在 issue 的返回里, 不落盘不打日志。 */
class CtxApi(private val context: Context) {
    private suspend fun call(method: String, segs: List<String>, body: org.json.JSONObject? = null, query: Map<String, String> = emptyMap()): ApiReply =
        withContext(Dispatchers.IO) { Api.call(context, method, listOf(API) + segs, body, query) }

    private fun <T> ApiReply.toResult(conflict: String? = null, read: (org.json.JSONObject) -> T): Result<T> = when {
        error == null -> runCatching { read(body ?: org.json.JSONObject()) }
        // 群里重名 (#586) 照服务端原话, 接入页据此在名称框下提示
        code == HTTP_CONFLICT && conflict != null && error != AgentConnect.NAME_TAKEN -> Result.failure(IllegalStateException(conflict))
        else -> Result.failure(IllegalStateException(error))
    }

    /** 自己发的一条里 @ 到的外接 Agent 各自送没送到 (#661, GET chats/{ch}/mentions/{seq}), 只给发消息的人。 */
    suspend fun mentionStatus(channel: String, seq: Long): Result<List<com.hengxin.aioa.proto.MentionDelivery>> =
        call(GET, listOf(Ctx.SEG_CHATS, channel, com.hengxin.aioa.proto.MentionDeliveries.SEG, seq.toString())).toResult { com.hengxin.aioa.proto.MentionDeliveries.parse(it) }

    /** 一次问多条自己发的 @ (#1578, GET chats/{ch}/mentions?seqs=...): 按 seq 给, 问不到的不给。 */
    suspend fun mentionStatuses(channel: String, seqs: List<Long>): Result<Map<Long, List<com.hengxin.aioa.proto.MentionDelivery>>> =
        call(GET, listOf(Ctx.SEG_CHATS, channel, com.hengxin.aioa.proto.MentionDeliveries.SEG), query = mapOf(com.hengxin.aioa.proto.MentionDeliveries.SEQS to seqs.joinToString(","))).toResult { com.hengxin.aioa.proto.MentionDeliveries.parseAt(it) }

    suspend fun grants(): Result<List<CtxGrant>> = call(GET, listOf(Ctx.SEG_GRANTS)).toResult { CtxJson.grants(it) }

    suspend fun issue(req: CtxGrantCreate): Result<CtxGrantIssued> {
        val r = call("POST", listOf(Ctx.SEG_GRANTS), CtxJson.createJson(req))
        // 接工作区时 502 (hxoad 没连上) / 409 (映射没了) 换成说清出路的一句, 不再把 409 当成重名 (#612 P8)
        val ws = r.error?.takeIf { req.workspace && it != AgentConnect.NAME_TAKEN }?.let { ConnectWs.issueError(r.code, r.apiCode, it) }
        return if (ws != null) Result.failure(IllegalStateException(ws)) else r.toResult(NAME_TAKEN) { CtxJson.issued(it) ?: error(BAD_REPLY) }
    }

    /** 群的工作区映射 (#612 P8): 读不到 (没装 hxoa 插件, 无权) 按没有。 */
    suspend fun workspace(channel: String): ConnectWorkspace {
        val b = call(GET, listOf(Ctx.SEG_CHATS, channel, SEG_WORKSPACE)).takeIf { it.error == null }?.body ?: return ConnectWorkspace.NONE
        val st = b.optJSONObject("status")
        return when {
            b.optJSONObject("mapping") == null -> ConnectWorkspace.NONE
            st?.optBoolean("online") == true -> ConnectWorkspace.ONLINE
            else -> ConnectWorkspace.OFFLINE
        }
    }

    suspend fun patchMention(id: String, m: CtxMention): Result<CtxGrant> =
        call("PATCH", listOf(Ctx.SEG_GRANTS, id), CtxJson.patchJson(m)).toResult { b -> b.optJSONObject("grant")?.let(CtxJson::grant) ?: error(BAD_REPLY) }

    /** 群资料管理弹层 (#641): 回复归档到群开关。 */
    suspend fun patchBot(id: String, archive: Boolean): Result<CtxGrant> =
        patchGrant(id, org.json.JSONObject().put("archive", archive))

    /** 群资料管理弹层 (#710): 回复按信息流展示开关。 */
    suspend fun patchBotFeed(id: String, feed: Boolean): Result<CtxGrant> =
        patchGrant(id, org.json.JSONObject().put("feed", feed))

    /** 群资料管理弹层 (#641): 接的账号; target 为 null 表示改回自动 (同名匹配), 请求体显式写 null。 */
    suspend fun patchBot(id: String, target: CtxGrantTarget?): Result<CtxGrant> =
        patchGrant(id, org.json.JSONObject().put("target", target?.let(CtxJson::targetJson) ?: org.json.JSONObject.NULL))

    /** 接入人换头像 (#711): id 先经 Avatars.upload 拿到, null 去掉回到产品品牌。 */
    suspend fun patchAvatar(id: String, avatar: String?): Result<CtxGrant> =
        patchGrant(id, org.json.JSONObject().put("avatar", avatar ?: org.json.JSONObject.NULL))

    /** 创建者改接入 Agent 的名字 (#757, 切点 agent.grant.profile): 重名 409 照服务端原话 (群里已有同名的 Agent)。 */
    suspend fun patchName(id: String, name: String): Result<CtxGrant> =
        patchGrant(id, org.json.JSONObject().put("name", name))

    /** 在线改权限 (#882): 只有颁发人, 不换密钥; 400 时 Result 带服务端原因 (不在种类允许集, 被切点收窄)。 */
    suspend fun patchPerms(id: String, perms: List<com.hengxin.aioa.proto.CtxPerm>): Result<CtxGrant> =
        patchGrant(id, org.json.JSONObject().put("perms", org.json.JSONArray(perms.map { it.wire })))

    /** 桥接 Agent 重置 (#811): 同一网关账号新开对话重发接入语, 回新的授权 (对话换了)。 */
    suspend fun reset(id: String): Result<CtxGrant> =
        call("POST", listOf(Ctx.SEG_GRANTS, id, "reset"), org.json.JSONObject()).toResult { b -> b.optJSONObject("grant")?.let(CtxJson::grant) ?: error(BAD_REPLY) }

    /** 无损替换 (#2153, 同协议 PATH_CTX_GRANT_REPLACE): start / tick / undo / finish; 回替换进度, 没有时为空。 */
    suspend fun replaceBot(id: String, req: com.hengxin.aioa.proto.ReplaceReq): Result<com.hengxin.aioa.proto.CtxReplace?> =
        call("POST", listOf(Ctx.SEG_GRANTS, id, "replace"), req.toJson()).toResult { b -> com.hengxin.aioa.proto.AgentReplaces.parse(b.optJSONObject("replace")) }

    /** 取消重开 (#1821): 收回旧令牌, 同一网关 Agent 按原范围 / 名字带工作区重新接; 议题开着, 群里待命都行。回新令牌与带没带上工作区。 */
    suspend fun reconnect(id: String): Result<Pair<CtxGrant, Boolean>> =
        call("POST", listOf(Ctx.SEG_GRANTS, id, "reconnect"), org.json.JSONObject()).toResult { b -> (b.optJSONObject("grant")?.let(CtxJson::grant) ?: error(BAD_REPLY)) to b.optBoolean("workspace") }

    /** 结议题时议题里的 Agent (#881): action 是 room (回到群里) 或 revoke (一起删除)。 */
    /** 一键重接 (#2415, 同协议 PATH_CTX_GRANT_RELINK): 服务端按重置接入的路重接, 成了自动重投这条 @。 */
    suspend fun relink(id: String, channel: String, seq: Long): Result<Unit> =
        call("POST", listOf(Ctx.SEG_GRANTS, id, "relink"), org.json.JSONObject().put("channel", channel).put("seq", seq)).toResult { }

    /** 未归类挂到议题 (#2594, 同协议 PATH_CTX_GRANT_ATTACH): 把这把整群派活令牌收进本群进行中的议题。 */
    suspend fun attach(id: String, topic: Long): Result<Unit> =
        call("POST", listOf(Ctx.SEG_GRANTS, id, "attach"), org.json.JSONObject().put("topic", topic)).toResult { }

    /** 急停拦下的重发 (#2605, 同协议 PATH_CTX_GRANT_RESEND): 急停还开着 409; 否则服务端重走转发切点, 新状态随 mention_status 帧回来。 */
    suspend fun resend(id: String, channel: String, seq: Long): Result<Unit> =
        call("POST", listOf(Ctx.SEG_GRANTS, id, "resend"), org.json.JSONObject().put("channel", channel).put("seq", seq)).toResult { }

    suspend fun release(id: String, action: String): Result<Unit> =
        call("POST", listOf(Ctx.SEG_GRANTS, id, "release"), org.json.JSONObject().put("action", action)).toResult { }

    private suspend fun patchGrant(id: String, body: org.json.JSONObject): Result<CtxGrant> =
        call("PATCH", listOf(Ctx.SEG_GRANTS, id), body).toResult { b -> b.optJSONObject("grant")?.let(CtxJson::grant) ?: error(BAD_REPLY) }

    /** 本群在读的外接机器人 (所有人颁发的, 服务端已按可见与群开关筛过)。 */
    suspend fun bots(channel: String): Result<List<CtxChatBot>> = room(channel).map { it.bots }

    /** 同上, 带单独展示的产品 (接入弹窗与群资料的头像用)。 */
    suspend fun room(channel: String): Result<CtxRoomBots> = call(GET, listOf(Ctx.SEG_CHATS, channel, Ctx.SEG_CHAT_CTX)).toResult { roomOf(it) }

    suspend fun revoke(id: String): Result<Unit> = call(DELETE, listOf(Ctx.SEG_GRANTS, id)).toResult { }

    suspend fun filters(): Result<List<CtxFilter>> = call(GET, listOf(Ctx.SEG_FILTERS)).toResult { CtxJson.filters(it) }

    suspend fun saveFilter(f: CtxFilter): Result<CtxFilter> =
        call("PUT", listOf(Ctx.SEG_FILTERS, f.id), CtxJson.filterJson(f)).toResult { b -> b.optJSONObject("filter")?.let { CtxJson.filter(it) } ?: f }

    suspend fun deleteFilter(id: String): Result<Unit> = call(DELETE, listOf(Ctx.SEG_FILTERS, id)).toResult(FILTER_IN_USE) { }

    /** 实例设置 (只有主人能读写 /settings): 名字前缀与默认有效期。 */
    suspend fun instance(): Result<CtxInstance> = call(GET, listOf(SEG_SETTINGS)).toResult { b ->
        val s = b.optJSONObject(SEG_SETTINGS)
        CtxInstance.of(s?.opt(CtxKeys.SETTING_ISSUER_PREFIX), s?.opt(CtxKeys.SETTING_TTL))
    }

    /** 只改一个键, 别的设置不动 (服务端逐键合并)。 */
    suspend fun patchInstance(key: String, value: Any): Result<Unit> =
        call("PATCH", listOf(SEG_SETTINGS), org.json.JSONObject().put(key, value)).toResult { }

    companion object {
        /** GET chats/{群}/ctx 与 ctx_bots 帧 (#1913) 同一份在读。 */
        fun roomOf(it: org.json.JSONObject): CtxRoomBots =
            CtxRoomBots(CtxJson.bots(it), CtxJson.featured(it), CtxJson.polls(it), com.hengxin.aioa.proto.ConnectTemplates.parse(it.optJSONArray("templates")), it.optString("templatesError").ifEmpty { null })

        const val NAME_TAKEN = "这个名字已有令牌在用, 换一个"
        const val FILTER_IN_USE = "还有令牌引用这个过滤器, 先吊销它们或改用别的过滤器"
        private const val BAD_REPLY = "服务端回复不完整"
    }
}

/** 我颁发的令牌: 设置页与 "我" 根页的计数共用; 按账号记, 换号后重拉。 */
object CtxGrants {
    var mine by mutableStateOf<List<CtxGrant>?>(null)
        private set
    private var owner: String? = null

    fun set(list: List<CtxGrant>) {
        owner = Me.uid
        mine = list
    }

    suspend fun ensure(context: Context) {
        if (owner == Me.uid && mine != null) return
        if (owner != Me.uid) mine = null
        CtxApi(context.applicationContext).grants().onSuccess { set(it) }
    }
}

/** 服务端推的本群在读 (ctx_bots 帧, #1913): 按群记最新一份与序号, 群资料在读区据此就地换, 不再整份重读。 */
object CtxBotsPush {
    private val rooms = HashMap<String, CtxRoomBots>()
    private val versions = androidx.compose.runtime.mutableStateMapOf<String, Int>()

    fun put(channel: String, view: org.json.JSONObject) {
        if (channel.isEmpty()) return
        rooms[channel] = CtxApi.roomOf(view)
        versions[channel] = (versions[channel] ?: 0) + 1
    }

    /** 这个群收到第几份推送 (Compose 里读会随推送重组); 没收到过为 0。 */
    fun versionOf(channel: String): Int = versions[channel] ?: 0

    fun of(channel: String): CtxRoomBots? = rooms[channel]
}
