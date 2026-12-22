package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 表情反应 (#999): 解码, reaction 帧, 乐观切换与消息库附加列, 同协议 reaction.ts applyReaction 与 Web react-model.ts。 */
class ReactionsTest {
    private val raw = """[{"emoji":"👍","users":[{"id":"u1","name":"小明"},{"id":"me","name":"HX"}]},{"emoji":"🎉","users":[{"id":"u2"}]},{"emoji":"","users":[{"id":"u3","name":"x"}]},{"emoji":"👀","users":[]}]"""
    private val me = ReactUser("me", "HX")

    @Test fun 解码丢坏项名字缺了用id() {
        val l = Reactions.parse(raw)
        assertEquals(listOf("👍", "🎉"), l.map { it.emoji })
        assertEquals("u2", l[1].users[0].name)
        assertTrue(l[0].mine("me"))
        assertFalse(l[1].mine("me"))
        assertEquals(emptyList(), Reactions.parse(null))
        assertEquals(emptyList(), Reactions.parse("not json"))
    }

    @Test fun 推送帧取消到空为null() {
        val f = Reactions.frame(JSONObject("""{"t":"reaction","channel":"g1","seq":42,"reactions":$raw}"""))!!
        assertEquals("g1", f.channel)
        assertEquals(42L, f.seq)
        assertEquals(2, Reactions.parse(f.raw).size)
        assertNull(Reactions.frame(JSONObject("""{"t":"reaction","channel":"g1","seq":42,"reactions":[]}"""))!!.raw)
        assertNull(Reactions.frame(JSONObject("""{"t":"reaction","channel":"g1"}""")))
    }

    @Test fun 点一下贴上或取消() {
        val l = Reactions.parse(raw)
        assertFalse(Reactions.willAdd(l, "👍", "me"))
        val off = Reactions.toggle(l, "👍", me)
        assertEquals(listOf("u1"), off[0].users.map { it.id })
        val on = Reactions.toggle(off, "👍", me)
        assertEquals(listOf("u1", "me"), on[0].users.map { it.id })
        val fresh = Reactions.toggle(l, "🙏", me)
        assertEquals("🙏", fresh.last().emoji)
        assertTrue(Reactions.willAdd(l, "🙏", "me"))
        // 最后一人取消: 整种去掉, 全去光时原文为 null
        val solo = Reactions.toggle(emptyList(), "❤️", me)
        assertEquals(emptyList(), Reactions.toggle(solo, "❤️", me))
        assertNull(Reactions.toRaw(emptyList()))
        assertEquals(solo, Reactions.parse(Reactions.toRaw(solo)))
    }

    @Test fun 谁贴了文字() {
        val l = Reactions.parse(raw)
        assertEquals("小明, 你 贴了 👍", Reactions.whoLine(l[0], "me"))
        val many = Reaction("👍", (1..12).map { ReactUser("u$it", "人$it") })
        assertTrue(Reactions.whoLine(many, null).endsWith("人10 等 12 人 贴了 👍"))
    }

    @Test fun 附加列换上与去掉() {
        val x = Reactions.withExtra("""{"kb":[1]}""", Reactions.toRaw(listOf(Reaction("👍", listOf(me)))))!!
        assertEquals(1, JSONObject(x).getJSONArray("reactions").length())
        assertEquals(1, JSONObject(x).getJSONArray("kb").length())
        assertEquals("""{"kb":[1]}""", Reactions.withExtra(x, null))
        assertNull(Reactions.withExtra("""{"reactions":[]}""", null))
        assertEquals(1, JSONObject(Reactions.withExtra(null, """[{"emoji":"🎉","users":[{"id":"a","name":"a"}]}]""")!!).getJSONArray("reactions").length())
    }
}
