package com.hengxin.aioa.kit

import com.hengxin.aioa.ui.pview.pickPluginPage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// #1357: 跳到插件页时认第一段挂载 id (同 Web PluginRoute); 云 Agent 工作区浮层 "机器顺序" 要落到 hxoa 管理页, 不是第一页
class PluginPagePickTest {
    private val pages = listOf("hengxin666.hxoa.activity-page", "hengxin666.hxoa.page")

    @Test
    fun 第一段是挂载id就打开那一页() {
        assertEquals("hengxin666.hxoa.page" to emptyList(), pickPluginPage(pages, { it }, listOf("hengxin666.hxoa.page")))
        assertEquals("hengxin666.hxoa.page" to listOf("ws", "1"), pickPluginPage(pages, { it }, listOf("hengxin666.hxoa.page", "ws", "1")))
    }

    @Test
    fun 不是挂载id时打开第一页并保留整段路径() {
        assertEquals("hengxin666.hxoa.activity-page" to emptyList(), pickPluginPage(pages, { it }, emptyList()))
        assertEquals("hengxin666.hxoa.activity-page" to listOf("gw1", "acc"), pickPluginPage(pages, { it }, listOf("gw1", "acc")))
    }

    @Test
    fun 插件没有页面返回空() {
        assertNull(pickPluginPage(emptyList<String>(), { it }, listOf("x")))
    }
}
