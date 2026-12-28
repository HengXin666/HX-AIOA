package com.hengxin.aioa.ui.chat

import android.content.Context
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.RevealPlace
import com.hengxin.aioa.proto.SeenItem
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.Unread
import com.hengxin.aioa.proto.V1Decode
import com.hengxin.aioa.proto.toMsg

/** 云端消息: 本地翻到头后按 seq 向前要一页; 撤回 / 删除留墓碑。只能在后台线程调用。 */
class ChatHistory(private val context: Context) {

    /** 群 key 里 before 之前最近 limit 条群流 (升序, 不含议题内消息 #1326); 失败时返回空, 当作云端也没有更多。 */
    fun before(key: String, before: Long, limit: Int): List<ServerFrame.Msg> {
        val q = mapOf(QUERY_BEFORE to before.toString(), QUERY_LIMIT to limit.toString(), QUERY_STREAM to ON)
        val arr = Api.call(context, GET, listOf(Constants.CHATS_API, key, MESSAGES), query = q).body?.optJSONArray(MESSAGES) ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            runCatching { V1Decode.envelope(arr.getJSONObject(i)) }.getOrNull()?.takeIf { it.kind != Constants.KIND_METRIC }?.toMsg()
        }
    }

    /** read 之后, before 之前别人发的未撤回群流条数, 由服务端按它的已读位置数 (同 Web #445, 封顶 COUNT_MAX; 只数群流 #1326); 失败时 null。 */
    fun unreadBefore(key: String, before: Long, read: Long): Int? {
        val q = mapOf(QUERY_BEFORE to before.toString(), QUERY_LIMIT to "1", QUERY_UNREAD_AFTER to read.toString(), QUERY_STREAM to ON)
        val body = Api.call(context, GET, listOf(Constants.CHATS_API, key, MESSAGES), query = q).body ?: return null
        if (!body.has(UNREAD_BEFORE)) return null
        // 服务端数到这一页第一条之前为止, 这一条自己补上
        val edge = body.optJSONArray(MESSAGES)?.optJSONObject(0)?.let { runCatching { V1Decode.envelope(it).toMsg() }.getOrNull() }
        return body.optInt(UNREAD_BEFORE) + if (edge != null && Unread.isUnread(SeenItem(edge.seq, edge.mine, edge.deleted != null), read)) 1 else 0
    }

    /**
     * 原消息在哪 (#2126, GET /events/seq, 服务端按读权限过滤, 撤回删除的不回): 所在群与议题, 和它现在的 seq; 取不到为 null, 请求失败为 failure。
     * 带引用快照的 id (#2143): 卡落定, 回执并卡会同 id 换新 seq, 旧 seq 查不到时服务端按 id 给当前版。
     */
    fun probe(seq: Long, id: String? = null): Result<RevealHit?> {
        val q = if (id == null) mapOf(QUERY_SEQS to seq.toString()) else mapOf(QUERY_SEQS to seq.toString(), QUERY_ID to id)
        val r = Api.call(context, GET, listOf(EVENTS_SEQ), query = q)
        val arr = r.body?.optJSONArray(EVENTS) ?: return Result.failure(Exception(r.error ?: FAILED))
        val all = (0 until arr.length()).mapNotNull { i -> runCatching { V1Decode.envelope(arr.getJSONObject(i)).toMsg() }.getOrNull() }
        // 换过号的服务端按旧号给当前版 (seq 是新号), 没带 id 的定位 (待办来源, 知识库引用) 也认, 同 Web reveal.ts
        val m = all.firstOrNull { it.seq == seq } ?: all.firstOrNull { id == null || it.id == id }
        return Result.success(m?.let { RevealHit(RevealPlace(it.groupKey(), it.topic), it.seq) })
    }

    /** mode: recall (自己发的, 随时可撤) 或 delete; 成功返回墓碑。 */
    fun remove(seq: Long, mode: String): Result<ServerFrame.Msg> {
        val r = Api.call(context, DELETE, listOf(EVENTS_SEQ, seq.toString()), query = mapOf(QUERY_MODE to mode))
        val body = r.body ?: return Result.failure(Exception(r.error ?: "操作失败"))
        return runCatching { V1Decode.envelope(body).toMsg() }
    }

    private companion object {
        const val GET = "GET"
        const val DELETE = "DELETE"
        const val MESSAGES = "messages"
        const val EVENTS_SEQ = ApiPaths.PATH_EVENTS_BY_SEQS
        const val QUERY_BEFORE = "before"
        const val QUERY_LIMIT = "limit"
        const val QUERY_MODE = "mode"
        const val QUERY_SEQS = "seqs"
        const val QUERY_ID = "id"
        const val EVENTS = "events"
        const val FAILED = "请求失败"
        const val QUERY_UNREAD_AFTER = "unreadAfter"
        // stream=1: 只要群流 (protocol QUERY_STREAM)
        const val QUERY_STREAM = "stream"
        const val ON = "1"
        const val UNREAD_BEFORE = "unreadBefore"
    }
}
