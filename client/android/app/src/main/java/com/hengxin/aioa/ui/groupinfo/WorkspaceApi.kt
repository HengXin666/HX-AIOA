package com.hengxin.aioa.ui.groupinfo

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.ChatWorkspace
import com.hengxin.aioa.proto.MappedAgent
import com.hengxin.aioa.proto.MappingRead
import com.hengxin.aioa.proto.SessionReset
import com.hengxin.aioa.proto.WorkspaceDecode
import com.hengxin.aioa.proto.WsBind
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaState
import com.hengxin.aioa.ui.hxoa.parseConns
import com.hengxin.aioa.ui.hxoa.parseState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// 工作区映射的接口 (#612 P6, docs/api/hxoa.md "工作区映射"): 群的工作区状态, 吊销, 重置会话, 范围的映射; 失败抛 IllegalStateException, message 是给人看的原因
private const val API = ApiPaths.API_V1
private const val SEG_CHATS = "chats"
private const val SEG_WORKSPACE = "workspace"
private const val SEG_AGENTS = "agents"
private const val SEG_HXOA = "hxoa"
private const val SEG_MAPPINGS = "mappings"
private const val GET = "GET"
private const val FAILED = "请求失败"

internal class WorkspaceApi(private val context: Context) {
    private suspend fun call(method: String, segs: List<String>, body: JSONObject? = null): JSONObject = withContext(Dispatchers.IO) {
        val r = Api.call(context, method, listOf(API) + segs, body)
        if (r.error != null) error(r.error) else r.body ?: JSONObject()
    }

    private fun agent(channel: String, tok: String) = listOf(SEG_CHATS, channel, SEG_WORKSPACE, SEG_AGENTS, tok)

    suspend fun chat(channel: String): ChatWorkspace = WorkspaceDecode.chat(call(GET, listOf(SEG_CHATS, channel, SEG_WORKSPACE)))

    /** 吊销; 返回 true 时 hxoa 离线, 连接令牌等它在线时补删。 */
    suspend fun revoke(channel: String, tok: String): Boolean = WorkspaceDecode.revokePending(call("DELETE", agent(channel, tok)))

    suspend fun reset(channel: String, tok: String): SessionReset = WorkspaceDecode.reset(call("POST", agent(channel, tok) + "reset"))

    suspend fun mapping(key: String): MappingRead = WorkspaceDecode.read(call(GET, listOf(SEG_MAPPINGS, key)))

    /** 存这一层的整张绑定列表 (#700); 名字与路径由服务端记, 只发接入, 工作区与用途。 */
    suspend fun setMapping(key: String, binds: List<WsBind>) {
        val list = JSONArray()
        binds.forEach { b -> list.put(JSONObject().put("conn", b.conn).put("ws", b.ws).apply { b.note?.takeIf { it.isNotBlank() }?.let { put("note", it) } }) }
        call("PUT", listOf(SEG_MAPPINGS, key), JSONObject().put("binds", list))
    }

    suspend fun dropMapping(key: String) {
        call("DELETE", listOf(SEG_MAPPINGS, key))
    }

    /** 我自己的 hxoa 接入 (映射只能选自己的); 只读, 不改 HxoaApi。 */
    suspend fun conns(): List<HxoaConn> = parseConns(call(GET, listOf(SEG_HXOA)))

    suspend fun state(conn: String): HxoaState = parseState(call(GET, listOf(SEG_HXOA, conn, "state")))
}

/** 映射改了就加一: 群信息工作区段与映射行据此重读。 */
internal object WorkspaceVersion {
    var n by mutableIntStateOf(0)
        private set

    fun bump() {
        n++
    }
}

internal data class PendingRevoke(val conn: String?, val agent: MappedAgent)

/** 吊销时 hxoa 离线的 Agent (服务端补删前不再列出): 进程内按群记着, 照样列成 "代码权限待收回"; 读到 hxoa 在线 (服务端已补删) 就去掉。 */
internal object WorkspacePending {
    private val byChannel = mutableStateMapOf<String, List<PendingRevoke>>()

    fun of(channel: String): List<MappedAgent> = byChannel[channel].orEmpty().map { it.agent }

    fun add(channel: String, conn: String?, a: MappedAgent) {
        byChannel[channel] = byChannel[channel].orEmpty().filter { it.agent.tok != a.tok } + PendingRevoke(conn, a)
    }

    /** 只去掉吊销在这个接入上的; 映射换了接入, 旧 hxoa 上的令牌仍待收回。 */
    fun settle(channel: String, conn: String?, online: Boolean) {
        val all = byChannel[channel] ?: return
        if (!online) return
        val left = all.filter { it.conn != conn }
        if (left.isEmpty()) byChannel.remove(channel) else byChannel[channel] = left
    }
}
