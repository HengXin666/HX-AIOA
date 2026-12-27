package com.hengxin.aioa.ui.cloudagent

import kotlinx.coroutines.delay
import org.json.JSONObject

// 主人写直连 (#1737 v2 P3, 同协议 cloud-agent-direct.ts 的写操作): 发送 / 新开会话被上游 403 时换这个账号的出口再发, 最多 3 次 (协议 withDirectRotate);
// 换完等新出口, 宽限内连不上或 5xx 同一 IP 退避重试; 最后抛上游原话加 "已自动换 IP N 次"

private const val ROTATE_MAX = 3 // CLOUD_AGENT_ROTATE_MAX
private const val ROTATE_WAIT_MS = 3_000L // CLOUD_AGENT_ROTATE_WAIT_MS
private const val ROTATE_WAIT_MAX_MS = 30_000L
private const val SETTLE_GRACE_MS = 30_000L // CLOUD_AGENT_SETTLE_GRACE_MS
private const val SETTLE_RETRY_MS = 2_000L
private const val SETTLE_RETRY_MAX_MS = 10_000L
private const val ROTATE_BUDGET_MS = 120_000L // CLOUD_AGENT_ROTATE_BUDGET_MS
private const val FORBIDDEN = 403
private const val SERVER_ERROR = 500
private const val ROTATED_MARK = "自动换 IP" // CLOUD_AGENT_ROTATED_MARK

private fun rotateWait(n: Int) = minOf(ROTATE_WAIT_MAX_MS, ROTATE_WAIT_MS shl maxOf(0, n - 1))
private fun settleWait(n: Int) = minOf(SETTLE_RETRY_MAX_MS, SETTLE_RETRY_MS shl maxOf(0, n - 1))
private fun note(n: Int, rotateError: String? = null) = " (" + (if (n > 0) "已$ROTATED_MARK $n 次" + (rotateError?.let { ", 再换失败: $it" } ?: "") else "$ROTATED_MARK 失败: ${rotateError.orEmpty()}") + ")"

/** 同协议 withDirectRotate; 连不上 ([CaDirectHttp.Off]) 在没换过 IP 时原样抛出, 调用方回落代理。 */
internal suspend fun <T> withDirectRotate(run: suspend () -> T, rotate: suspend () -> Unit): T {
    val start = System.currentTimeMillis()
    var rotated = 0
    var settledAt = 0L
    var tries = 0
    var last: CloudAgentApi.CaError? = null
    fun failWith(e: CloudAgentApi.CaError, rotateError: String? = null) = CloudAgentApi.CaError(e.message.orEmpty() + note(rotated, rotateError), e.code, e.apiCode)
    while (true) {
        try {
            return run()
        } catch (e: Exception) {
            val now = System.currentTimeMillis()
            val prev = last
            if (prev != null && (e !is CloudAgentApi.CaError || e.code >= SERVER_ERROR)) {
                val ms = settleWait(++tries)
                if (now - settledAt >= SETTLE_GRACE_MS || now + ms - start > ROTATE_BUDGET_MS) throw failWith(prev)
                delay(ms)
                continue
            }
            if (e !is CloudAgentApi.CaError || e.code != FORBIDDEN) throw e
            if (rotated >= ROTATE_MAX || (rotated > 0 && now - start >= ROTATE_BUDGET_MS)) throw failWith(e)
            try {
                rotate()
            } catch (r: Exception) {
                throw failWith(e, r.message)
            }
            rotated++
            last = e
            tries = 0
            delay(maxOf(0L, minOf(rotateWait(rotated), ROTATE_BUDGET_MS - (System.currentTimeMillis() - start))))
            settledAt = System.currentTimeMillis()
        }
    }
}

/** 新建会话的回包 -> CaProject (同协议 normalizeNewProject)。 */
internal fun newProjectOf(raw: JSONObject, title: String): CaProject {
    val p = raw.optJSONObject("project") ?: JSONObject()
    return CaProject(p.optString("id"), p.optString("kind").ifEmpty { "project" }, p.optString("title").ifEmpty { title })
}
