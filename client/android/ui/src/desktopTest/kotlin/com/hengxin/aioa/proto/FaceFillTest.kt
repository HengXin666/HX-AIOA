package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 通知头像补图 (#468): 先用人形弹出, 缺图的真人后台问服务端, 图到了才静默重发同一条; 换头像的帧更新记下的头像。 */
class FaceFillTest {
    @Test
    fun onlyPeopleWithoutLocalPictureAreAsked() {
        val have = setOf("user:u_a")
        val sids = listOf("user:u_a", "user:u_b", null, "agent:k1", "github", "user:u_b", "user:u_c")
        assertEquals(listOf("user:u_b", "user:u_c"), FaceFill.missing(sids) { it in have })
    }

    @Test
    fun nothingMissingMeansNoFetch() {
        assertEquals(emptyList(), FaceFill.missing(listOf("user:u_a", "agent:k1")) { true })
    }

    @Test
    fun repostOnlyWhenSomeoneGotAPicture() {
        val missing = listOf("user:u_b", "user:u_c")
        assertTrue(FaceFill.repost(missing) { it == "user:u_c" })
        // 服务端也没有图: 不重发, 也就没有第二次提醒
        assertFalse(FaceFill.repost(missing) { false })
        assertFalse(FaceFill.repost(emptyList()) { true })
    }

    @Test
    fun faceChangeFrameKeysBySenderAndKeepsRemovals() {
        val frame = JSONObject("""{"t":"chat_sync","topic":"faces","faces":{"u_a":"face_a2","u_b":""}}""")
        assertEquals(mapOf("user:u_a" to "face_a2", "user:u_b" to ""), FaceFill.changes(frame))
        assertEquals(emptyMap(), FaceFill.changes(JSONObject("""{"t":"chat_sync","topic":"chats"}""")))
    }
}
