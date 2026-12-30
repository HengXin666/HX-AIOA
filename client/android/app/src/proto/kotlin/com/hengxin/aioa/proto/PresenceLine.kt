package com.hengxin.aioa.proto

import org.json.JSONObject

// work: 桥接 Agent 的工作状态 (#681), 只在 typing 里; 放这里让 :ui 截图测试编 proto 时也有它
data class PresenceEntry(val id: String, val name: String, val until: Long, val work: CtxWork? = null)

/**
 * 桥接 Agent 的工作状态 (#681, 同协议 ctx.ts 的 CtxWork): 服务端替它算, 跟在在线状态 typing 那一项上; due 到了还是工作中就当掉线; live 是上游此刻在做什么 (#712); turn 是九态回合状态 (#2350, TurnState);
 * unsure (#2403): 服务端盯梢问网关忙闲问不清, 正退避再问, 回合仍开着 (工作中一类), 状态条与一件事一张卡写 "确认中"。
 */
data class CtxWork(val state: String, val reason: String? = null, val due: Long = 0L, val live: String? = null, val turn: String? = null, val unsure: Boolean = false) {
    /** 状态条上的字 (同协议 ctxWorkLabel): 问不清忙闲写 确认中 (#2403), 有九态按九态, 老服务端没给按 state。 */
    val label: String get() = if (unsure && state == WORKING) TurnState.UNSURE_LABEL else turn?.let { TurnState.LABEL[it] } ?: LABEL.getValue(state)

    companion object {
        const val WORKING = "working"
        const val FAILED = "failed"
        const val TIMEOUT = "timeout"
        // 同协议 CTX_WORK_LABEL 与 MENTION_REASON.timeout (PresenceLineTest 逐字核对)
        val LABEL = mapOf(WORKING to "工作中", FAILED to "出错", TIMEOUT to "超时")
        const val TIMEOUT_REASON = "31 分钟没等到网关回调, 网关可能离线, 可以再 @ 一次"

        fun parse(o: JSONObject?): CtxWork? = o?.optString("state")?.takeIf { it in LABEL }?.let { CtxWork(it, o.optString("reason").ifEmpty { null }, o.optLong("due"), o.optString("live").ifEmpty { null }, o.optString("turn").takeIf { t -> t in TurnState.LABEL }, o.optBoolean("unsure")) }

        /** 同协议 ctxWorkOf: 没有 work 是读写模式 Agent 自己报的处理中, 当工作中。 */
        fun of(w: CtxWork?, now: Long): CtxWork {
            val x = w ?: CtxWork(WORKING)
            return if (x.state == WORKING && x.due > 0L && now >= x.due) CtxWork(TIMEOUT, TIMEOUT_REASON, turn = TurnState.OFFLINE) else x
        }
    }
}

/** 工作轨的一行 (#712): text 已写好, live 是带上游动态的。 */
data class WorkRailItem(val id: String, val name: String, val text: String, val live: Boolean)

/** 群顶状态行 (同 Web bot-presence.ts typingLine): Agent 写 "X 工作中" (九态的状态字), 出错与掉线各一段带原因 (#681), 人写 "Y 正在输入", 同时有用 " · " 连; 没人输入才写 "Z 正在监听"。 */
object PresenceLine {
    private const val MAX_NAMES = 2

    /** typing / listening 是已去掉自己与过期的 (id, 名字); works 是 typing 里带工作状态的 (按 id); 都没有给 null。 */
    fun of(typing: List<Pair<String, String>>, listening: List<Pair<String, String>>, works: Map<String, CtxWork> = emptyMap(), now: Long = 0L): String? {
        val (bots, people) = typing.partition { it.first.startsWith(CtxKeys.MENTION_PREFIX) }
        val state = bots.map { it to CtxWork.of(works[it.first], now) }
        val busy = state.filter { it.second.state == CtxWork.WORKING }.groupBy({ it.second.label }, { it.first })
        val ended = state.filter { it.second.state != CtxWork.WORKING }.map { (b, w) -> "${b.second} ${w.label}" + (w.reason?.let { ": $it" } ?: "") }
        // 出错与掉线排在前面, 工作中一类按状态字并 (同协议 agentWorkParts): 更要紧, 顶栏窄时也先看到
        val parts = ended + busy.mapNotNull { (label, list) -> names(list)?.let { "$it $label" } } + listOfNotNull(names(people)?.let { "$it 正在输入" })
        if (parts.isNotEmpty()) return parts.joinToString(" · ")
        return names(listening)?.let { "$it 正在监听" }
    }

