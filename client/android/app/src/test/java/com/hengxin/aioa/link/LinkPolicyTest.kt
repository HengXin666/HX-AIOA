package com.hengxin.aioa.link

import com.hengxin.aioa.Constants
import com.hengxin.aioa.link.LinkPolicy.Wake
import com.hengxin.aioa.proto.Frames
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LinkPolicyTest {
    private val skip = Constants.LINK_KEEPALIVE_MS
    private val edge = Constants.EDGE_IDLE_MS

    @Test fun wakeSkipsWhenTrafficIsRecent() {
        assertEquals(Wake.SKIP, LinkPolicy.onWake(open = true, idleMs = 10_000, sinceConnectMs = 0, skipIdleMs = skip))
    }

    @Test fun wakeProbesBeforeEdgeLimit() {
        assertEquals(Wake.PROBE, LinkPolicy.onWake(true, skip, 0, skip))
        assertEquals(Wake.PROBE, LinkPolicy.onWake(true, edge - 1, 0, skip))
    }

    // debug 群日志里每次闹钟都读到 EOF: 空闲超过 100 秒的连接已被边缘回收, 直接重建不再等 pong
    @Test fun wakeReconnectsAfterEdgeReclaim() {
        assertEquals(Wake.RECONNECT, LinkPolicy.onWake(true, edge, 0, skip))
        assertEquals(Wake.RECONNECT, LinkPolicy.onWake(true, Constants.WATCHDOG_INTERVAL_MS, 0, skip))
    }

    @Test fun wakeWhileOffline() {
        assertEquals(Wake.WAIT, LinkPolicy.onWake(false, edge * 10, Constants.CONNECT_STALL_MS, skip))
        assertEquals(Wake.RECONNECT, LinkPolicy.onWake(false, 0, Constants.CONNECT_STALL_MS + 1, skip))
    }

    @Test fun keepAliveWaitsUntilIdle() {
        assertEquals(false to skip - 30_000, LinkPolicy.keepAlive(30_000))
    }

    @Test fun keepAlivePingsBeforeEdge() {
        assertEquals(true to skip, LinkPolicy.keepAlive(skip))
        assertEquals(true to skip, LinkPolicy.keepAlive(edge - 1))
    }

    // 深睡醒来已超过上限: 不发也不重连, 交给看门狗, 免得短暂唤醒里反复建连
    @Test fun keepAliveLeavesDeadConnectionToWatchdog() {
        assertEquals(false to skip, LinkPolicy.keepAlive(edge))
        assertEquals(false to skip, LinkPolicy.keepAlive(edge * 30))
    }

    @Test fun keepAliveIntervalStaysUnderEdge() {
        assertTrue(Constants.LINK_KEEPALIVE_MS < Constants.EDGE_IDLE_MS)
        assertTrue(Constants.WATCHDOG_INTERVAL_MS > Constants.EDGE_IDLE_MS)
    }

    @Test fun idleClosedClassifiesReclaim() {
        assertTrue(LinkPolicy.idleClosed(edge))
        assertFalse(LinkPolicy.idleClosed(edge - 1))
    }

    @Test fun replayNotifiesMissedEvents() {
        val now = 1_000_000_000L
        assertTrue(LinkPolicy.notifyReplay(since = 42, resync = false, evTs = now - 60_000, now = now, notified = 0))
    }

    @Test fun replayStaysQuietOnFirstSyncResyncOldOrFlood() {
        val now = 1_000_000_000L
        assertFalse(LinkPolicy.notifyReplay(0, false, now, now, 0))
        assertFalse(LinkPolicy.notifyReplay(42, true, now, now, 0))
        assertFalse(LinkPolicy.notifyReplay(42, false, now - Constants.REPLAY_NOTIFY_MAX_AGE_MS - 1, now, 0))
        assertFalse(LinkPolicy.notifyReplay(42, false, now, now, Constants.REPLAY_NOTIFY_MAX))
    }

    @Test fun backoffDoublesUpToForegroundCap() {
        val b = LinkPolicy.Backoff { 0.0 }
        val waits = (1..10).map { b.next(background = false) }
        assertEquals(Constants.RECONNECT_MIN_MS, waits.first())
        assertEquals(Constants.RECONNECT_MIN_MS * 2, waits[1])
        assertEquals(Constants.RECONNECT_MAX_MS, waits.last())
        assertTrue(waits.zipWithNext().all { (a, c) -> c >= a })
    }

    @Test fun backoffBackgroundCapIsLonger() {
        val b = LinkPolicy.Backoff { 0.0 }
        repeat(20) { b.next(background = true) }
        assertEquals(Constants.RECONNECT_BG_MAX_MS, b.next(true))
        // 回到前台立即收回到前台上限
        assertEquals(Constants.RECONNECT_MAX_MS, b.next(false))
    }

    @Test fun backoffResets() {
        val b = LinkPolicy.Backoff { 0.0 }
        repeat(5) { b.next(false) }
        b.reset()
        assertEquals(Constants.RECONNECT_MIN_MS, b.next(false))
    }

    @Test fun backoffAddsUpToHalfJitter() {
        assertEquals(Constants.RECONNECT_MIN_MS * 3 / 2, LinkPolicy.Backoff { 1.0 }.next(false))
        val b = LinkPolicy.Backoff()
        repeat(50) {
            val w = b.next(false)
            assertTrue(w >= Constants.RECONNECT_MIN_MS && w <= Constants.RECONNECT_MAX_MS * 3 / 2)
        }
    }

    // #1208: 补拉超限的结束态也要交给通知层, 只是不响, 否则常驻的插件卡永远挂着
    @Test fun replayOverLimitStillSettles() {
        assertEquals(LinkPolicy.Replay.LIVE, LinkPolicy.replay(replayed = false, allowed = false))
        assertEquals(LinkPolicy.Replay.NOTIFY, LinkPolicy.replay(replayed = true, allowed = true))
        val over = LinkPolicy.notifyReplay(1, false, 0, Constants.REPLAY_NOTIFY_MAX_AGE_MS + 1, 0)
        assertEquals(LinkPolicy.Replay.SETTLE, LinkPolicy.replay(replayed = true, allowed = over))
    }

    // #1208: 同群连发窗口内只弹一次, @ 我的照弹, 过了窗口再弹
    @Test fun messageAlertsOncePerWindow() {
        val w = Constants.NOTIFY_REALERT_MS
        assertTrue(LinkPolicy.alertAgain(null, 1_000, mentionsMe = false))
        assertFalse(LinkPolicy.alertAgain(1_000, 1_000 + w - 1, mentionsMe = false))
        assertTrue(LinkPolicy.alertAgain(1_000, 1_000 + w - 1, mentionsMe = true))
        assertTrue(LinkPolicy.alertAgain(1_000, 1_000 + w, mentionsMe = false))
    }

    // #1208: 进行中的插件卡有兜底超时, 倒计时的到点后再留一会
    @Test fun liveCardsTimeOut() {
        assertEquals(Constants.LIVE_TIMEOUT_MS, LinkPolicy.liveTimeout(null, 0))
        assertEquals(Constants.LIVE_TIMEOUT_MS, LinkPolicy.liveTimeout(500, 1_000))
        assertEquals(60_000 + Constants.LIVE_AFTER_UNTIL_MS, LinkPolicy.liveTimeout(61_000, 1_000))
    }

    // #23111: 只 ack 服务端真在等的 (会响, 实时, 按提醒设置会提醒); 提醒设置没拿到时照旧 ack
    @Test fun ackOnlyWhatServerWaitsFor() {
        assertTrue(LinkPolicy.needsAck(ringing = true, replayed = false, quiet = false, rulesKnown = true))
        assertFalse(LinkPolicy.needsAck(ringing = false, replayed = false, quiet = false, rulesKnown = true))
        assertFalse("补拉的早过了 1.5 秒", LinkPolicy.needsAck(ringing = true, replayed = true, quiet = false, rulesKnown = true))
        assertFalse("按提醒设置不提醒, 服务端没等", LinkPolicy.needsAck(ringing = true, replayed = false, quiet = true, rulesKnown = true))
        assertTrue("提醒设置还没拿到: 宁可多 ack", LinkPolicy.needsAck(ringing = true, replayed = false, quiet = true, rulesKnown = false))
    }

    // 后台安静 (#2224): 界面全走了才让服务端停发界面帧, 第一个界面回来立刻恢复, 中间增减不重复发
    @Test fun quietTurnsOnlyAtEdges() {
        assertEquals(true, LinkPolicy.quietTurn(1, 0))
        assertEquals(false, LinkPolicy.quietTurn(0, 1))
        assertNull(LinkPolicy.quietTurn(1, 2))
        assertNull(LinkPolicy.quietTurn(2, 1))
        assertNull(LinkPolicy.quietTurn(0, 0))
    }

    @Test fun quietFrameMatchesProtocol() {
        val on = JSONObject(Frames.quiet(true))
        assertEquals("quiet", on.getString("t"))
        assertTrue(on.getBoolean("on"))
        assertFalse(JSONObject(Frames.quiet(false)).getBoolean("on"))
    }
}
