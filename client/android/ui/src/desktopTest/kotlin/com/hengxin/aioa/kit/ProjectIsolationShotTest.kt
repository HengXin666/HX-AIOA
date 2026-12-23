package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import com.hengxin.aioa.proto.DM_PROJECT_ID
import com.hengxin.aioa.proto.DM_PREFIX
import com.hengxin.aioa.proto.sections
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** 截图假数据守项目隔离 (#334): 进入项目的列表只有本项目的会话, 每个群只在一个项目里, Agent 只在私聊。 */
class ProjectIsolationShotTest {
    private fun listed(project: String): List<String> = SHOT_PROJECTS.project(project)?.takeIf { it.id != DM_PROJECT_ID }
        ?.sections()?.flatMap { s -> s.chats.map { it.channel } } ?: shotHome(project)

    @Test
    fun 进入项目的列表只含本项目的会话() {
        SHOT_PROJECTS.projects.forEach { p ->
            val chans = listed(p.id)
            chans.forEach { ch -> assertEquals(p.id, SHOT_PROJECTS.projectOfChat(ch), "${p.name} 里混进了 $ch") }
        }
        assertEquals(listOf("AI开发 总群", "前端群", "组件库", "后端群", "发布群"), listed(SHOT_PROJECT))
    }

    @Test
    fun 每个群只在一个项目里_Agent只在私聊() {
        val all = SHOT_PROJECTS.projects.flatMap { p -> p.chats.map { it.channel } }
        assertEquals(all.size, all.toSet().size)
        assertTrue(all.none { it.startsWith(DM_PREFIX) })
        CONVS.filter { it.face == ShotFace.BRAND }.forEach { assertEquals(DM_PROJECT_ID, SHOT_PROJECTS.projectOfChat(it.channel)) }
        CONVS.filter { it.group && it.title != "邮件" }.forEach { assertTrue(SHOT_PROJECTS.projectOfChat(it.channel) != null, "${it.title} 不在任何项目里") }
    }
}
