package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 特化模型 (#1780): 解码服务端 PromptStore 真实算出的样例 (protocol/fixtures/spec-model/sample.json, tools/gen-spec-model.ts)
private val FX = JSONObject(File("../../../protocol/fixtures/spec-model/sample.json").readText())

class SpecModelsTest {
    private val st = SpecModelsDecode.state(FX.getJSONObject("state"))!!

    @Test fun 模型表() {
        assertEquals(listOf("default", "hark", "push-only"), st.presets.map { it.id })
        assertEquals("hark", st.active)
        val b = st.models.single()
        assertEquals("hark", b.parent)
        assertEquals(listOf("connect-parts#keep"), b.steps, "B 模型只存改了的一步")
        assertEquals("我的 Hark", st.viewOf(null).let { st.viewOf(b.id).name })
        assertEquals("Hark 特化", st.viewOf(null).name, "没指定看哪个时看生效中的")
        assertTrue(st.steps.any { it.key == "connect-parts#bot" })
    }

    @Test fun 预览() {
        val p = SpecModelsDecode.preview(FX.getJSONObject("previews").getJSONObject("b"))!!
        assertEquals("我的 Hark → Hark 特化 → 默认模型", p.chainText(st))
        assertEquals(listOf("local", "cloud-user", "cloud-poll", "cloud-push"), p.routes.map { it.route })
        assertTrue(p.routes.first().text.contains("每次更新完在群里说一句"))
        assertEquals("connect-parts#keep", p.step?.first)
        assertEquals(setOf("connect-parts#bot", "connect-parts#listen", "connect-parts#keep"), p.changed.map { it.step }.toSet())
    }
}
