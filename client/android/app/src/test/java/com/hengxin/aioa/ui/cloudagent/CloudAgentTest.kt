package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.ItemType
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.kit.SpaceItem
import com.hengxin.aioa.kit.SpacePanel
import com.hengxin.aioa.ui.pview.SlotMount
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 云 Agent 网关空间 (#187): 插件在 space.page 挂了原生整页才整页 (#1359), 额度数值缩写与 Web 同一套规则。 */
class CloudAgentTest {
    private fun space(vararg types: String) = Space("widgets:hengxin666.cloud-agent", "云 Agent", tab = "none", panels = listOf(SpacePanel("p", "面板", items = types.mapIndexed { i, t -> SpaceItem("w$i", t) })))

    private val page = SlotMount("hengxin666.cloud-agent.space", "space.page", "hengxin666.cloud-agent", "", "云 Agent", host = "cloud-agent.space")

    @Test
    fun 挂了space_page的空间整页显示_别的不算() {
        assertTrue(isCloudAgentSpace(space(ItemType.CLOUD_AGENT), listOf(page)))
        assertFalse(isCloudAgentSpace(space(ItemType.CLOUD_AGENT), emptyList()), "没挂整页照常画面板")
        assertFalse(isCloudAgentSpace(Space("x", "X"), listOf(page)), "别的空间不算")
    }

    @Test
    fun 额度数值缩写() {
        assertEquals("1.2M", short(1_234_567.0))
        assertEquals("3K", short(3_000.0))
        assertEquals("42", short(42.0))
        assertEquals("2.5", short(2.5))
    }
}
