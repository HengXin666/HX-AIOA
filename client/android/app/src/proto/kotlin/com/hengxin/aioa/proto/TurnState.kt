package com.hengxin.aioa.proto

import org.json.JSONObject

/** 一次转发记录里状态机要看的 (同协议 TurnRow): state 是 forwarded / watching / replied / failed / queued。 */
data class TurnRow(val state: String, val at: Long, val done: Long = 0L, val reason: String = "") {
    companion object {
        fun parse(o: JSONObject) = TurnRow(o.getString("state"), o.getLong("at"), o.optLong("done"), o.optString("reason"))
    }
}

/** 问网关的结论 (同协议 TurnProbe): ok 是问到了, running 是网关说还在跑。 */
data class TurnProbe(val at: Long, val ok: Boolean, val running: Boolean? = null) {
    companion object {
        fun parse(o: JSONObject?): TurnProbe? = o?.let { TurnProbe(it.getLong("at"), it.optBoolean("ok"), if (it.has("running")) it.getBoolean("running") else null) }
    }
}

/** 服务端看到的事实 (同协议 TurnFacts): beat 心跳, seg 段数, ask Agent 明确声明等人的时间; unsure (#2403) 盯梢最近一次问网关忙闲问不清的时间 (不改九态, 只给状态条写 确认中)。 */
data class TurnFacts(val beat: Long? = null, val seg: Int? = null, val ask: Long? = null, val probe: TurnProbe? = null, val unsure: Long? = null) {
    companion object {
        fun parse(o: JSONObject?): TurnFacts = if (o == null) TurnFacts() else TurnFacts(
            if (o.has("beat")) o.getLong("beat") else null, if (o.has("seg")) o.getInt("seg") else null, if (o.has("ask")) o.getLong("ask") else null, TurnProbe.parse(o.optJSONObject("probe")),
            if (o.has("unsure")) o.getLong("unsure") else null,
        )
    }
}

/** 判出的回合状态 (同协议 TurnView): verify 是心跳超 2 分钟又没有新鲜核实。 */
data class TurnView(val state: String, val beat: Long, val start: Long, val seg: Int? = null, val reason: String? = null, val verify: Boolean = false) {
    companion object {
        fun parse(o: JSONObject) = TurnView(o.getString("state"), o.getLong("beat"), o.getLong("start"), if (o.has("seg")) o.getInt("seg") else null, o.optString("reason").ifEmpty { null }, o.optBoolean("verify"))
    }
}

/** 桥接回合九态状态机 (#2350, 照协议 turnStateOf 移植, 单测 TurnStateTest 与服务端, Web 读同一份样例 protocol/fixtures/turn-state/cases.json)。 */
object TurnState {
    const val QUEUED = "queued"
    const val DELIVERED = "delivered"
    const val WORKING = "working"
    const val REPLYING = "replying"
    const val DONE = "done"
    const val BLOCKED = "blocked"
    const val STALE = "stale"
    const val OFFLINE = "offline"
    const val FAILED = "failed"
    val LABEL = linkedMapOf(QUEUED to "排队中", DELIVERED to "收到", WORKING to "工作中", REPLYING to "回复中", DONE to "已停下", BLOCKED to "等人", STALE to "疑似掉线", OFFLINE to "掉线", FAILED to "出错")
    private const val MINUTE_MS = 60_000L
    // 同协议 TURN_VERIFY_MS / TURN_PROBE_TTL_MS / TURN_OFFLINE_MS
    const val VERIFY_MS = 2 * MINUTE_MS
    const val PROBE_TTL_MS = MINUTE_MS
    const val OFFLINE_MS = 31 * MINUTE_MS
    // 同协议 TURN_UNSURE_LABEL / TURN_UNSURE_CAP_MS (#2403): 问不清忙闲退避重查时状态条的字, 一直问不清时与掉线同一时限兜底落定
    const val UNSURE_LABEL = "确认中"
    const val UNSURE_CAP_MS = OFFLINE_MS
    val BUSY = setOf(QUEUED, DELIVERED, WORKING, REPLYING)
    val OPEN = setOf(DELIVERED, WORKING, REPLYING, BLOCKED, STALE)

    fun of(row: TurnRow, facts: TurnFacts, now: Long): TurnView {
        val p = facts.probe
        val beat = maxOf(row.at, row.done, facts.beat ?: 0L, if (p != null && p.ok && p.running == true) p.at else 0L)
        fun at(state: String, reason: String? = null, verify: Boolean = false) = TurnView(state, beat, row.at, facts.seg?.takeIf { it > 0 }, reason, verify)
        if (row.state == FAILED) return at(FAILED, row.reason.ifEmpty { null })
        if (facts.ask != null && facts.ask >= row.at) return at(BLOCKED)
        if (row.state == "replied") return at(DONE)
        if (row.state == QUEUED) return at(QUEUED)
        if (now - beat >= OFFLINE_MS) return at(OFFLINE)
        val fresh = p?.takeIf { now - it.at < PROBE_TTL_MS && it.at >= row.at }
        if (fresh != null && !fresh.ok) return at(STALE)
        if (fresh?.running == false) return at(DONE)
        val state = when {
            row.state == "watching" -> REPLYING
            beat > row.at -> WORKING
            else -> DELIVERED
        }
        return at(state, verify = fresh == null && now - beat > VERIFY_MS)
    }
}
