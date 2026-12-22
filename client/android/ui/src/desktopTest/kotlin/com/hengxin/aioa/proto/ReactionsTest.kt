package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

// 代替安卓的 ServerFrame.Msg: 只要 seq 与 reactions 原文
private data class M(val seq: Long, val rx: String?)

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

    private fun replace(l: List<M>, seq: Long, raw: String?) = Reactions.replace(l, seq, raw, { it.seq }, { it.rx }) { m, r -> m.copy(rx = r) }
    private fun refetched(l: List<M>, fresh: List<M>) = Reactions.refetched(l, fresh, { it.seq }, { it.rx }) { m, r -> m.copy(rx = r) }

    @Test fun 议题页收帧按seq换上() {
        val loaded = listOf(M(41, null), M(42, raw), M(43, null))
        val f = Reactions.frame(JSONObject("""{"t":"reaction","channel":"g1","seq":43,"reactions":[{"emoji":"🎉","users":[{"id":"u2","name":"小红"}]}]}"""))!!
        val on = replace(loaded, f.seq, f.raw)
        assertEquals("🎉", Reactions.parse(on[2].rx).single().emoji)
        assertEquals(loaded.take(2), on.take(2))
        // 取消到空的帧把这条清掉; 不在议题里的 seq 与没变时原样返回
        val off = Reactions.frame(JSONObject("""{"t":"reaction","channel":"g1","seq":42,"reactions":[]}"""))!!
        assertNull(replace(on, off.seq, off.raw)[1].rx)
        assertSame(on, replace(on, 99, raw))
        assertSame(on, replace(on, 43, f.raw))
    }

    @Test fun 重拉历史覆盖与清空() {
        val stale = listOf(M(1, raw), M(2, null), M(3, raw))
        val pulled = listOf(M(1, null), M(2, """[{"emoji":"👀","users":[{"id":"u1","name":"小明"}]}]"""), M(9, raw))
        val out = refetched(stale, pulled)
        // 离线时被取消的清掉, 离线时新贴的补上, 没拉到的不动, 新来的不在这里加
        assertNull(out[0].rx)
        assertEquals("👀", Reactions.parse(out[1].rx).single().emoji)
        assertEquals(raw, out[2].rx)
        assertEquals(listOf(1L, 2L, 3L), out.map { it.seq })
        // 消息库那份: 同一条按新拉到的写附加列, 没带就去掉, 别的键留着
        val stored = Reactions.withExtra("""{"kb":[1]}""", raw)
        assertEquals("""{"kb":[1]}""", Reactions.withExtra(stored, pulled[0].rx))
        assertEquals(1, JSONObject(Reactions.withExtra(stored, pulled[1].rx)!!).getJSONArray("reactions").length())
    }
}
