package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.ANIME_AVATAR_COUNT
import com.hengxin.aioa.kit.MASCOT_COUNT
import com.hengxin.aioa.kit.builtinAvatar
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 头像统一 (#2123): 安卓不算哈希, 只画服务端下发的 shown; 这里核协议常量, builtin 文件名映射与 shown / from 解析, 样例与服务端读同一份 resolve.json。 */
class AvatarTest {
    private val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
    private val drawable = File(root, "client/android/ui/src/commonMain/composeResources/drawable")

    @Test
    fun protocolConstantsMatch() {
        val ts = File(root, "protocol/src/v1/avatar.ts").readText()
        fun num(name: String) = Regex("export const $name = (\\d+);").find(ts)!!.groupValues[1].toInt()
        fun str(name: String) = Regex("export const $name = \"([^\"]+)\";").find(ts)!!.groupValues[1]
        assertEquals(num("ANIME_SPAN"), AvatarModel.ANIME_SPAN)
        assertEquals(num("MASCOT_SPAN"), AvatarModel.MASCOT_SPAN)
        assertEquals(num("AVATAR_PACK_NAME_MAX"), AvatarModel.PACK_NAME_MAX)
        assertEquals(num("AVATAR_PACK_ITEMS_MAX"), AvatarModel.PACK_ITEMS_MAX)
        assertEquals(str("ANIME_PACK"), AvatarModel.ANIME_PACK)
        assertEquals(str("MASCOT_PACK"), AvatarModel.MASCOT_PACK)
        assertEquals(str("USER_PACK_PREFIX"), AvatarModel.USER_PACK_PREFIX)
        assertEquals(str("CHAT_SYNC_AVATARS"), AvatarModel.TOPIC)
        assertEquals(str("POINT_AVATAR_RESOLVE"), AvatarModel.POINT_RESOLVE)
        assertEquals(str("POINT_UI_SETTINGS_AVATARS"), AvatarModel.POINT_SETTINGS)
        assertEquals(str("PATH_AVATAR_STATE").removePrefix("/"), AvatarModel.PATH_STATE)
        assertEquals(str("PATH_AVATAR_LOCAL").removePrefix("/"), AvatarModel.PATH_LOCAL)
        // 内置张数与两端资源一致
        assertEquals(AvatarModel.ANIME_SPAN, ANIME_AVATAR_COUNT)
        assertEquals(AvatarModel.MASCOT_SPAN, MASCOT_COUNT)
    }

    @Test
    fun builtinItemsMapToBundledFiles() {
        assertEquals("anime_avatar_07.webp", AvatarModel.builtinFile("anime/07"))
        assertEquals("ca_avatar_03.webp", AvatarModel.builtinFile("mascot/03"))
        assertEquals("ca_avatar_12.webp", AvatarModel.builtinFile("mascot/12"))
        assertNull(AvatarModel.builtinFile("mascot/13"))
        assertNull(AvatarModel.builtinFile("anime/00"))
        assertNull(AvatarModel.builtinFile("anime/62"))
        assertNull(AvatarModel.builtinFile("cats/01"))
        assertNull(AvatarModel.builtinFile("anime/7"))
        // 协议内置包每一张都有资源, kit 的映射与 proto 同号
        for (p in AvatarModel.BUILTIN_PACKS) for (item in p.items) {
            val f = AvatarModel.builtinFile(item)!!
            assertTrue(File(drawable, f).exists(), "$item -> $f")
            val (dir, i) = AvatarModel.builtinAsset(item)!!
            assertEquals(builtinAvatar(item)?.dir, dir)
            assertEquals(builtinAvatar(item)?.index, i)
        }
        assertNull(builtinAvatar("mascot/13"))
    }

    @Test
    fun resolveFixtureShownAndFromParse() {
        val doc = JSONObject(File(root, "protocol/fixtures/avatar-ref/resolve.json").readText())
        val cases = doc.getJSONArray("cases")
        assertTrue(cases.length() > 0)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val name = c.getString("name")
            val out = c.getJSONObject("out")
            val so = out.getJSONObject("shown")
            val shown = AvatarModel.shown(so)
            when {
                so.has("img") -> assertEquals(AvatarShown.Img(so.getString("img")), shown, name)
                so.has("builtin") -> {
                    assertEquals(AvatarShown.Builtin(so.getString("builtin")), shown, name)
                    assertTrue(File(drawable, AvatarModel.builtinFile(so.getString("builtin"))!!).exists(), name)
                }
                else -> assertEquals(AvatarShown.None, shown, name)
            }
            // 往返: 再编回去与样例同形
            assertTrue(so.similar(AvatarModel.shownJson(shown!!)), name)
            val fo = out.getJSONObject("from")
            val from = AvatarModel.from(fo)
            assertEquals(fo.getString("via"), from.via, name)
            assertEquals(fo.optString("pack").ifEmpty { null }, from.pack, name)
            assertEquals(fo.optString("item").ifEmpty { null }, from.item, name)
            assertEquals(fo.optBoolean("photo"), from.photo, name)
            // 输入里的 ref 也能解析回同形
            val inp = c.getJSONObject("in")
            for (k in listOf("own", "follow")) inp.optJSONObject(k)?.let { r ->
                assertTrue(r.similar(AvatarModel.refJson(AvatarModel.ref(r)!!)), "$name $k")
            }
        }
    }

    @Test
    fun missingShownKeepsOldPathAndBadBuiltinFallsBack() {
        assertNull(AvatarModel.shownIn(JSONObject("{}"), "shown"))
        assertNull(AvatarModel.shownIn(null, "shown"))
        assertEquals(AvatarShown.None, AvatarModel.shownIn(JSONObject("""{"shown":{}}"""), "shown"))
        assertEquals(AvatarShown.None, AvatarModel.shown(JSONObject("""{"builtin":"cats/01"}""")))
        assertEquals(AvatarShown.Img("p9"), AvatarModel.shownIn(JSONObject("""{"face":{"img":"p9"}}"""), "face"))
    }

    @Test
    fun holdersAndSources() {
        assertNull(AvatarModel.parseHolder("acct:gw1/acc 1"))
        assertEquals("acct:gw1/a1", AvatarModel.parseHolder(AvatarModel.acct("gw1", "a1")))
        assertNull(AvatarModel.parseHolder("acct:gw1"))
        assertEquals("grant:g1", AvatarModel.holderOfSource("ctx:g1"))
        assertEquals("src:poll.9k2", AvatarModel.holderOfSource("poll.9k2"))
        assertEquals(AvatarModel.KIND_GATEWAY, AvatarModel.kindOf("acct:gw/a"))
        assertEquals(AvatarModel.KIND_AGENT, AvatarModel.kindOf("grant:x"))
        assertEquals(AvatarModel.KIND_SENDER, AvatarModel.kindOf("src:x"))
    }

    @Test
    fun localMascotsReportOnlyThisGatewaysAccounts() {
        val local = mapOf("a1" to 0, "a2" to 11, "a3" to 12, "other" to 3)
        val posts = AvatarModel.localPosts(local, "hark", listOf("a1", "a2", "a3", "a4"))
        assertEquals(listOf(AvatarLocalPost("acct:hark/a1", "mascot/01"), AvatarLocalPost("acct:hark/a2", "mascot/12")), posts)
        assertTrue(JSONObject("""{"holder":"acct:hark/a1","item":"mascot/01"}""").similar(AvatarModel.localPost(posts[0])))
    }

    @Test
    fun stateDecodesAndTexts() {
        val st = AvatarModel.state(JSONObject(STATE))
        assertEquals(3, st.packs.size)
        assertEquals(AvatarModel.ANIME_PACK, st.defaults[AvatarModel.KIND_AGENT])
        assertNull(st.defaults[AvatarModel.KIND_SENDER])
        assertEquals(3, st.holders.size)
        val g = st.holder("acct:hark/acct-hark-01")!!
        assertEquals(AvatarShown.Builtin("mascot/12"), g.shown)
        assertEquals("看板娘 #12 · 默认", AvatarModel.fromText(g, st))
        val t = st.holder("grant:t2")!!
        assertEquals(AvatarRef.Pick("user.cats", "img-c3"), t.ref)
        assertEquals("猫猫组 #3", AvatarModel.fromText(t, st))
        assertEquals("跟网关账号", AvatarModel.fromText(st.holder("grant:t1")!!, st).substringBefore(" ·"))
        assertEquals(listOf("acct:hark/acct-hark-01"), st.conflicts)
        assertEquals(1, st.usedOf("user.cats").size)
        // 只给网关的包不出现在接入 Agent 的选择里
        assertEquals(listOf(AvatarModel.ANIME_PACK, "user.cats"), st.packsFor(AvatarModel.KIND_AGENT).map { it.id })
        assertTrue(JSONObject("""{"holder":"grant:t2","ref":null}""").similar(AvatarModel.refPut("grant:t2", null)))
        assertTrue(JSONObject("""{"kind":"sender","pack":null}""").similar(AvatarModel.defaultsPut(AvatarModel.KIND_SENDER, null)))
    }

    private companion object {
        const val STATE = """{
          "packs": [
            {"id":"builtin.anime","name":"二次元","source":"builtin","for":"agent","items":["anime/01","anime/02"],"hashSpan":61},
            {"id":"builtin.mascot","name":"看板娘","source":"builtin","for":"gateway","items":["mascot/01","mascot/02","mascot/03","mascot/04","mascot/05","mascot/06","mascot/07","mascot/08","mascot/09","mascot/10","mascot/11","mascot/12"],"hashSpan":12},
            {"id":"user.cats","name":"猫猫组","source":"user","for":"any","items":["img-c1","img-c2","img-c3"],"at":1766800000000}
          ],
          "defaults": {"agent":"builtin.anime","gateway":"builtin.mascot","sender":null},
          "holders": [
            {"holder":"acct:hark/acct-hark-01","kind":"gateway","name":"Hark · 主号","where":"hark","shown":{"builtin":"mascot/12"},"from":{"via":"default","pack":"builtin.mascot","item":"mascot/12"}},
            {"holder":"grant:t1","kind":"agent","name":"前端开发-小像","follows":"acct:hark/acct-hark-01","shown":{"builtin":"mascot/12"},"from":{"via":"follow","pack":"builtin.mascot","item":"mascot/12"}},
            {"holder":"grant:t2","kind":"agent","name":"Claude Code","ref":{"pack":"user.cats","item":"img-c3"},"shown":{"img":"img-c3"},"from":{"via":"own","pack":"user.cats","item":"img-c3"}},
            {"holder":"bad","kind":"agent","name":"x","shown":{}}
          ],
          "conflicts": ["acct:hark/acct-hark-01"],
          "canEdit": true
        }"""
    }
}
