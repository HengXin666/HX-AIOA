package com.hengxin.aioa.ui

import java.time.Instant
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals

/** 与协议同款用例 (server/test/github-trend-partial-2074.test.ts "协议 githubTrendSync"): 阈值与文字一字不差。 */
class GithubTrendSyncTest {
    private val now = Instant.parse("2026-12-27T09:00:00Z").toEpochMilli()
    private val hour = 3_600_000L

    @Test
    fun states() {
        assertEquals(GhTrendSync(GhSyncState.NONE), ghTrendSync(null, emptyList(), now))
        assertEquals(GhTrendSync(GhSyncState.NONE), ghTrendSync(0L, emptyList(), now))
        assertEquals(GhSyncState.OK, ghTrendSync(now - GH_TREND_STALE_MS, emptyList(), now).state)
        val at = now - 5 * hour - 60_000
        assertEquals(GhTrendSync(GhSyncState.STALE, at, 5), ghTrendSync(at, emptyList(), now))
        val errs = listOf(GhTrendErr("comments", "x"), GhTrendErr("comments", "y"), GhTrendErr("prs", "z"))
        val partial = ghTrendSync(now - 5 * hour, errs, now)
        assertEquals(GhSyncState.PARTIAL, partial.state)
        assertEquals(listOf("comments", "prs"), partial.failed)
    }

    @Test
    fun labels() {
        val t = Instant.parse("2026-12-27T09:34:00Z").toEpochMilli()
        assertEquals("12-27 17:34", ghSyncTime(t, 480))
        assertEquals("12-27 17:34", ghSyncLocal(t, ZoneId.of("Asia/Shanghai")))
        val fmt = { ts: Long -> ghSyncTime(ts, 480) }
        assertEquals("同步于 12-27 17:34", ghTrendSyncLabel(ghTrendSync(t, emptyList(), t + hour), fmt))
        assertEquals("停在 12-27 17:34 · 落后 3 小时", ghTrendSyncLabel(ghTrendSync(t, emptyList(), t + 3 * hour), fmt))
        assertEquals("同步失败 (评论) · 上次成功 12-27 17:34", ghTrendSyncLabel(ghTrendSync(t, listOf(GhTrendErr("comments", "x")), t), fmt))
        assertEquals("还没同步过", ghTrendSyncLabel(ghTrendSync(null, emptyList(), t)))
        // 全部失败不列部分
        val all = GH_TREND_PARTS.map { GhTrendErr(it, "rate limit") }
        assertEquals("同步失败 · 上次成功 ${ghSyncTime(t - 5 * hour)}", ghTrendSyncLabel(ghTrendSync(t - 5 * hour, all, t)))
    }

    @Test
    fun directPath() {
        assertEquals("/v1/github/trend", githubDirectPath("api/v1/github/trend"))
        assertEquals("/v1/github/daily", githubDirectPath("api/v1/github/daily"))
        assertEquals("/v1/github/repos/a/b", githubDirectPath("api/v1/github/repos/a/b"))
        assertEquals(null, githubDirectPath("api/v1/github/repos/a/b/history"))
        assertEquals(null, githubDirectPath("api/v1/github/sync"))
        assertEquals(null, githubDirectPath("api/v1/overview"))
    }
}
