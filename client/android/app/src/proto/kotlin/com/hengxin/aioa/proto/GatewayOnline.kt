package com.hengxin.aioa.proto

import org.json.JSONObject

/** 网关连通 (#861, 同协议 CtxReach): ok 是最近一次对网关的请求拿到了回应, at 毫秒, reason 是不通的原因。 */
data class CtxReach(val ok: Boolean, val at: Long, val reason: String? = null) {
    companion object {
        fun parse(o: JSONObject?): CtxReach? = o?.takeIf { it.has("ok") }?.let { CtxReach(it.optBoolean("ok"), it.optLong("at"), it.optString("reason").ifEmpty { null }) }
    }
}

/** 一个 Agent 现在算哪种 (同协议 CtxOnline): state 是 working / standby / offline / relink。 */
data class CtxOnline(val state: String, val label: String, val reason: String? = null)

/**
 * 网关接入的云 Agent 在线判定 (#861, 照协议 ctxOnlineOf 移植, 单测 GatewayOnlineTest 与 Web, 服务端读同一份样例 protocol/fixtures/gateway-online/cases.json):
 * 接入失效 (#2415, relink 是服务端给的原因) 最先判需重接; 工作区不通 (#2024, ws 是服务端给的整句) 先判离线带原因, 哪怕在干活; 在干活是工作中; 长连在听, 或网关连通在新鲜期内连得上, 是在线 · 待命; 连不上带原因离线, 连通结论过期写很久没连上, 什么都不知道就是离线。
 */
object GatewayOnline {
    const val POINT = "agent.gateway.online"
    const val WORKING = "working"
    const val STANDBY = "standby"
    const val OFFLINE = "offline"
    const val RELINK = "relink"
    val LABEL = mapOf(WORKING to "工作中", STANDBY to "在线 · 待命", OFFLINE to "离线", RELINK to "需重接")
    // 同协议 CTX_REACH_FRESH_MS / REACH_REASON
    const val FRESH_MS = 5 * 60_000L
    const val POLL_MS = 60_000L
    const val REASON_NET = "连不上网关"
    const val REASON_STALE = "很久没连上网关"

    private fun at(state: String, reason: String? = null) = CtxOnline(state, LABEL.getValue(state), reason)

    /** working: 它在在线状态 typing 里且 CtxWork.of 是工作中。 */
    fun of(working: Boolean, listening: Boolean, reach: CtxReach?, now: Long, ws: String? = null, relink: String? = null): CtxOnline = when {
        !relink.isNullOrEmpty() -> at(RELINK, relink)
        !ws.isNullOrEmpty() -> at(OFFLINE, ws)
        working -> at(WORKING)
        listening -> at(STANDBY)
        reach == null -> at(OFFLINE)
        !reach.ok -> at(OFFLINE, reach.reason ?: REASON_NET)
        now - reach.at < FRESH_MS -> at(STANDBY)
        else -> at(OFFLINE, REASON_STALE)
    }
}
