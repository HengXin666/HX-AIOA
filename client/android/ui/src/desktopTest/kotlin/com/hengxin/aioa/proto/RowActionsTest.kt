package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** 用户 2026-12-05: "所有的群聊或者域, 不应该支持长按或者往左滑显示一些内容吗? 参考一下 QQ 那边的逻辑。" */
class RowActionsTest {
    private val base = GroupFacts(pinned = false, unread = 3, canNotify = true, muted = false, role = GroupRole.MEMBER, shared = true)

    @Test
    fun 左滑_置顶_已读_免打扰_退出() {
        assertEquals(listOf(RowAct.PIN, RowAct.READ, RowAct.MUTE, RowAct.LEAVE), base.swipe())
        assertEquals(listOf(RowAct.UNPIN, RowAct.UNMUTE, RowAct.LEAVE), base.copy(pinned = true, unread = 0, muted = true).swipe())
    }

    @Test
    fun 按身份_群主删群_成员退出_只经项目可见的不能退() {
        assertEquals(RowAct.DELETE, base.copy(role = GroupRole.OWNER).swipe().last())
        assertEquals(RowAct.LEAVE, base.copy(role = GroupRole.ADMIN).swipe().last())
        assertTrue(base.copy(role = null).swipe().none { it.danger })
        assertTrue(base.copy(shared = false).swipe().none { it.danger })
    }

    @Test
    fun 没加入项目不能设提醒_备忘没有危险项与群设置() {
        assertTrue(base.copy(canNotify = false).menu().none { it == RowAct.MUTE || it == RowAct.NOTIFY })
        val memo = base.copy(memo = true, role = GroupRole.OWNER).menu()
        assertTrue(memo.none { it.danger || it == RowAct.SETTINGS || it == RowAct.RENAME || it == RowAct.COPY_ID })
    }

    @Test
    fun 单聊_删除单聊_不能改名不复制群号() {
        val dm = base.copy(dm = true)
        assertEquals(RowAct.DELETE_DM, dm.swipe().last())
        assertTrue(dm.menu().none { it == RowAct.RENAME || it == RowAct.COPY_ID })
    }

    @Test
    fun 长按菜单包含左滑的全部() {
        for (f in listOf(base, base.copy(role = GroupRole.OWNER, pinned = true), base.copy(dm = true))) assertTrue(f.menu().containsAll(f.swipe()))
    }

    @Test
    fun 域_已读与免打扰_管理员才有域设置() {
        val d = DomainFacts(unread = 2, canNotify = true, muted = false, manage = false)
        assertEquals(listOf(RowAct.READ_ALL, RowAct.MUTE), d.swipe())
        assertEquals(listOf(RowAct.READ_ALL, RowAct.MUTE, RowAct.NOTIFY), d.menu())
        assertEquals(RowAct.DOMAIN_SETTINGS, d.copy(manage = true).menu().last())
        assertEquals(emptyList(), DomainFacts(0, false, false, false).swipe())
    }

    @Test
    fun 域像群的文件夹_管理员能在里面建群与移入群_群能挪到域里() {
        // #461: 域相当于一个群的文件夹
        val d = DomainFacts(unread = 0, canNotify = true, muted = false, manage = true).menu()
        assertTrue(d.containsAll(listOf(RowAct.NEW_CHAT_HERE, RowAct.MOVE_IN)))
        assertTrue(DomainFacts(0, true, false, false).menu().none { it == RowAct.NEW_CHAT_HERE || it == RowAct.MOVE_IN })
        assertTrue(RowAct.MOVE in base.copy(canMove = true).menu())
        assertTrue(RowAct.MOVE !in base.menu())
        assertTrue(base.copy(canMove = true).swipe().none { it == RowAct.MOVE })
    }

    @Test
    fun 域头像_能管理项目才能换_与Web域菜单同() {
        // #457: 域可设头像, 两端都有入口
        assertTrue(RowAct.FACE in DomainFacts(0, true, false, true).menu())
        assertTrue(RowAct.FACE !in DomainFacts(3, true, false, false).menu())
        assertTrue(DomainFacts(3, true, false, true).swipe().none { it == RowAct.FACE })
    }
}
