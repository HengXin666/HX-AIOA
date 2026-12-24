package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.ui.pview.SLOT_RES_NAV
import com.hengxin.aioa.ui.pview.SLOT_SPACE_ACTION
import com.hengxin.aioa.ui.pview.SLOT_SPACE_PAGE
import com.hengxin.aioa.ui.pview.SlotMount
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 宿主原生页 (#1359): 安卓的登记表与 protocol/src/v1/host-pages.ts 一致, 各处只按挂载显示。 */
class HostPagesTest {
    private val src = File("../../../protocol/src/v1/host-pages.ts").readText()
    private fun mount(plugin: String, slot: String, host: String, order: Int = 0, id: String = "$plugin.$host") = SlotMount(id, slot, plugin, "", host, order = order, host = host)
    private val ca = Space("widgets:hengxin666.cloud-agent", "云 Agent")

    @Test
    fun sameAsProtocol() {
        val rows = Regex("""^\s+"([\w.-]+)": \{ slot: "([\w.]+)"(.*)\},?$""", RegexOption.MULTILINE).findAll(src).map { it.groupValues }.toList()
        assertEquals(rows.associate { it[1] to it[2] }, HOST_PAGES)
        assertEquals(rows.filter { "core: true" in it[3] }.map { it[1] }.toSet(), HOST_CORE)
    }

    @Test
    fun resSectionsFollowMounts() {
        val all = listOf(mount("hengxin666.hosts", SLOT_RES_NAV, HOST_RES_HOSTS), mount("hengxin666.hosts", SLOT_RES_NAV, HOST_RES_TERM), mount("hengxin666.github", SLOT_RES_NAV, HOST_RES_GH))
        assertEquals(setOf(HOST_RES_HOSTS, HOST_RES_TERM, HOST_RES_GH), resHosts(all))
        assertTrue(HOST_RES_DRIVE !in resHosts(all), "没挂网盘就没有网盘")
        assertTrue(resHosts(listOf(mount("x.y", SLOT_RES_NAV, HOST_RES_CF))).isEmpty(), "CF 是宿主 core 条目, 插件声明不认")
        assertTrue(resHosts(listOf(mount("x.y", SLOT_SPACE_PAGE, HOST_RES_HOSTS))).isEmpty(), "插槽对不上不认")
    }

    @Test
    fun spacePageAndActionsFollowMounts() {
        val page = mount("hengxin666.cloud-agent", SLOT_SPACE_PAGE, HOST_CLOUD_AGENT_SPACE)
        val stats = mount("hengxin666.cloud-agent", SLOT_SPACE_ACTION, HOST_DISPATCH_STATS, 10)
        val receipts = mount("hengxin666.cloud-agent", SLOT_SPACE_ACTION, HOST_RECEIPT_STATS, 30)
        assertEquals(HOST_CLOUD_AGENT_SPACE, hostPageOf(ca, listOf(page)))
        assertNull(hostPageOf(ca, emptyList()), "没有 space.page 挂载照常画面板")
        assertNull(hostPageOf(Space("widgets:other", "别的"), listOf(page)), "只认自己插件的空间")
        assertEquals(listOf(HOST_DISPATCH_STATS, HOST_RECEIPT_STATS), hostActionsOf(ca.id, listOf(receipts, stats, page)).map { it.host })
        assertTrue(hostActionsOf(ca.id, listOf(page)).isEmpty(), "没有 space.action 挂载就没有页头动作")
    }
}
