package com.hengxin.aioa.ui.cloudagent

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** #906 安卓分组树: 与 Web cloud-agent-tree.check.ts 同一组用例 (同级顺序, 全路径, 子孙, 叶子, 移动目标, 先序)。 */
class CaGroupTreeTest {
    private val g = listOf(
        CaGroup("g_hark", "Hark", false, "g_root_aioa"),
        CaGroup("g_root_idle", "未使用", false, order = 2),
        CaGroup("g_root_aioa", "AIOA使用中", false, order = 0),
        CaGroup("g_root_local", "本地使用中", false, order = 1),
        CaGroup("g_dispatch", "调度中", false, "g_hark"),
        CaGroup("g_wait", "待命", false, "g_root_aioa"),
        CaGroup("g_full", "满额度", false, "g_root_idle"),
    )
    private fun acc(id: String, group: String) = CaAccount(id, "$id@x.com", id, "idle", group)
    private val a = listOf(acc("a1", "g_dispatch"), acc("a2", "g_wait"), acc("a3", "g_full"))
    private fun targets(id: String) = moveTargets(g, a, g.first { it.id == id }).map { it.id }.sorted()

    @Test
    fun 同级按order再按原顺序() {
        assertEquals(listOf("AIOA使用中", "本地使用中", "未使用"), groupKids(g, null).map { it.name })
        assertEquals(listOf("Hark", "待命"), groupKids(g, "g_root_aioa").map { it.name })
    }

    @Test
    fun 全路径与子孙() {
        assertEquals("AIOA使用中/Hark/调度中", groupPath(g, "g_dispatch"))
        assertEquals(setOf("g_root_aioa", "g_hark", "g_dispatch", "g_wait"), groupSubtree(g, "g_root_aioa"))
    }

    @Test
    fun 叶子不含一级根与有子分组的_扁平都是叶子() {
        assertEquals(listOf("g_dispatch", "g_full", "g_wait"), leafGroups(g).map { it.id }.sorted())
        assertEquals(listOf("g1", "g2"), leafGroups(listOf(CaGroup("g1", "工作", false), CaGroup("g2", "备用", false))).map { it.id })
    }

    @Test
    fun 移动目标防环限三级且有账号的不收子组() {
        assertFalse("g_dispatch" in targets("g_hark"))
        assertFalse("g_wait" in targets("g_hark"))
        assertEquals(listOf("g_root_aioa", "g_root_idle", "g_root_local"), targets("g_hark"))
        assertTrue("g_hark" in targets("g_full"))
        assertFalse("g_dispatch" in targets("g_full"))
    }

    @Test
    fun 列表顺序按树先序_新建默认放未使用() {
        assertEquals(listOf("a1", "a2", "a3"), sidebarOrder(CaAccountList(g, a)))
        assertEquals("g_root_idle", newGroupParent(g)?.id)
        assertEquals(null, newGroupParent(listOf(CaGroup("g1", "工作", false))))
    }
}
