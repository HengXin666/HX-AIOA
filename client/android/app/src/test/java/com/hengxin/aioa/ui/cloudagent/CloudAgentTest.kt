package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.ItemType
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.kit.SpaceItem
import com.hengxin.aioa.kit.SpacePanel
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 云 Agent 网关空间 (#187): 按组件类型认整页, 额度数值缩写与 Web 同一套规则。 */
class CloudAgentTest {
    private fun space(vararg types: String) = Space("widgets:hengxin666.cloud-agent", "云 Agent", tab = "none", panels = listOf(SpacePanel("p", "面板", items = types.mapIndexed { i, t -> SpaceItem("w$i", t) })))

    @Test
    fun 有cloud_agent组件的空间整页显示_别的不算() {
        assertTrue(isCloudAgentSpace(space(ItemType.CLOUD_AGENT)))
        assertFalse(isCloudAgentSpace(space(ItemType.TODO)))
        assertFalse(isCloudAgentSpace(Space("x", "X")))
    }

    @Test
    fun 额度数值缩写() {
        assertEquals("1.2M", short(1_234_567.0))
        assertEquals("3K", short(3_000.0))
        assertEquals("42", short(42.0))
        assertEquals("2.5", short(2.5))
    }
}
