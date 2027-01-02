package com.hengxin.aioa.proto

import org.json.JSONObject

// 人员池的本地 Agent 一行 (#2496, 同协议 agent-local.ts 的 CtxLocalAgent 与 GET /local-agents): line 是服务端按 localLine 拼好的状态句 (工作中 phase / 阻塞原因 / 恢复时刻), 两端照画不另拼
// lost: 配了失联阈值 (ctx.local.lost.after) 且心跳超时, 服务端已把 line 换成 "失联 · 最后心跳 HH:MM", can 为 false
data class LocalAgentRow(val id: String, val name: String, val product: String, val online: Boolean, val line: String, val can: Boolean, val blocked: Boolean, val why: String = "", val lost: Boolean = false)

object LocalAgents {
    // 同协议 PATH_LOCAL_AGENTS (相对服务端根)
    const val PATH = ApiPaths.PATH_LOCAL_AGENTS
    // 同协议 LOCAL_POOL_TITLE / LOCAL_PICK_CAN / LOCAL_PICK_NO
    const val TITLE = "本地 Agent"
    const val CAN = "可派"
    const val NO = "不派"
    // 同协议 LOCAL_LOST_LABEL
    const val LOST = "失联"

    fun parse(o: JSONObject): List<LocalAgentRow> {
        val arr = o.optJSONArray("locals") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.let { r ->
                LocalAgentRow(r.optString("id"), r.optString("name"), r.optString("product"), r.optBoolean("online"), r.optString("line"), r.optBoolean("can"), r.optJSONObject("blocked") != null, r.optString("why"), r.optBoolean("lost"))
            }
        }
    }
}
