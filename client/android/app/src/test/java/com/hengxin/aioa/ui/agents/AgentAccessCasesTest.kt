package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.ui.chat.parseAgent
import org.json.JSONArray
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/** 与 server/test/agent-lifecycle.test.ts 读同一份用例 (protocol/src/v1/agent-lifecycle.cases.json), 保证两端状态机一致。 */
class AgentAccessCasesTest {
    private fun cases(): JSONArray = JSONArray(File("../../../protocol/src/v1/agent-lifecycle.cases.json").readText())

    private fun state(s: StepState): String = when (s) {
        StepState.DONE -> "done"
        StepState.CURRENT -> "current"
        StepState.TODO -> "todo"
        StepState.ERROR -> "error"
    }

    private fun phase(p: PatrolPhase): String = when (p) {
        PatrolPhase.ISSUED -> "issued"
        PatrolPhase.CONNECTED -> "connected"
        PatrolPhase.JOINED -> "joined"
        PatrolPhase.RUNNING -> "running"
    }

    @Test
    fun 用例表两端一致() {
        val all = cases()
        for (i in 0 until all.length()) {
            val c = all.getJSONObject(i)
            val name = c.getString("name")
            val agent = parseAgent(c.getJSONObject("agent"))
            val now = c.getLong("now")
            val listening = c.optBoolean("listening", false)
            val access = agentAccess(agent, now, listening, if (c.has("channel")) c.getString("channel") else null)
            assertEquals(c.getString("steps"), access.steps.joinToString(",") { state(it.state) }, "$name: 步骤")
            assertEquals(c.getJSONArray("issues").strings(), access.issues.map { it.key }, "$name: 中间态")
            assertEquals(c.getString("phase"), phase(patrolState(agent, now, listening).phase), "$name: 状态")
        }
    }
}

private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
