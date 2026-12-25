package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.ui.HOST_CLOUD_AGENT_SPACE
import com.hengxin.aioa.ui.hostActionsOf
import com.hengxin.aioa.ui.pview.SlotJson
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** #1460: 云 Agent 空间整页只认 space.page 挂载; 服务端按部署清单登记后, 端上拿到的挂载清单能让空间整页显示, 不再进去空白。 */
class CloudAgentEntryTest {
    private val manifest = JSONObject(File("../../../server/src/cloud-agent/manifest.json").readText())
    private val ca = Space("widgets:" + manifest.getString("id"), "云 Agent")

    // 与服务端 effective(mounts) 同形: 清单里的每项挂载加上 plugin
    private fun served(mounts: JSONArray): JSONArray = JSONArray().apply {
        for (i in 0 until mounts.length()) put(JSONObject(mounts.getJSONObject(i).toString()).put("plugin", manifest.getString("id")))
    }

    @Test
    fun shippedManifestMakesCloudSpaceFullPage() {
        val all = SlotJson.mounts(served(manifest.getJSONObject("contributes").getJSONArray("mounts")))
        assertTrue(isCloudAgentSpace(ca, all), "部署清单的挂载在时云 Agent 空间整页显示")
        assertEquals(3, hostActionsOf(ca.id, all).size, "页头三个动作都在")
        assertTrue(all.any { it.host == HOST_CLOUD_AGENT_SPACE })
    }

    @Test
    fun staleSnapshotWithoutMountsFallsBackToPanels() {
        assertFalse(isCloudAgentSpace(ca, SlotJson.mounts(JSONArray())), "旧快照没有挂载时只能画面板, 这就是 #1460 的空白页")
    }
}
