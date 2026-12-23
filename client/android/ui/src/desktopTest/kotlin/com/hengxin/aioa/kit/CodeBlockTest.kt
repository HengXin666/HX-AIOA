package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals

// CodeBlock 的 yaml 着色 (#206): 键, 引号字符串, 数字 / 布尔, 注释各取一种颜色, 文字本身不变
class CodeBlockTest {
    private val colors = CodeColors(Color.Red, Color.Green, Color.Yellow, Color.Gray)

    private fun spans(line: String): List<Pair<String, Color>> {
        val a = highlightYaml(line, colors)
        assertEquals(line, a.text)
        return a.spanStyles.map { a.text.substring(it.start, it.end) to it.item.color }
    }

    @Test
    fun keysValuesComments() {
        assertEquals(listOf("image" to Color.Red, "# 前端" to Color.Gray), spans("    image: nginx:1.27  # 前端"))
        assertEquals(listOf("\"8080:80\"" to Color.Green), spans("      - \"8080:80\""))
        assertEquals(listOf("PGPORT" to Color.Red, "5432" to Color.Yellow), spans("      PGPORT: 5432"))
        assertEquals(listOf("services" to Color.Red), spans("services:"))
        assertEquals(emptyList(), spans("  - ./www:/usr/share/nginx/html:ro"))
        assertEquals(listOf("name" to Color.Red, "true" to Color.Yellow), spans("  - name: true"))
        assertEquals(listOf("url" to Color.Red, "\"http://a#b\"" to Color.Green), spans("url: \"http://a#b\""))
    }

    // 接入语换行 (#572): 汉字之间连上不拆, 空格与网址原样, 去掉连接符就是原文
    @Test
    fun keepCjkWordsJoinsOnlyBetweenHanzi() {
        val line = "帮我按照 https://oa.example.com/agent-setup/hxc_7Qm2 严格操作"
        val shown = keepCjkWords(line)
        assertEquals(line, shown.replace("\u2060", ""))
        assertEquals("严\u2060格\u2060操\u2060作", shown.substringAfterLast(" "))
        assertEquals("https://oa.example.com/agent-setup/hxc_7Qm2", shown.split(" ")[1])
    }
}
