package com.hengxin.aioa.link

// 服务端等 1.5 秒没 ack 才走厂商推送 (FALLBACK_DELAY_MS), 并批窗口留足余量
const val ACK_WINDOW_MS = 250L

/**
 * 给服务端的 ack (#1592): 服务端只记收到的最大 seq (Pipeline.onAck 取 max), 所以只报比已报过的更大的 seq,
 * 窗口内的多条并成一次报最大的; 结果同每条都报, 但进度卡同一 seq 的反复更新, 补拉的旧事件, 一阵连发都不再各唤醒一次服务端。
 */
class AckBatch(private val windowMs: Long, private val schedule: (Long, () -> Unit) -> Unit, private val send: (Long) -> Unit) {
    private var sent = 0L
    private var pending = 0L
    private var armed = false

    @Synchronized
    fun ack(seq: Long) {
        if (seq <= maxOf(sent, pending)) return
        pending = seq
        if (armed) return
        armed = true
        schedule(windowMs) { flush() }
    }

    @Synchronized
    private fun flush() {
        armed = false
        if (pending <= sent) return
        sent = pending
        send(sent)
    }
}
