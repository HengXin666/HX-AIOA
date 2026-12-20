package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 提醒判定 (#259), 输入与结果照搬 server/test/notify.test.ts 前五个用例。 */
class NotifyOfTest {
    private val me = "u_me"
    private val bot = "s_bot"
    private val g1 = "1001"
    private val g2 = "1002"
    private val g3 = "1003"

    private fun project(id: String, role: ProjectRole?, domains: List<DomainView>, chats: List<PlaceView>) =
        ProjectView(id, "w:t", id, ProjectAccess.PUBLIC, ProjectStatus.ACTIVE, me, 1, 0, role = role, manage = true, domains = domains, chats = chats)

    // 我是 j:p 成员: G1 G2 在域 d1, G3 在 j:q (只看得到, 不是成员)
    private fun view(domainMode: NotifyMode? = null) = ProjectsView(
        emptyList(),
        listOf(
            ProjectView(DM_PROJECT_ID, "", DM_PROJECT_NAME, ProjectAccess.INVITE, ProjectStatus.ACTIVE, "", 0, 0, builtin = "dm", role = ProjectRole.MEMBER, manage = false, domains = emptyList(), chats = emptyList()),
            project("j:p", ProjectRole.MEMBER, listOf(DomainView("d1", "域", 0, domainMode)), listOf(PlaceView(g1, "d1", 0), PlaceView(g2, "d1", 1))),
            project("j:q", null, emptyList(), listOf(PlaceView(g3, null, 0))),
        ),
        emptyList(),
    )

    private val self = NotifyMe(me, setOf(bot))

    private fun msg(channel: String, mentions: List<String> = emptyList(), agent: Boolean = false, by: String = "u_a") =
        if (agent) NotifyMsg(channel, src = bot, mentions = mentions) else NotifyMsg(channel, by = by, src = "user:$by", mentions = mentions)

    @Test
    fun 默认只推at我与全体与自己的Agent_自己发的不推_推送源的普通消息不推() {
        val v = view()
        val push = { m: NotifyMsg -> v.notifies(m, self, emptyMap(), false) }
        assertFalse(push(msg(g1)))
        assertTrue(push(msg(g1, listOf(me))))
        assertTrue(push(msg(g1, listOf(Mentions.ALL))))
        assertTrue(push(msg(g1, agent = true)))
        assertFalse(push(msg(g1, listOf(me), by = me)))
        assertFalse(v.notifies(NotifyMsg(g1, src = "system:x"), self, emptyMap(), false, chatSource = false))
    }

    // 旧架构的群 (#573), 与 server/test/notify.test.ts 同向量
    @Test
    fun 推送源的群按模式_默认推needMe与定时提醒_免打扰只推定时提醒_全部提醒都推() {
        val gh = "GitHub"
        val push = { modes: Map<String, NotifyMode>, p: String, remind: Boolean ->
            view().notifies(NotifyMsg(gh, src = "probe:gh"), self, modes, false, chatSource = false, priority = p, remind = remind)
        }
        assertFalse(push(emptyMap(), "happening", false))
        assertFalse(push(emptyMap(), "worth_reading", false))
        assertTrue(push(emptyMap(), PRIORITY_NEED_ME, false))
        assertTrue(push(emptyMap(), "happening", true))
        val mute = mapOf(gh to NotifyMode.MUTE)
        assertFalse(push(mute, PRIORITY_NEED_ME, false))
        assertTrue(push(mute, "happening", true))
        assertTrue(push(mapOf(gh to NotifyMode.ALL), "worth_reading", false))
    }

    @Test
    fun pushNotifies与协议同表() {
        val msg = { p: String, remind: Boolean -> PushNotifyMsg("GitHub", "d1", p, remind) }
        val none = NotifyPrefs()
        assertFalse(pushNotifies(msg("happening", false), none))
        assertFalse(pushNotifies(msg("worth_reading", false), none))
        assertTrue(pushNotifies(msg(PRIORITY_NEED_ME, false), none))
        assertTrue(pushNotifies(msg("happening", true), none))
        val muted = NotifyPrefs(false, mapOf(domainTarget("d1") to NotifyMode.MUTE))
        assertFalse(pushNotifies(msg(PRIORITY_NEED_ME, false), muted))
        assertTrue(pushNotifies(msg("happening", true), muted))
        assertTrue(pushNotifies(msg("worth_reading", false), NotifyPrefs(true)))
        assertFalse(pushNotifies(msg("worth_reading", false), NotifyPrefs(true, mapOf("GitHub" to NotifyMode.DEFAULT))))
    }

    @Test
    fun 单聊没免打扰每条都推_免打扰at我与全体也不推() {
        val v = view()
        val dm = "dm:u_a:$me"
        assertTrue(v.notifies(msg(dm), self, emptyMap(), false))
        assertFalse(v.notifies(msg(dm, by = me), self, emptyMap(), false))
        val muted = mapOf(dm to NotifyMode.MUTE)
        assertFalse(v.notifies(msg(dm), self, muted, false))
        assertFalse(v.notifies(msg(dm, listOf(me)), self, muted, false))
        assertFalse(v.notifies(msg(dm, listOf(Mentions.ALL)), self, muted, false))
    }

    @Test
    fun 群免打扰_什么都不推_at我与全体也不推() {
        val v = view()
        val muted = mapOf(g1 to NotifyMode.MUTE)
        assertFalse(v.notifies(msg(g1, listOf(me)), self, muted, false))
        assertFalse(v.notifies(msg(g1, listOf(Mentions.ALL)), self, muted, false))
        assertFalse(v.notifies(msg(g1), self, muted, false))
        assertFalse(v.notifies(msg(g1, agent = true), self, muted, false))
    }

    @Test
    fun 域免打扰管到域下的群_群显式default盖住域_全局按优先级() {
        val v = view(NotifyMode.MUTE)
        val modes = mapOf(g2 to NotifyMode.DEFAULT)
        assertFalse(v.notifies(msg(g1, agent = true), self, modes, false))
        assertFalse(v.notifies(msg(g1, listOf(Mentions.ALL)), self, modes, false))
        assertTrue(v.notifies(msg(g2, agent = true), self, modes, false))
        assertFalse(v.notifies(msg(g1), self, modes, true))
        assertFalse(v.notifies(msg(g2), self, modes, true))
        assertTrue(view().notifies(msg(g1), self, modes, true))
    }

    @Test
    fun 看得到但不是项目成员不推_at了也不推() {
        assertFalse(view().notifies(msg(g3, listOf(me)), self, emptyMap(), true))
    }

    @Test
    fun 生效模式_群大于域大于全局() {
        assertEquals(NotifyMode.DEFAULT, effectiveNotify(null, null, false))
        assertEquals(NotifyMode.ALL, effectiveNotify(null, null, true))
        assertEquals(NotifyMode.MUTE, effectiveNotify(null, NotifyMode.MUTE, true))
        assertEquals(NotifyMode.DEFAULT, effectiveNotify(NotifyMode.DEFAULT, NotifyMode.MUTE, true))
        val prefs = NotifyPrefs(false, mapOf(domainTarget("d1") to NotifyMode.ALL))
        assertEquals(NotifyMode.ALL, notifyModeOf(NotifyMsg(g1, domain = "d1"), prefs))
    }
}
