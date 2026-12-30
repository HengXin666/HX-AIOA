package com.hengxin.aioa.proto

// #2403 安卓跟进 Web 实时 (同 Web client/web/src/core/reconnect.ts 的 ResyncGrace / duePassed): 纯逻辑, 定时器由调用方给, 单测 ResyncTest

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
