package com.hengxin.aioa.ui.chat

import android.content.Context
import com.hengxin.aioa.proto.MentionDeliveries
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.PushBus
import com.hengxin.aioa.ui.ctx.CtxApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

// 同一屏各条并成一批: 等这一帧里露面的都排上再问
private const val BATCH_WAIT_MS = 16L
private const val KEEP = 500

/** 自己发的 @ 的投递状态缓存 (#1578, 同 Web core/mention-deliveries): 一批一次请求, 问过的留着, 滚走再滚回来不再问; 之后跟 mention_status 帧, 漏帧或同一个 Agent 后面的 @ 变了, 还在等的才重取。只在主线程用。 */
internal object DeliveryCache {
    private class Entry(val channel: String, val seq: Long) {
        val items = MutableStateFlow<List<MentionDelivery>?>(null)
        var stale = false
        var asking = false
        var subs = 0
        val pushed = HashMap<String, MentionDelivery>()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val map = HashMap<String, Entry>()
    private val queue = LinkedHashMap<String, MutableSet<Long>>()
    private var armed = false
    private var api: CtxApi? = null

    private fun key(channel: String, seq: Long) = "$channel\n$seq"
    private fun entry(channel: String, seq: Long) = map.getOrPut(key(channel, seq)) { Entry(channel, seq) }

    /** 盯一条: 有缓存直接给, 没有或过期就排进下一批; 用完调 unwatch。 */
    fun watch(context: Context, channel: String, seq: Long): StateFlow<List<MentionDelivery>?> {
        if (api == null) start(context)
        val e = entry(channel, seq)
        e.subs++
        if (e.items.value == null || e.stale) want(e)
        return e.items
    }

    fun unwatch(channel: String, seq: Long) {
        val e = map[key(channel, seq)] ?: return
        e.subs--
        if (e.subs <= 0 && map.size > KEEP && !e.asking) map.remove(key(channel, seq))
    }

    private fun start(context: Context) {
        api = CtxApi(context.applicationContext)
        scope.launch { PushBus.frames.collect { f -> if (f is ServerFrame.MentionStatus) frame(f.channel, f.seq, f.item) } }
        // 断线期间的帧收不到: 没读到过或还在等的重取
        scope.launch { PushBus.onReconnect { for (e in map.values.toList()) if (MentionDeliveries.onReconnect(e.items.value)) recheck(e) } }
    }

    private fun recheck(e: Entry) {
        if (e.subs > 0) want(e) else e.stale = true
    }

    private fun frame(channel: String, at: Long, item: MentionDelivery) {
        for (e in map.values.toList()) {
            if (e.channel != channel) continue
            if (e.seq == at && e.asking) e.pushed[item.id] = item
            val r = MentionDeliveries.onPush(e.items.value, e.seq, at, item)
            if (e.seq == at) e.items.value = r.items
            if (r.refetch) recheck(e)
        }
    }

    private fun want(e: Entry) {
        if (e.asking) return
        e.asking = true
        queue.getOrPut(e.channel) { LinkedHashSet() }.add(e.seq)
        if (armed) return
        armed = true
        scope.launch {
            delay(BATCH_WAIT_MS)
            armed = false
            val all = queue.toList()
            queue.clear()
            for ((channel, seqs) in all) for (part in seqs.sorted().chunked(MentionDeliveries.BATCH_MAX)) launch { ask(channel, part) }
        }
    }

    private suspend fun ask(channel: String, seqs: List<Long>) {
        val got = api?.mentionStatuses(channel, seqs)?.getOrNull()
        for (seq in seqs) {
            val e = entry(channel, seq)
            e.asking = false
            if (got != null) e.items.value = MentionDeliveries.merge(got[seq].orEmpty(), e.pushed)
            else if (e.items.value == null) e.items.value = emptyList()
            e.stale = false
            e.pushed.clear()
        }
    }
}
