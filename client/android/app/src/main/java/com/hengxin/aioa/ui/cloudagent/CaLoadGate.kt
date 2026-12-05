package com.hengxin.aioa.ui.cloudagent

import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.coroutines.cancellation.CancellationException

// 云 Agent 页打 Hub 的重取合流 (对照 Web gate.ts): 每次重取都算一次 Worker 请求 + DO 请求 (#390)

/** 同一时刻最多一次在取, 两次开始至少隔 gapMs; 等着的调用合成下一次, 都拿它的结果。在主线程调。 */
internal class CaLoadGate<T>(private val gapMs: Long, private val now: () -> Long = System::currentTimeMillis) {
    private val lock = Mutex()
    private var asked = 0L
    private var covered = 0L
    private var lastAt: Long? = null
    private var last: Result<T>? = null

    suspend fun run(fetch: suspend () -> T): T {
        val my = ++asked
        return lock.withLock {
            last?.takeIf { covered >= my }?.let { return@withLock it.getOrThrow() }
            lastAt?.let { at -> (at + gapMs - now()).takeIf { it > 0 }?.let { delay(it) } }
            val before = covered
            covered = asked
            lastAt = now()
            try {
                fetch().also { last = Result.success(it) }
            } catch (e: CancellationException) {
                // 取的那个被取消了: 等着的各自再取, 不拿取消当结果
                covered = before
                throw e
            } catch (e: Exception) {
                last = Result.failure(e)
                throw e
            }
        }
    }
}
