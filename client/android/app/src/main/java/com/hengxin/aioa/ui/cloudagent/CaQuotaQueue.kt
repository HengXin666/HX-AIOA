package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.coroutineContext

// 额度按账号逐个取 (#187, 对照 Web quotaQueue.ts): 账号列表先出, 额度再按列表顺序两个两个补, 不打汇总的 /quota。
// 云端查一次额度要经该账号的代理打上游, 一次并发几十个既慢又容易被上游拒 (403)。取到的按接入放进程内存, 回到页面先显示旧值
// 何时重取同协议 (#861, #23241, proto QuotaRefresh): 不在看的 30 分钟补, 在看的 (选中的, 成员页我接入的) 每 20 分钟; 发出与落定后经 invalidate 失效重取
internal const val CA_QUOTA_TTL_MS = com.hengxin.aioa.proto.QuotaRefresh.STALE_MS
internal const val CA_QUOTA_CONCURRENCY = 2
internal const val CA_QUOTA_POLL_MS = com.hengxin.aioa.proto.QuotaRefresh.WATCH_MS

/** 一个账号的额度条目: q 为 null 是取不到; at 为 0 是请求本身没成, 没按账号记 (#1637)。 */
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

    /** 取一个账号; 同一个账号同时只取一次。回 false 是请求本身没成 (#1637), 这次不按账号记。 */
    suspend fun fetchOne(id: String): Boolean {
        if (id.isEmpty() || !inflight.add(id)) return true
        try {
            val q = try {
                fetch(id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (quotaMissed(e)) {
                    entries.getOrPut(id) { CaQuotaEntry(0L, null) }
                    return false
                }
                null
            }
            entries[id] = CaQuotaEntry(now(), q)
            return true
        } finally {
            inflight.remove(id)
        }
    }

    /** 按列表顺序补齐过期的 (watched: 在看的按 2 分钟算), 同时最多 [concurrency] 个; 有一个请求本身没成就停这一轮, 剩下的等下次到点。 */
    suspend fun sweep(order: List<String>, watched: Boolean = false) {
        val stale = staleIds(order, entries.mapValues { it.value.at }, now(), if (watched) CA_QUOTA_POLL_MS else CA_QUOTA_TTL_MS)
        val next = AtomicInteger(0)
        val missed = AtomicBoolean(false)
        coroutineScope {
            repeat(concurrency) {
                launch {
                    while (coroutineContext.isActive && !missed.get()) {
                        val i = next.getAndIncrement()
                        if (i >= stale.size) break
                        if (!fetchOne(stale[i])) missed.set(true)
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
            cache[gateway] = q.entries.filterValues { it.at > 0L }
        }

        private val bus = kotlinx.coroutines.flow.MutableSharedFlow<Pair<String, String>>(extraBufferCapacity = 16)
        /** 失效通知 (网关, 账号): 在看的界面收到后按 QuotaRefresh.settleDelay 等够再重取。 */
        val stale: kotlinx.coroutines.flow.SharedFlow<Pair<String, String>> = bus

        /** 额度失效 (#861 #1495, 同 Web quotaBus.invalidateQuota): 发出消息或回合落定时调; 不改读数时刻, 重取的下限照旧算。 */
        fun invalidate(gateway: String, id: String) {
            if (gateway.isEmpty() || id.isEmpty()) return
            bus.tryEmit(gateway to id)
        }
    }
}

/** 在看的界面跟着失效重取 (#861 #1495): pick 给出这个 (网关, 账号) 归哪个队列, 不归自己的给 null; 至少等 SETTLE_MS 且离上次读数满 WATCH_MS 再取, 期间同一账号再失效只取一次。 */
internal suspend fun followQuotaStale(pick: (String, String) -> CaQuotaQueue?): Unit = coroutineScope {
    val jobs = HashMap<Pair<String, String>, kotlinx.coroutines.Job>()
    CaQuotaQueue.stale.collect { k ->
        val q = pick(k.first, k.second) ?: return@collect
        jobs[k]?.cancel()
        jobs[k] = launch {
            kotlinx.coroutines.delay(com.hengxin.aioa.proto.QuotaRefresh.settleDelay(q.entries[k.second]?.at, System.currentTimeMillis()))
            q.fetchOne(k.second)
        }
    }
}

private const val HTTP_TOO_MANY = 429
private const val HTTP_SERVER_ERROR = 500
// 同协议 CLOUD_AGENT_CODE: 网关回的这个账号自己的错
private const val CLOUD_AGENT_CODE = "cloud_agent"

/**
 * 请求本身没成 (#1637, 同 Web quotaBus.quotaMissed): 断网, 限流, 不是网关回的 5xx (部署时 Hub 回的 503, Worker 500)。
 * 和账号无关, 不按账号缓存, 服务恢复后下次到点重取; 网关回的账号自己的错 (cloud_agent, 4xx) 和读不出的回包照旧按账号记。
 */
internal fun quotaMissed(e: Throwable): Boolean {
    val c = (e as? CloudAgentApi.CaError)?.code ?: return false
    return c == 0 || c == HTTP_TOO_MANY || (c >= HTTP_SERVER_ERROR && e.apiCode != CLOUD_AGENT_CODE)
}
