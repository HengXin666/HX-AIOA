package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 通知头像补图 (#468): 先用兜底弹出, 缺图的真人后台问服务端, 图到了才静默重发同一条; 换头像的帧更新记下的头像; Agent 画自己的图或与 App 同一张二次元 (#1839)。 */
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
    fun agentWithKnownPictureButNoFileIsFetched() {
        // Agent 的图 id 随推送信封记进索引 (#1839), 本机没文件的补下; 不知道 id 的 Agent 不问 (画二次元兜底)
        val known = setOf("ctx:g1", "agent:k1", "ctx:g2")
        val have = setOf("ctx:g2")
        val sids = listOf("ctx:g1", "agent:k1", "ctx:g2", "ctx:g3", "user:u_b", "ctx:g1")
        assertEquals(listOf("ctx:g1", "agent:k1", "user:u_b"), FaceFill.missing(sids, known = { it in known }) { it in have })
    }

    @Test
    fun agentSendersAreRecognisedByTypeOrCtxId() {
        assertTrue(FaceFill.isAgent("ctx", "ctx:g1"))
        assertTrue(FaceFill.isAgent("agent", "src_a"))
        assertTrue(FaceFill.isAgent(null, "ctx:g1"))
        assertFalse(FaceFill.isAgent(null, "user:u_a"))
        assertFalse(FaceFill.isAgent("github", "github"))
    }

    @Test
    fun agentFallbackPicksSameAnimePictureAsProtocol() {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
        val doc = JSONObject(File(root, "protocol/fixtures/anime-avatar/index.json").readText())
        assertEquals(doc.getInt("count"), FaceFill.ANIME_COUNT)
        val rows = doc.getJSONArray("rows")
        for (i in 0 until rows.length()) {
            val r = rows.getJSONObject(i)
            val seed = r.getString("seed")
            assertEquals(r.getInt("index"), FaceFill.animeIndex(seed), "种子 $seed")
            val asset = FaceFill.animeAsset(seed)
            assertEquals("anime_avatar_%02d.webp".format(r.getInt("index") + 1), asset.substringAfterLast('/'))
            assertTrue(File(root, "client/android/ui/src/commonMain/composeResources/drawable/" + asset.substringAfterLast('/')).exists(), asset)
        }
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