    /** 输入框上方工作轨的行 (#712, 同协议 agentWorkRail): typing 里工作中的 Agent 各一行, 写 "名字: 上游此刻在做什么", 没有动态写 "名字 工作中"; 出错与超时仍在状态行。 */
    fun rail(typing: List<Pair<String, String>>, works: Map<String, CtxWork> = emptyMap(), now: Long = 0L): List<WorkRailItem> =
        typing.filter { it.first.startsWith(CtxKeys.MENTION_PREFIX) }.distinctBy { it.first }.mapNotNull { (id, name) ->
            val w = CtxWork.of(works[id], now)
            if (w.state != CtxWork.WORKING) null else WorkRailItem(id, name, w.live?.let { "$name: $it" } ?: "$name ${w.label}", w.live != null)
        }

    private fun names(list: List<Pair<String, String>>): String? {
        val n = list.map { it.second }.distinct()
        return when {
            n.isEmpty() -> null
            n.size <= MAX_NAMES -> n.joinToString(", ")
            else -> "${n.take(MAX_NAMES).joinToString(", ")} 等 ${n.size} 个"
        }
    }
}

// ---- #2403 安卓跟进 Web 实时 (同 Web client/web/src/core/reconnect.ts 的 ResyncGrace): 纯逻辑, 定时器由调用方给, 单测 ResyncTest ----

/**
 * 新连接后的补帧宽限: welcome 之后服务端紧接着补此刻有状态的群 (在线状态, 进行中的回合卡), 其余群视为没有。
 * 改前 welcome 当场清空: 补帧到之前那一下, 一件事一张卡的头行读不到在线状态, 落回 "已回复", 随后又变回来;
 * 现在断线前留下的群先不清, 补到的换新, 宽限 [GRACE_MS] 到点还没补到的才清。只是一个本地定时器, 不问服务端。
 * later(ms, fn) 排一个定时器并返回它的句柄, cancel(句柄) 撤掉; 都在同一个线程 (主线程) 上调。
 */
class ResyncGrace(private val drop: (List<String>) -> Unit, private val later: (Long, () -> Unit) -> Any, private val cancel: (Any) -> Unit) {
    private var pending = LinkedHashSet<String>()
    private var timer: Any? = null

    /** 收到 welcome: keys 是断线前手上有的群, 宽限内没补到的到点清掉; 又断又连以最新一次为准。 */
    fun start(keys: Iterable<String>) {
        timer?.let(cancel)
        timer = null
        pending = LinkedHashSet<String>().apply { addAll(keys) }
        if (pending.isNotEmpty()) timer = later(GRACE_MS) { flush() }
    }

    /** 这个群补到了新帧: 以新帧为准, 不再清。 */
    fun heard(key: String) {
        pending.remove(key)
    }

    /** 还在等补帧的群 (单测与调试用)。 */
    fun waiting(): List<String> = pending.toList()

    fun flush() {
        timer?.let(cancel)
        timer = null
        val keys = pending.toList()
        pending.clear()
        if (keys.isNotEmpty()) drop(keys)
    }

    fun stop() {
        timer?.let(cancel)
        timer = null
        pending.clear()
    }

    companion object {
        // 同 Web RESYNC_GRACE_MS
        const val GRACE_MS = 3_000L
    }
}

/** 在线状态到点会变的时刻 (#2403, 同 Web presence 的重算): typing / listening 的 until 过期, 桥接 Agent 等回调的截止 (work.due, 到点本机翻超时, #681)。 */
object PresenceClock {
    /** now 之后最早的一个到点时刻; 没有给 null。界面按它在那一刻重画, 不等下一次 15 秒的走字。 */
    fun next(entries: List<PresenceEntry>, now: Long): Long? {
        var best = Long.MAX_VALUE
        for (e in entries) {
            if (e.until in (now + 1) until best) best = e.until
            val due = e.work?.takeIf { it.state == CtxWork.WORKING }?.due ?: 0L
            if (due in (now + 1) until best) best = due
        }
        return best.takeIf { it != Long.MAX_VALUE }
    }
}

/** 换网探活 (#2403, 同 Web navigator.connection change): 默认网络换了 :link 已当场重建; 同一个网络的地址变了 (换热点同名网络, DHCP 换址, VPN 改路由) 连接可能已半死却没报关闭, 探活一次。 */
object NetRecheck {
    /** before 是这个网络上次看到的地址 (第一次看到给 null, 系统注册回调时会先报一次, 不算变)。 */
    fun changed(before: Set<String>?, now: Set<String>): Boolean = before != null && before != now
}
