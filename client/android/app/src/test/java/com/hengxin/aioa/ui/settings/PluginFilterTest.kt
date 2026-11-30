package com.hengxin.aioa.ui.settings

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// 市场筛选 (#203): 与 Web plugins/filter.ts 同一套规则
class PluginFilterTest {
    private fun entry(id: String, clients: List<String>, agent: Boolean = false, external: List<String> = emptyList(), category: List<String> = emptyList(), tags: List<String> = emptyList()) = PluginEntry(
        id = id, name = id, summary = "简介 $id", version = "1.0.0", icon = "puzzle", tags = tags, author = "hx",
        installed = null, allowed = PluginAllowed("1.0.0", emptyList()),
        category = category, facets = PluginFacets(clients, agent, server = false, external = external),
    )

    private val todo = entry("todo", listOf("android", "web"), agent = true, category = listOf("效率"), tags = listOf("待办"))
    private val gh = entry("gh", listOf("android"), external = listOf("GitHub"), category = listOf("开发"))
    private val headless = entry("price", listOf("*"), category = listOf("工具"))
    private val all = listOf(todo, gh, headless)

    @Test
    fun searchCoversNameSummaryTags() {
        assertTrue(pluginMatches(todo, "待办"))
        assertTrue(pluginMatches(todo, "简介 效率"))
        assertFalse(pluginMatches(todo, "github"))
        assertTrue(pluginMatches(todo, "  "))
    }

    @Test
    fun filtersByCategoryPlatformAndFeature() {
        assertEquals(listOf("todo", "gh", "price"), filterPlugins(all, MarketFilter()).map { it.id })
        assertEquals(listOf("todo", "price"), filterPlugins(all, MarketFilter(plats = setOf("web"))).map { it.id }, "无界面的插件哪个端都算")
        assertEquals(listOf("gh"), filterPlugins(all, MarketFilter(cat = "开发")).map { it.id })
        assertEquals(listOf("todo"), filterPlugins(all, MarketFilter(feats = setOf("agent"))).map { it.id })
        assertEquals(listOf("gh"), filterPlugins(all, MarketFilter(feats = setOf("external"))).map { it.id })
        assertEquals(listOf("安卓 / Web", "需要 Agent"), facetBits(facetsOf(todo)))
        assertEquals("全部端 (无界面)", platformLabel(CLIENT_ANY))
    }
}
