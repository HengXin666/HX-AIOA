package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.coroutineContext

// 额度按账号逐个取 (#187, 对照 Web quotaQueue.ts): 账号列表先出, 额度再按列表顺序两个两个补, 不打汇总的 /quota。
// 云端查一次额度要经该账号的代理打上游, 一次并发几十个既慢又容易被上游拒 (403)。取到的按接入放进程内存, 回到页面先显示旧值
// 何时重取同协议 (#861, proto QuotaRefresh): 不在看的 10 分钟补, 在看的 (选中的, 成员页我接入的) 每 2 分钟; 发出与落定后经 invalidate 失效重取
internal const val CA_QUOTA_TTL_MS = com.hengxin.aioa.proto.QuotaRefresh.STALE_MS
internal const val CA_QUOTA_CONCURRENCY = 2
internal const val CA_QUOTA_POLL_MS = com.hengxin.aioa.proto.QuotaRefresh.WATCH_MS

/** 一个账号的额度条目: q 为 null 是取不到。 */
data class CaQuotaEntry(val at: Long, val q: CaQuotaAccount?)

internal class CaQuotaQueue(
    private val fetch: suspend (String) -> CaQuotaAccount,
    private val now: () -> Long = System::currentTimeMillis,
    private val concurrency: Int = CA_QUOTA_CONCURRENCY,
    initial: Map<String, CaQuotaEntry> = emptyMap(),
) {
    /** 界面读这个 (Compose 状态, 变了就重画)。 */
    val entries = mutableStateMapOf<String, CaQuotaEntry>().apply { putAll(initial) }
    private val inflight = mutableSetOf<String>()

    /** 取一个账号; 同一个账号同时只取一次。 */
    suspend fun fetchOne(id: String) {
        if (id.isEmpty() || !inflight.add(id)) return
        try {
            val q = try {
                fetch(id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                null
            }
            entries[id] = CaQuotaEntry(now(), q)
        } finally {
            inflight.remove(id)
        }
    }

    /** 按列表顺序补齐过期的 (watched: 在看的按 2 分钟算), 同时最多 [concurrency] 个。 */
    suspend fun sweep(order: List<String>, watched: Boolean = false) {
        val stale = staleIds(order, entries.mapValues { it.value.at }, now(), if (watched) CA_QUOTA_POLL_MS else CA_QUOTA_TTL_MS)
        val next = AtomicInteger(0)
        coroutineScope {
            repeat(concurrency) {
                launch {
                    while (coroutineContext.isActive) {
                        val i = next.getAndIncrement()
                        if (i >= stale.size) break
                        fetchOne(stale[i])
                    }
                }
            }
        }
    }

    companion object {
        // 按接入缓存在进程内存 (同 Web 的 sessionStorage), 离开页面再回来先显示旧值
        private val cache = HashMap<String, Map<String, CaQuotaEntry>>()
        fun restore(gateway: String) = cache[gateway].orEmpty()
        fun keep(gateway: String, q: CaQuotaQueue) {
            cache[gateway] = HashMap(q.entries)
        }

        private val bus = kotlinx.coroutines.flow.MutableSharedFlow<Pair<String, String>>(extraBufferCapacity = 16)
        /** 失效通知 (网关, 账号): 在看的界面收到后等 QuotaRefresh.SETTLE_MS 再重取。 */
        val stale: kotlinx.coroutines.flow.SharedFlow<Pair<String, String>> = bus

        /** 额度失效 (#861, 同 Web quotaBus.invalidateQuota): 发出消息, 回合开始或落定时调; 旧值留着显示但记成过期。 */
        fun invalidate(gateway: String, id: String) {
            if (gateway.isEmpty() || id.isEmpty()) return
            cache[gateway]?.get(id)?.let { cache[gateway] = cache[gateway].orEmpty() + (id to it.copy(at = 0L)) }
            bus.tryEmit(gateway to id)
        }
    }
}

/** 在看的界面跟着失效重取 (#861): pick 给出这个 (网关, 账号) 归哪个队列, 不归自己的给 null; 等 SETTLE_MS 再取, 期间同一账号再失效只取一次。 */
internal suspend fun followQuotaStale(pick: (String, String) -> CaQuotaQueue?): Unit = coroutineScope {
    val jobs = HashMap<Pair<String, String>, kotlinx.coroutines.Job>()
    CaQuotaQueue.stale.collect { k ->
        val q = pick(k.first, k.second) ?: return@collect
        jobs[k]?.cancel()
        jobs[k] = launch {
            kotlinx.coroutines.delay(com.hengxin.aioa.proto.QuotaRefresh.SETTLE_MS)
            q.fetchOne(k.second)
        }
    }
}
