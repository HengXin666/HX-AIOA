package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 提示词页 (#489, 对齐 Web #/me/prompts): GET prompts 与 prompts 帧的解码, 分组照服务端给的组名。 */
class PromptsTest {
    private val guide = """{"def":{"id":"guide","title":"专属指令","group":"云 Agent · 定时巡群","reader":"云 Agent 每轮开头",
        "vars":[{"name":"name","desc":"Agent 名","sample":"小助手","required":true},{"desc":"没名字的丢掉"}]},
        "default":"你是 {{name}}","effective":"你是 {{name}}","preview":"你是 小助手"}"""
    private val notices = """{"def":{"id":"group-notices","title":"群里的系统消息","group":"提示与报错","reader":"","vars":[],
        "sections":[{"key":"joined","title":"有人进群","reader":"群成员","vars":[{"name":"who","desc":"谁","sample":"周同学"}]}]},
        "default":"## joined 有人进群\n{{who}} 来了","override":{"text":"## joined\n{{who}} 进群了","at":1765000000000,"by":"u_me"},
        "effective":"## joined\n{{who}} 进群了","preview":"## joined\n周同学 进群了"}"""
    private val skill = """{"def":{"id":"skill-core","title":"核心 skill","group":"Skill 与文档","reader":"Agent 安装 skill 时"},"default":"# skill","effective":"# skill"}"""
    private val body = """{"prompts":[$guide,{"def":{"title":"缺 id"}},$notices,$skill],
        "stale":[{"id":"old-one","override":{"text":"x","at":5,"by":"u_me"},"reason":"注册表里没有这条了"}]}"""

    @Test
    fun decodesListAndDropsRowsWithoutId() {
        val l = PromptsDecode.list(JSONObject(body))!!
        assertEquals(listOf("guide", "group-notices", "skill-core"), l.items.map { it.def.id })
        val g = l.items[0]
        assertEquals(listOf(PromptVar("name", "Agent 名", "小助手", true)), g.def.vars)
        assertNull(g.override)
        assertEquals("你是 小助手", g.preview)
        val n = l.items[1]
        assertEquals(1765000000000, n.override?.at)
        assertEquals("joined", n.def.sections.single().key)
        assertEquals("周同学", n.def.sections.single().vars.single().sample)
        assertEquals(listOf(PromptStale("old-one", "注册表里没有这条了", 5)), l.stale)
    }

    @Test
    fun groupsFollowServerOrderIncludingUnknownGroups() {
        val l = PromptsDecode.list(JSONObject(body))!!
        assertEquals(listOf("云 Agent · 定时巡群", "提示与报错", "Skill 与文档"), l.groups.map { it.name })
        assertEquals(listOf(0, 1, 0), l.groups.map { it.changed })
    }

    @Test
    fun missingPreviewFallsBackToEffectiveText() {
        val s = PromptsDecode.list(JSONObject(body))!!.items.last()
        assertEquals("# skill", s.preview)
        assertTrue(s.def.vars.isEmpty())
    }

    @Test
    fun frameReplacesByIdAndAppendsNewOnes() {
        val l = PromptsDecode.list(JSONObject(body))!!
        val changed = PromptsDecode.item(JSONObject(guide.replace("\"preview\":\"你是 小助手\"", "\"override\":{\"at\":9,\"by\":\"u_me\"},\"preview\":\"你好 小助手\"")))!!
        val next = l.put(changed)
        assertEquals(l.items.map { it.def.id }, next.items.map { it.def.id })
        assertEquals("你好 小助手", next.items[0].preview)
        assertEquals(1, next.groups[0].changed)
        val fresh = PromptsDecode.item(JSONObject(skill.replace("skill-core", "skill-doc")))!!
        assertEquals("skill-doc", l.put(fresh).items.last().def.id)
    }

    @Test
    fun wrongShapeIsNull() {
        assertNull(PromptsDecode.list(JSONObject("""{"items":[]}""")))
        assertNull(PromptsDecode.item(JSONObject("""{"def":{"title":"x"}}""")))
    }
}
