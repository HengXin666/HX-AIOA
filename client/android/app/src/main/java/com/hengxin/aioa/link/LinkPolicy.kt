package com.hengxin.aioa.link

import com.hengxin.aioa.Constants

/**
 * 后台长连接的纯决策 (#149), 不碰 Android 类, 便于单测。
 * 前提: CF 边缘约 100 秒双向无数据就回收连接, 所以 "空闲多久" 直接决定连接是否还活着。
 */
object LinkPolicy {
    const val JITTER = 0.5
    enum class Wake { SKIP, PROBE, RECONNECT, WAIT }

    /** 看门狗或亮屏唤醒时怎么处理当前连接。skipIdleMs 内有过流量就不必探测。 */
    fun onWake(open: Boolean, idleMs: Long, sinceConnectMs: Long, skipIdleMs: Long): Wake = when {
        open && idleMs < skipIdleMs -> Wake.SKIP
        open && idleMs < Constants.EDGE_IDLE_MS -> Wake.PROBE
        // 边缘早已回收, 发 ping 等 pong 只是白等 5 秒
        open -> Wake.RECONNECT
        sinceConnectMs > Constants.CONNECT_STALL_MS -> Wake.RECONNECT
        else -> Wake.WAIT
    }

    /**
     * :link 保活: 返回现在是否发 ping, 以及多久后再检查。
     * 空闲已超过边缘上限时连接已死, 不发也不重连, 交给看门狗 / 亮屏 / 网络回调, 免得深睡里短暂醒来时反复建连。
     */
    fun keepAlive(idleMs: Long): Pair<Boolean, Long> {
        val ping = idleMs in Constants.LINK_KEEPALIVE_MS until Constants.EDGE_IDLE_MS
        val next = if (ping || idleMs >= Constants.EDGE_IDLE_MS) Constants.LINK_KEEPALIVE_MS else Constants.LINK_KEEPALIVE_MS - idleMs
        return ping to next
    }

    /** 界面绑定数从 before 变成 after 时要告诉服务端的安静状态 (#2224): 没界面了 true, 第一个界面来了 false, 其余不发。 */
    fun quietTurn(before: Int, after: Int): Boolean? = when {
        before > 0 && after == 0 -> true
        before == 0 && after > 0 -> false
        else -> null
    }

    /** 读到失败或关闭时连接已空闲多久: 超过边缘上限就是正常回收, 不算异常断线。 */
    fun idleClosed(idleMs: Long): Boolean = idleMs >= Constants.EDGE_IDLE_MS

    /**
     * 这条要不要给服务端 ack (#23111): 服务端只为会响 (路由 push / alert) 且按我的提醒设置会提醒的事件等 1.5 秒 ack 再决定走不走厂商推送 (Pipeline.armFallback)。
     * 补拉的早过了那 1.5 秒, 按提醒设置不提醒的服务端根本没等; 这两种 ack 只白白叫醒一次主 Hub。提醒设置还没拿到 (rulesKnown = false) 照旧 ack, 宁可多叫醒不重复推送。
     */
    fun needsAck(ringing: Boolean, replayed: Boolean, quiet: Boolean, rulesKnown: Boolean): Boolean =
        ringing && !replayed && !(rulesKnown && quiet)

    /** 补拉 (seq <= welcome.head) 的事件是否照常提醒: 首次同步与 resync 不提醒, 太旧的不提醒, 每次重连有上限。 */
    fun notifyReplay(since: Long, resync: Boolean, evTs: Long, now: Long, notified: Int): Boolean =
        since > 0 && !resync && now - evTs <= Constants.REPLAY_NOTIFY_MAX_AGE_MS && notified < Constants.REPLAY_NOTIFY_MAX

    /** 一条事件交给通知层的方式: 实时的照常; 补拉的在上限内照常并计数; 超限的仍交过去, 只用来更新或结束已有那条 (#1208)。 */
    enum class Replay { LIVE, NOTIFY, SETTLE }

    fun replay(replayed: Boolean, allowed: Boolean): Replay = when {
        !replayed -> Replay.LIVE
        allowed -> Replay.NOTIFY
        else -> Replay.SETTLE
    }

    /** 会话通知这次要不要弹横幅响铃 (#1208): @ 我的总弹; 这个会话没弹过或上次弹已过窗口才弹, 否则静默更新。 */
    fun alertAgain(lastAlert: Long?, now: Long, mentionsMe: Boolean): Boolean =
        mentionsMe || lastAlert == null || now - lastAlert >= Constants.NOTIFY_REALERT_MS

    /** 进行中的插件卡多久后由系统撤掉 (#1208): 有倒计时的到点后再留一会, 否则按兜底时长。 */
    fun liveTimeout(until: Long?, now: Long): Long =
        if (until != null && until > now) until - now + Constants.LIVE_AFTER_UNTIL_MS else Constants.LIVE_TIMEOUT_MS

    /** 指数退避: 前台上限 30 秒, App 不在前台时上限 bgCap (默认 2 分钟, 省电档由 LinkPower 放宽); 每次再加 0–50% 随机抖动 (#1166), 部署时各端不在同一秒挤回来。 */
    class Backoff(private val rand: () -> Double = { Math.random() }) {
        var current = Constants.RECONNECT_MIN_MS
            private set

        fun reset() {
            current = Constants.RECONNECT_MIN_MS
        }

        /** 返回这次要等的毫秒数, 并把下一次翻倍。 */
        fun next(background: Boolean, bgCap: Long = Constants.RECONNECT_BG_MAX_MS): Long {
            val cap = if (background) bgCap else Constants.RECONNECT_MAX_MS
            val wait = current.coerceAtMost(cap)
            current = (wait * 2).coerceAtMost(cap)
            return wait + (wait * JITTER * rand()).toLong()
        }
    }
}
