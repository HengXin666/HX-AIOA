package com.hengxin.aioa.ui

import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

// 走势快照新不新鲜 (#2074): 照搬协议 protocol/src/v1/github.ts 的 githubTrendSync / githubSyncTime / githubTrendSyncLabel,
// 即切点 github.trend.sync 的 core: (安卓没有切点运行时, 直接调它); 阈值与文字必须与协议一字不差, 单测 GithubTrendSyncTest 核对协议同款用例。

/** 走势一次 GraphQL 里没拿到的一部分: part 是 GH_TREND_PARTS 之一, message 是 GitHub 回的原话。 */
data class GhTrendErr(val part: String, val message: String)

/** 协议 GITHUB_TREND_PARTS: 提交, 评审, 新建仓库, star, 我开的 Issue, 我开的 PR, 我的评论。 */
val GH_TREND_PARTS = listOf("commits", "reviews", "created", "starred", "issues", "prs", "comments")

/** 协议 GITHUB_TREND_PART_LABEL。 */
val GH_TREND_PART_LABEL = mapOf(
    "commits" to "提交", "reviews" to "评审", "created" to "新建仓库", "starred" to "star",
    "issues" to LABEL_ISSUE, "prs" to LABEL_PR, "comments" to "评论",
)

/** 协议 GITHUB_TREND_STALE_MS: 超过 2 小时算落后。 */
const val GH_TREND_STALE_MS = 2 * 3_600_000L
private const val HOUR_MS = 3_600_000L
private const val MIN_MS = 60_000L
private const val SEC_PER_MIN = 60
private val SYNC_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("MM-dd HH:mm")

enum class GhSyncState { OK, STALE, PARTIAL, NONE }

data class GhTrendSync(val state: GhSyncState, val at: Long? = null, val behindHours: Long? = null, val failed: List<String> = emptyList())

/** 协议 githubTrendSync: 没有 syncedAt 为 NONE; 有部分没拿到为 PARTIAL (压过 STALE); 超过 GH_TREND_STALE_MS 为 STALE。纯函数。 */
fun ghTrendSync(syncedAt: Long?, errors: List<GhTrendErr>, now: Long): GhTrendSync {
    val failed = errors.map { it.part }.distinct()
    val at = syncedAt?.takeIf { it != 0L } ?: return GhTrendSync(GhSyncState.NONE, failed = failed)
    val behind = maxOf(0L, Math.floorDiv(now - at, HOUR_MS))
    val state = when {
        failed.isNotEmpty() -> GhSyncState.PARTIAL
        now - at > GH_TREND_STALE_MS -> GhSyncState.STALE
        else -> GhSyncState.OK
    }
    return GhTrendSync(state, at, behind, failed)
}

/** 协议 githubSyncTime: "MM-DD HH:mm"; tzMin 为本地时区比 UTC 快几分钟。 */
fun ghSyncTime(ts: Long, tzMin: Int = 0): String = Instant.ofEpochMilli(ts + tzMin * MIN_MS).atOffset(ZoneOffset.UTC).format(SYNC_FMT)

/** 设备本地时间的 "MM-DD HH:mm"。 */
fun ghSyncLocal(ts: Long, zone: ZoneId = ZoneId.systemDefault()): String =
    ghSyncTime(ts, zone.rules.getOffset(Instant.ofEpochMilli(ts)).totalSeconds / SEC_PER_MIN)

/** 协议 githubTrendSyncLabel: 同步于 … / 停在 … · 落后 N 小时 / 同步失败 (评论) · 上次成功 … / 还没同步过。 */
fun ghTrendSyncLabel(s: GhTrendSync, fmt: (Long) -> String = { ghSyncTime(it) }): String {
    val at = s.at
    if (s.state == GhSyncState.NONE || at == null) return "还没同步过"
    val t = fmt(at)
    // 全部失败不列部分
    val which = if (s.failed.size < GH_TREND_PARTS.size) " (${s.failed.joinToString(", ") { GH_TREND_PART_LABEL[it] ?: it }})" else ""
    return when (s.state) {
        GhSyncState.PARTIAL -> "同步失败$which · 上次成功 $t"
        GhSyncState.STALE -> "停在 $t · 落后 ${s.behindHours ?: 0} 小时"
        else -> "同步于 $t"
    }
}
