package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** #306 收尾 (#366): 项目邀请码只有码没有链接, 分享文字带上项目 id, 粘贴整段就能加入。 */
class ProjectInvitesTest {
    private val inv = ProjectInvite("hxp_Ab-9_x", "j:k2Lm-x", 1_700_000_000_000, 50)

    @Test
    fun 解码服务端返回_不是项目码的丢掉() {
        val o = JSONObject().put("code", inv.code).put("project", inv.project).put("expires", inv.expires).put("maxUses", 50)
        assertEquals(inv, projectInviteOf(o))
        assertNull(projectInviteOf(JSONObject(o.toString()).put("code", "hxr_abc")))
        assertNull(projectInviteOf(null))
    }

    @Test
    fun 分享文字往返_取出项目与码() {
        assertEquals(inv.project to inv.code, parseProjectCode(projectInviteText("开发组", inv)))
        assertEquals("j:a" to "hxp_b", parseProjectCode("  hxp_b\nj:a "))
    }

    @Test
    fun 缺项目id或码_不认() {
        assertNull(parseProjectCode("hxp_onlycode"))
        assertNull(parseProjectCode("j:onlyproject"))
        assertNull(parseProjectCode("hxr_群码 j:x"))
    }
}
