package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** 琉璃聊天的分组与行内 Markdown (qqnt-liuli-theme renderer/index.js 的同一套规则)。 */
class LiuliChatTest {
    private val a = Who("a", "林木", WhoKind.Person, Color.Red)
    private val b = Who("b", "小满", WhoKind.Person, Color.Blue)
    private val me = Who("me", "真白", WhoKind.Me, Color.Green)

    private fun msg(id: String, who: Who, time: String = "20:00", divider: String? = null, notice: Boolean = false) = ChatMsg(id, who, id, time, divider = divider, notice = notice)

    @Test
    fun 连发成组_首中尾与单条() {
        val msgs = listOf(msg("1", a), msg("2", a), msg("3", a), msg("4", b), msg("5", me), msg("6", me))
        assertEquals(listOf(ChatGroup.First, ChatGroup.Mid, ChatGroup.Last, ChatGroup.Single, ChatGroup.First, ChatGroup.Last), chatGroups(msgs))
    }

    @Test
    fun 分隔行与系统行断开分组() {
        val msgs = listOf(msg("1", a), msg("2", a, divider = "昨天 20:15"), msg("3", a, time = "20:01"), msg("4", a, notice = true), msg("5", a))
        assertEquals(listOf(ChatGroup.Single, ChatGroup.First, ChatGroup.Last, ChatGroup.Single, ChatGroup.Single), chatGroups(msgs))
    }

    @Test
    fun 隔五分钟自动出分隔并断组() {
        val msgs = listOf(msg("1", a, "20:00"), msg("2", a, "20:04"), msg("3", a, "20:09"))
        assertEquals(listOf("20:00", null, "20:09"), chatDividers(msgs))
        assertEquals(listOf(ChatGroup.First, ChatGroup.Last, ChatGroup.Single), chatGroups(msgs))
    }

    @Test
    fun 跨零点按一天补齐再比() {
        val msgs = listOf(msg("1", a, "23:58"), msg("2", a, "00:01"), msg("3", a, "00:30"))
        assertEquals(listOf("23:58", null, "00:30"), chatDividers(msgs))
    }

    @Test
    fun 静排法隔三十分钟才出分隔首条不出() {
        // #2567: 新稿 v5 一段对话里不出时间行; 隔半小时或跨天才出, 插件明写的照出
        val msgs = listOf(msg("1", a, "21:01"), msg("2", a, "21:07"), msg("3", a, "21:40"), msg("4", a, "21:41", divider = "昨天 20:15"), msg("5", a, "09:00"))
        assertEquals(listOf(null, null, "21:40", "昨天 20:15", "09:00"), chatDividers(msgs, STILL_GAP_MIN, first = false))
    }

    @Test
    fun 剧透套在粗体里() {
        val d = parseInline("**前 ||答案|| 后**")
        assertEquals("前 答案 后", d.text)
        assertEquals(setOf(InlineMark.Bold, InlineMark.Spoiler), d.spans.map { it.mark }.toSet())
    }

    @Test
    fun 头像与名字只在组首() {
        assertEquals(listOf(true, true, false, false), ChatGroup.entries.map { it.showsName })
        assertEquals(listOf(true, true, false, false), ChatGroup.entries.map { it.showsAvatar })
    }

    @Test
    fun 粗体与行内代码去掉标记() {
        val d = parseInline("今晚 **8 点** 一起过一遍 `v1.2` 的改动")
        assertEquals("今晚 8 点 一起过一遍 v1.2 的改动", d.text)
        assertEquals(listOf("8 点" to InlineMark.Bold, "v1.2" to InlineMark.Code), d.spans.map { d.text.substring(it.start, it.end) to it.mark })
    }

    @Test
    fun 剧透斜体删除线() {
        val d = parseInline("结论 ||圆角改到 16|| 和 *两处* ~~0.5~~")
        assertEquals("结论 圆角改到 16 和 两处 0.5", d.text)
        assertEquals(
            listOf("圆角改到 16" to InlineMark.Spoiler, "两处" to InlineMark.Italic, "0.5" to InlineMark.Strike),
            d.spans.map { d.text.substring(it.start, it.end) to it.mark },
        )
    }

    @Test
    fun 后面的规则照样作用在代码里_同字符串替换() {
        val d = parseInline("`**x**`")
        assertEquals("x", d.text)
        assertEquals(setOf(InlineMark.Code, InlineMark.Bold), d.spans.map { it.mark }.toSet())
        assertTrue(d.spans.all { it.start == 0 && it.end == 1 })
    }

    @Test
    fun 没有标记原样() {
        val d = parseInline("2 * 3 = 6, a|b")
        assertEquals("2 * 3 = 6, a|b", d.text)
        assertTrue(d.spans.isEmpty())
    }

    @Test
    fun at_我_全体_别人() {
        fun marks(s: String) = parseInline(s, "真白").let { d -> d.spans.map { d.text.substring(it.start, it.end) to it.mark } }
        assertEquals(listOf("@真白" to InlineMark.AtMe), marks("@真白 看下"))
        assertEquals(listOf("@全体成员" to InlineMark.AtMe), marks("@全体成员 开会"))
        assertEquals(listOf("@林木" to InlineMark.AtOther), marks("好的 @林木 你来"))
        assertEquals(emptyList(), marks("邮箱 a@b.com"))
        assertEquals(listOf("@x" to InlineMark.Code), marks("`@x`"))
    }

    @Test
    fun at到人只占名字_紧跟中文_序号_全角_标点() {
        fun at(src: String) = parseInline(src, names = listOf("Heng_Xin", "Hark 2")).let { d -> d.spans.filter { it.mark == InlineMark.AtOther }.map { d.text.substring(it.start, it.end) } }
        assertEquals(listOf("@Heng_Xin"), at("@Heng_Xin验收"))
        assertEquals(listOf("@Heng_Xin#2"), at("@Heng_Xin#2验收"))
        assertEquals(listOf("＠Heng_Xin"), at("＠Heng_Xin 看下"))
        assertEquals(listOf("@Heng_Xin"), at("@Heng_Xin，好了"))
        assertEquals(listOf("@Hark 2"), at("@Hark 2看下"))
        assertEquals(listOf("@小明"), at("@小明，看下"))
    }
}
