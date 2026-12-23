package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull

// 品牌图标两端同一套 (#571): 安卓每个 AgentBrand 在 Web agentgui/brands.ts 里有同名一行, 名字, 路径, 镂空填充都一样
class AgentBrandParityTest {
    private fun webBrands(): Map<String, String> {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
        val row = Regex("""^ {2}(\w+): \{ (.*) \},$""")
        return File(root, "client/web/src/agentgui/brands.ts").readLines().mapNotNull { row.find(it) }.associate { it.groupValues[1] to it.groupValues[2] }
    }

    @Test
    fun 每个品牌两端同名同路径() {
        val web = webBrands()
        AgentBrand.entries.forEach { b ->
            val line = assertNotNull(web[b.name.lowercase()], "Web brands.ts 缺 ${b.name.lowercase()}")
            assertEquals(true, line.startsWith("title: \"${b.title}\""), "${b.name} 名字不一致")
            assertEquals(true, line.endsWith("d: \"${b.path}\""), "${b.name} 路径不一致")
            assertEquals(b.evenodd, "evenodd: true" in line, "${b.name} 填充规则不一致")
            assertEquals(b.color != null, "color: \"" in line, "${b.name} 有没有品牌色不一致")
        }
    }
}
