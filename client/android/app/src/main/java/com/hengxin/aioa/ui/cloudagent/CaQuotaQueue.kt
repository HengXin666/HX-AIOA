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
internal const val CA_QUOTA_TTL_MS = 15 * 60_000L
internal const val CA_QUOTA_CONCURRENCY = 2
// 选中的账号每 5 分钟刷一次
internal const val CA_QUOTA_POLL_MS = 5 * 60_000L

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

    /** 按列表顺序补齐过期的, 同时最多 [concurrency] 个。 */
    suspend fun sweep(order: List<String>) {
        val stale = staleIds(order, entries.mapValues { it.value.at }, now(), CA_QUOTA_TTL_MS)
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
    }
}
