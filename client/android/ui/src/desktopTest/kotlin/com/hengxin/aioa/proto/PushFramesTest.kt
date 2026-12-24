package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 推送代替轮询 (#1169): 帧名与协议一致, mention_status 解码与替换, 重连只补取在等的, workspace_update 命中绑定才重取
class PushFramesTest {
    private val frames = File("../../../protocol/src/v1/frames.ts").readText()
    private val ca = File("../../../protocol/src/v1/plugin-cloud-agent.ts").readText()
    private val a = MentionDelivery("ctx:a", "Hark", MentionState.WAITING)
    private val b = MentionDelivery("agent:k1", "巡群", MentionState.DELIVERED)

    @Test fun 帧名与协议逐字一致() {
        assertTrue("MENTION_STATUS_FRAME = \"${PushFrames.MENTION_STATUS}\"" in frames)
        assertTrue("CTX_GRANT_FRAME = \"${PushFrames.CTX_GRANT}\"" in frames)
        assertTrue("WORKSPACE_UPDATE_FRAME = \"${PushFrames.WORKSPACE_UPDATE}\"" in frames)
        assertTrue("CA_REPLY_FRAME = \"${PushFrames.CA_REPLY}\"" in ca)
    }

    @Test fun mention_status的item照列表项解码() {
        val o = JSONObject("""{"t":"mention_status","channel":"c_x","seq":42,"item":{"id":"ctx:a","name":"Hark","state":"replied"}}""")
        assertEquals(MentionDelivery("ctx:a", "Hark", MentionState.REPLIED), MentionDeliveries.item(o.getJSONObject("item")))
        assertNull(MentionDeliveries.item(JSONObject("""{"id":"ctx:a","state":"bogus"}""")), "认不出的状态丢掉")
        assertNull(MentionDeliveries.item(JSONObject("""{"state":"waiting"}""")), "没 id 丢掉")
    }

    @Test fun 本条的推送直接替换_不重取() {
        val now = MentionDelivery("ctx:a", "Hark", MentionState.DELIVERED)
        val r = MentionDeliveries.onPush(listOf(a, b), seq = 42, at = 42, item = now)
        assertEquals(listOf(now, b), r.items)
        assertFalse(r.refetch)
    }

    @Test fun 同一Agent更晚那条变了而本条还在等_重取一次() {
        val later = MentionDelivery("ctx:a", "Hark", MentionState.DELIVERED)
        val r = MentionDeliveries.onPush(listOf(a, b), seq = 42, at = 50, item = later)
        assertEquals(listOf(a, b), r.items, "更晚那条不替换本条")
        assertTrue(r.refetch)
        assertFalse(MentionDeliveries.onPush(listOf(a, b), 42, 50, MentionDelivery("agent:k1", "巡群", MentionState.REPLIED)).refetch, "本条已送达不重取")
        assertFalse(MentionDeliveries.onPush(listOf(a, b), 42, 50, MentionDelivery("ctx:z", "别的", MentionState.DELIVERED)).refetch, "本条没 @ 它不重取")
        assertFalse(MentionDeliveries.onPush(listOf(a, b), 42, 30, later).refetch, "更早那条不重取")
        assertFalse(MentionDeliveries.onPush(null, 42, 50, later).refetch, "还没读到不重取, 等首读")
    }

    @Test fun 读回来时推过的盖在上面() {
        val pushed = mapOf("ctx:a" to MentionDelivery("ctx:a", "Hark", MentionState.REPLIED))
        assertEquals(listOf(pushed.getValue("ctx:a"), b), MentionDeliveries.merge(listOf(a, b), pushed))
    }

    @Test fun 重连只给还在等的补取() {
        assertTrue(MentionDeliveries.onReconnect(listOf(a, b)))
        assertFalse(MentionDeliveries.onReconnect(listOf(b)), "都落定了不取")
        assertFalse(MentionDeliveries.onReconnect(emptyList()))
        assertTrue(MentionDeliveries.onReconnect(null), "没读到过要取")
    }

    @Test fun workspace_update命中本群映射的绑定才重取() {
        val m = WsMapping("m1", MappingLevel.ROOM, "c_x", "conn-1", "ws-1", "u1", 0, listOf(WsBind("conn-1", "ws-1"), WsBind("conn-2", "ws-9")))
        assertTrue(PushFrames.workspaceHit(m, "conn-2"), "第二个绑定也算")
        assertFalse(PushFrames.workspaceHit(m, "conn-3"))
        assertFalse(PushFrames.workspaceHit(null, "conn-1"), "没映射不取")
        assertFalse(PushFrames.workspaceHit(m, ""))
    }

    @Test fun 接入窗口授权对上id才重读() {
        assertTrue(PushFrames.grantHit("ctx_1", joinedRef = "ctx_1"))
        assertTrue(PushFrames.grantHit("ctx_1", openedId = "ctx_1"))
        assertFalse(PushFrames.grantHit("ctx_1", joinedRef = "ctx_2", openedId = "ctx_3"))
        assertFalse(PushFrames.grantHit("", joinedRef = ""))
    }

    @Test fun 事件流忙闲换成状态词() {
        assertEquals(PushFrames.WORKING, PushFrames.busyStatus(PushFrames.UNREAD, true))
        assertEquals(PushFrames.UNREAD, PushFrames.busyStatus(PushFrames.UNREAD, false), "有未读的闲下来仍是有未读")
        assertEquals(PushFrames.IDLE, PushFrames.busyStatus(PushFrames.WORKING, false))
        assertTrue(PushFrames.sameTarget("ag", null, "ag", "acc"), "事件没带账号只认 Agent")
        assertFalse(PushFrames.sameTarget("ag", "acc2", "ag", "acc"))
    }
}
