package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 本机提醒判定 (#308): 写给 :link 的 NotifyRules 与 ProjectsView.notifies 同一结果, 菜单与引用即 @ 的纯逻辑。 */
class NotifyRulesTest {
    private val me = "u_me"
    private val bot = "s_bot"
    private val g1 = "1001"
    private val g2 = "1002"
    private val g3 = "1003"
    private val loose = "2001"
    private val dm = "dm:u_a:u_me"

    private fun project(id: String, role: ProjectRole?, domains: List<DomainView>, chats: List<PlaceView>) =
        ProjectView(id, "w:t", id, ProjectAccess.PUBLIC, ProjectStatus.ACTIVE, me, 1, 0, role = role, manage = true, domains = domains, chats = chats)

    private fun view(domainMode: NotifyMode? = null) = ProjectsView(
        emptyList(),
        listOf(
            ProjectView(DM_PROJECT_ID, "", DM_PROJECT_NAME, ProjectAccess.INVITE, ProjectStatus.ACTIVE, "", 0, 0, builtin = "dm", role = ProjectRole.MEMBER, manage = false, domains = emptyList(), chats = emptyList()),
            project("j:p", ProjectRole.MEMBER, listOf(DomainView("d1", "域", 0, domainMode)), listOf(PlaceView(g1, "d1", 0), PlaceView(g2, "d1", 1))),
            project("j:q", null, listOf(DomainView("d2", "外", 0)), listOf(PlaceView(g3, "d2", 0))),
        ),
        emptyList(),
    )

    private val channels = listOf(g1, g2, g3, loose, dm)
    private val msgs = channels.flatMap { ch ->
        listOf(
            NotifyMsg(ch, by = "u_a", src = "user:u_a"),
            NotifyMsg(ch, by = "u_a", src = "user:u_a", mentions = listOf(me)),
            NotifyMsg(ch, by = "u_a", src = "user:u_a", mentions = listOf(Mentions.ALL)),
            NotifyMsg(ch, src = bot),
            NotifyMsg(ch, by = me, src = "user:$me", mentions = listOf(me)),
        )
    }

    @Test
    fun 规则与项目视图逐条同结果_各种群域全局组合() {
        val chatSets = listOf(emptyMap(), mapOf(g1 to NotifyMode.MUTE), mapOf(g2 to NotifyMode.DEFAULT, dm to NotifyMode.MUTE), mapOf(loose to NotifyMode.ALL))
        for (domain in listOf(null, NotifyMode.MUTE, NotifyMode.ALL, NotifyMode.DEFAULT)) for (chats in chatSets) for (all in listOf(false, true)) {
            val v = view(domain)
            val rules = NotifyRules.of(v, chats, all, me, setOf(bot))
            // 走一遍文件编码, :link 读到的与界面进程算的一样
            val read = NotifyRules.decode(JSONObject(rules.encode().toString()))
            assertEquals(rules, read)
            for (m in msgs) {
                val want = v.notifies(m, NotifyMe(me, setOf(bot)), chats, all)
                assertEquals(want, read.notifies(m.channel, m.by, m.src, m.mentions), "$domain $chats $all $m")
            }
        }
    }

    @Test
    fun 群显式默认盖住域免打扰_没设跟上一级() {
        val rules = NotifyRules.of(view(NotifyMode.MUTE), mapOf(g2 to NotifyMode.DEFAULT), true, me, emptySet())
        assertEquals(NotifyMode.MUTE, rules.mode(g1))
        assertEquals(NotifyMode.DEFAULT, rules.mode(g2))
        assertEquals(NotifyMode.MUTE, rules.inherited(g2))
        assertEquals(NotifyMode.ALL, rules.mode(loose))
        assertEquals(NotifyMode.ALL, rules.global)
        assertFalse(rules.notifies(g1, "u_a", "user:u_a", listOf(Mentions.ALL)))
        assertFalse(rules.notifies(g1, "u_a", "user:u_a", emptyList()))
        assertTrue(rules.notifies(g2, "u_a", "user:u_a", listOf(Mentions.ALL)))
    }

    @Test
    fun 未加入的项目不提醒_告警与没有群的照推() {
        val rules = NotifyRules.of(view(), emptyMap(), true, me, emptySet())
        assertFalse(rules.notifies(g3, "u_a", "user:u_a", listOf(me)))
        assertTrue(rules.notifies(g1, null, "probe:x", emptyList(), chatSource = false))
        assertTrue(rules.notifies(null, null, "x", emptyList()))
    }

    @Test
    fun 本机库里的一条照协议alertOf() {
        // #528: 来源类型随消息存库; 插件推送与数据源告警按 pushNotifies, 人与 Agent 按 notifyOf (同 Web)
        val rules = NotifyRules.of(view(), emptyMap(), false, me, setOf(bot), owner = true)
        assertEquals(rules, NotifyRules.decode(JSONObject(rules.encode().toString())))
        val user = { ch: String, m: List<String> -> AlertMsg("text", "user:u_a", ChatRules.SOURCE_USER, by = "u_a", mentions = m) }
        assertFalse(rules.alerts(g1, user(g1, emptyList())))
        assertTrue(rules.alerts(g1, user(g1, listOf(me))))
        assertTrue(rules.alerts(dm, user(dm, emptyList())))
        // 主账号: 群里 Agent 的发言算自己的; 子号不算
        assertTrue(rules.alerts(g1, AlertMsg("text", "s_any", ChatRules.SOURCE_AGENT)))
        assertFalse(rules.copy(owner = false).alerts(g1, AlertMsg("text", "s_any", ChatRules.SOURCE_AGENT)))
        // 推送源: 普通事件不响, need_me 与定时提醒响; 系统发送者不再当人说话
        assertFalse(rules.alerts(g1, AlertMsg("event", "system:cf", "system", priority = "happening")))
        assertTrue(rules.alerts(g1, AlertMsg("event", "probe:x", "probe", priority = PRIORITY_NEED_ME)))
        assertTrue(rules.alerts(g1, AlertMsg("event", "todo", "todo", priority = "happening", remind = true)))
        // 未加入的项目里不响, 没有群照推
        assertFalse(rules.alerts(g3, user(g3, listOf(me))))
        assertTrue(rules.alerts(null, AlertMsg("text", "x")))
    }

    @Test
    fun 发进议题的与群消息同一套分级提醒() {
        // 议题里的消息不另判, 照群 / 域 / 全局的 全部消息 / 仅 @ (默认) / 不通知
        val def = NotifyRules.of(view(), emptyMap(), false, me, setOf(bot))
        assertTrue(def.notifies(g1, "u_a", "user:u_a", listOf(me)))
        assertFalse(def.notifies(g1, "u_a", "user:u_a", emptyList()))
        assertTrue(def.notifies(g1, null, bot, emptyList()))
        val all = NotifyRules.of(view(), mapOf(g1 to NotifyMode.ALL), false, me, setOf(bot))
        assertTrue(all.notifies(g1, "u_a", "user:u_a", emptyList()))
        val mute = NotifyRules.of(view(), mapOf(g1 to NotifyMode.MUTE), false, me, setOf(bot))
        assertFalse(mute.notifies(g1, "u_a", "user:u_a", emptyList()))
        assertFalse(mute.notifies(g1, "u_a", "user:u_a", listOf(me)))
        assertFalse(mute.notifies(g1, "u_a", "user:u_a", listOf(Mentions.ALL)))
        assertFalse(mute.notifies(g1, null, bot, emptyList()))
    }

    @Test
    fun 引用即at_自己不带_外接机器人用ctx() {
        assertEquals("u_a", quoteMention("user:u_a", me, false, null))
        assertNull(quoteMention("user:$me", me, false, null))
        assertNull(quoteMention("user:u_a", me, true, null))
        assertEquals("ctx:ctx_ab12", quoteMention("ctx:ctx_ab12", me, false, null))
        assertEquals("agent:k1", quoteMention(bot, me, false, "agent:k1"))
        assertNull(quoteMention("probe:x", me, false, null))
    }

    @Test
    fun 设置请求体_null是跟随上一级() {
        val body = notifyPutBody(domainTarget("d1"), NotifyMode.MUTE)
        assertEquals("d:d1", body.getString("target"))
        assertEquals("mute", body.getString("mode"))
        assertTrue(notifyPutBody(g1, null).isNull("mode"))
    }

    @Test
    fun 菜单只给成员_同域的一组群认出域() {
        val v = view()
        assertTrue(v.canNotifyChat(g1))
        assertFalse(v.canNotifyChat(g3))
        assertTrue(v.canNotifyChat(loose))
        assertTrue(v.canNotifyDomain("d1"))
        assertFalse(v.canNotifyDomain("d2"))
        assertEquals("d1", v.sharedDomain(listOf(g1, g2))?.id)
        assertNull(v.sharedDomain(listOf(g1, loose)))
        assertNull(v.sharedDomain(emptyList()))
        assertEquals("免打扰", notifyLabel(NotifyMode.MUTE))
    }
}
